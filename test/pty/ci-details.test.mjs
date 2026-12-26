import assert from 'node:assert/strict';
import {existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {resolveEffectiveCredential,identityRegistryRoot,claimIdentityBootstrap,finishIdentityBootstrap,createQuotaScope} from '../../index.mjs';
const syntheticCredential=(await resolveEffectiveCredential({host:'github.com',env:{GH_TOKEN:'fixture-keyring-token'}})).value;
import {capture} from './capture.mjs';
const reader=new URL('./capture.mjs',import.meta.url).href;
const preload=new URL('./fixtures/ci-https.mjs',import.meta.url).pathname;
const admissionHelper=new URL('./ci-admission.mjs',import.meta.url).href;
function scenario(t,{cols=100,connected=false,partial=false,env={},refresh=300,quotaWindowMs=600000,fixtureOverrides={},prepare=()=>null,program}={}){
  const root=mkdtempSync(join(tmpdir(),'glance-ci-pty-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  // Feature cases use ample capacity; forced admission cases opt into an hour.
  const fixture={createdAt:Date.now(),events:[],core:{limit:5000,remaining:5000,used:0,resetMs:Date.now()+quotaWindowMs},graphql:{limit:5000,remaining:5000,used:0,resetMs:Date.now()+quotaWindowMs}};
  if(partial)fixture.apiEntities={'repos/acme/widget/actions/runs/102/attempts/1/jobs?per_page=100&page=1':{body:JSON.stringify({total_count:3,jobs:[{id:1021,run_id:102,head_sha:'a'.repeat(40),name:'unit tests',status:'completed',conclusion:'failure',html_url:'https://github.com/acme/widget/actions/runs/102/job/1021',steps:[]}]})}};
  Object.assign(fixture,fixtureOverrides);
  const prepared=prepare(root,fixture);
  writeFileSync(join(root,'fixture.json'),JSON.stringify(fixture));
  const driver=join(root,'driver.mjs');
  writeFileSync(driver,`import assert from 'node:assert/strict';import {readFileSync,renameSync,writeFileSync,existsSync} from 'node:fs';import {parseCapture} from ${JSON.stringify(reader)};import {holdCiAdmission,admittedCiStage} from ${JSON.stringify(admissionHelper)};
const root=${JSON.stringify(root)};const pause=ms=>new Promise(r=>setTimeout(r,ms));const screen=()=>parseCapture(readFileSync(process.env.GH_GLANCE_CAPTURE_OUT,'utf8'),{cols:${cols},rows:24}).finalFrame.lines.join('\\n');const calls=()=>readFileSync(process.env.GH_GLANCE_CAPTURE_OUT+'.calls','utf8').split('\\n').filter(Boolean);const send=k=>process.stdout.write(k);const until=async(fn,timeout=18000)=>{const end=Date.now()+timeout;while(Date.now()<end){try{if(fn())return;}catch{}await pause(50);}throw Error('UI barrier '+fn+'\\n'+screen());};const save=name=>writeFileSync(root+'/'+name+'.txt',screen());
const nativeEvents=()=>{try{return readFileSync(root+'/native.jsonl','utf8');}catch(error){if(error.code!=='ENOENT')throw error;return '';}};const admittedStage=(text,key)=>admittedCiStage({screen,until,pause,send,calls,nativeEvents},text,key);
try{${program}}catch(error){writeFileSync(root+'/failure',String(error));}finally{send('q');}`);
  const result=capture({cols,rows:24,signal:'none',settle:45,args:`--repo acme/widget --refresh ${refresh} --background off${connected?' --connect local':''}`,configHome:root,env:{GH_GLANCE_FIXTURE_STATE:join(root,'fixture.json'),GH_GLANCE_CAPTURE_LIVE_FLUSH:'1',GH_GLANCE_CI_EVENTS:join(root,'native.jsonl'),NODE_OPTIONS:`--import ${preload}`,NO_COLOR:'1',...env},stdin:`node '${driver}'`});
  assert.equal(result.exitCode,0);assert.equal(existsSync(join(root,'failure')),false,existsSync(join(root,'failure'))?readFileSync(join(root,'failure'),'utf8'):'');assert.equal(result.altEnter,result.altExit);
  if(process.env.GH_GLANCE_CI_CAPTURES)for(const name of ['details','log','connected','partial','restart'])if(existsSync(join(root,name+'.txt')))writeFileSync(join(process.env.GH_GLANCE_CI_CAPTURES,`phase3-${cols}-${name}.txt`),readFileSync(join(root,name+'.txt')));
  return {result,root,prepared};
}
for(const cols of [100,40])test(`CI exact selected attempt/job/log and return at ${cols} columns`,t=>{
  const {root,result}=scenario(t,{cols,program:`await until(()=>screen().includes('ci: pin actions')&&screen().includes('Watching'));assert.equal(calls().filter(c=>c.includes('/attempts/')||c.includes('/actions/runs/102?')).length,0);send('j');await pause(150);send('j');await until(()=>screen().split('\\n').some(line=>line.includes('>')&&line.includes('restore')));send('d');const metadata=await admittedStage('2/2 jobs loaded','d');writeFileSync(root+'/metadata-attempts.json',JSON.stringify(metadata));save('details');assert.ok(screen().includes('attempt 1'));assert.ok(screen().includes('unit tests'));send('l');await admittedStage('Log complete','l');save('log');assert.ok(screen().includes('test failed'));send('\\r');await until(()=>calls().some(c=>c.includes('/actions/runs/102/job/1021')));send('\\u001b');await until(()=>!screen().includes('CI evidence'));assert.ok(screen().includes('ci: pin actions'));`});
  const calls=result.fixtureCalls,metadata=JSON.parse(readFileSync(join(root,'metadata-attempts.json'),'utf8'));assert.equal(calls.filter(c=>c.includes('/actions/runs/102?')).length,metadata.retried?metadata.runBefore+1:1);assert.equal(calls.filter(c=>c.includes('/attempts/1/jobs?')).length,1);assert.equal(calls.some(c=>c.includes('--log')),false);
  const events=readFileSync(join(root,'native.jsonl'),'utf8').trim().split('\n').map(JSON.parse);assert.deepEqual(events.map(e=>[e.stage,e.authorization]),[['api',true],['storage',false]]);
});
test('CI partial attempt page discloses incomplete coverage',t=>scenario(t,{partial:true,program:`await until(()=>screen().includes('Watching')&&screen().includes('ci: pin actions'));send('j');await pause(150);send('j');await until(()=>screen().split('\\n').some(line=>line.includes('>')&&line.includes('restore')));send('d');await until(()=>screen().includes('1/3 jobs loaded'));assert.ok(screen().includes('partial coverage'));save('partial');`}));
test('connected CI details never acquire local GitHub or Jev evidence',t=>{const {result}=scenario(t,{connected:true,program:`await until(()=>/Disconnec|collector|Restore/.test(screen()));send('d');await until(()=>screen().includes('standalone only'));save('connected');send('\\r');await until(()=>screen().includes('No page available'));assert.ok(!calls().some(c=>c.startsWith('open ')));assert.equal(calls().filter(c=>c.startsWith('api ')).length,0);`});assert.equal(result.fixtureCalls.some(c=>c.startsWith('api ')),false);});

test('a paste in the CI range editor stays text, including q',t=>scenario(t,{program:`await until(()=>screen().includes('Watching')&&screen().includes('ci: pin actions'));send('j');await pause(150);send('j');await until(()=>screen().split('\\n').some(line=>line.includes('>')&&line.includes('restore')));send('d');await admittedStage('2/2 jobs loaded','d');send('l');await admittedStage('Log complete','l');send('e');await until(()=>screen().includes('CI range >'));send('\\u001b[200~1-1q\\u001b[201~');await until(()=>screen().includes('CI range > 1-1q'));send('\\u007f');await until(()=>/CI range > 1-1(?!q)/.test(screen()));send('\\r');await until(()=>!screen().includes('CI range >'));`}));

test('late actual closure permits explicit log retry and clears the held-charge UI',t=>scenario(t,{env:{GH_GLANCE_CI_MODE:'late-close-once'},program:`await until(()=>screen().includes('Watching')&&screen().includes('ci: pin actions'));send('j');await pause(150);send('j');await until(()=>screen().split('\\n').some(line=>line.includes('>')&&line.includes('restore')));send('d');await admittedStage('2/2 jobs loaded','d');send('l');await admittedStage('Quota charge held','l');send('e');await until(()=>screen().includes('Load a job log'));assert.match(screen(),/Quota charge held|Closure hold resolved/);await until(()=>screen().includes('Closure hold resolved'),6000);send('l');await admittedStage('Log complete','l');assert.ok(!/Quota charge held|closure unverified|uncertainty window/.test(screen()));`}));

test('Escape cancels CI acquisition and preserves ordinary navigation for a fresh selection',t=>scenario(t,{fixtureOverrides:{delayByCommand:{'ci-run':600}},program:`await until(()=>screen().includes('Watching')&&screen().includes('ci: pin actions'));send('j');await pause(150);send('j');await until(()=>screen().split('\\n').some(line=>line.includes('>')&&line.includes('restore')));send('d');await until(()=>screen().includes('Loading exact run'));send('\\u001b');await until(()=>!screen().includes('CI evidence'));await pause(900);assert.ok(!screen().includes('CI evidence'));send('j');await until(()=>screen().split('\\n').some(line=>line.includes('>')&&line.includes('bump dependencies')));send('d');await until(()=>screen().includes('Run 103; attempt 1'));assert.ok(!screen().includes('Run 102;'));`}));
test('source generation change retires pending CI facts before late metadata can publish', t => {
  const env = {};
  return scenario(t, {
    refresh: 5,
    fixtureOverrides: { delayByCommand: { 'ci-run': 6000 } },
    env,
    prepare(root) {
      env.GH_GLANCE_FIXTURE_ACCOUNT_FILE = join(root, 'account.json');
      writeFileSync(env.GH_GLANCE_FIXTURE_ACCOUNT_FILE, '{}');
    },
    program: `
      await until(() => screen().includes('Watching') && screen().includes('ci: pin actions'));
      send('j'); await pause(150); send('j');
      await until(() => screen().split('\\n').some(line => line.includes('>') && line.includes('restore')));
      send('d');
      await until(() => screen().includes('Loading exact run'));
      const runs = JSON.parse(readFileSync(new URL('./fixtures/actions-runs.json', ${JSON.stringify(reader)}), 'utf8'));
      runs[1].updatedAt = '2026-08-01T09:02:28Z';
      const endpoint = 'repos/acme/widget/actions/runs?exclude_pull_requests=true&per_page=60';
      const path = process.env.GH_GLANCE_FIXTURE_ACCOUNT_FILE;
      writeFileSync(path + '.next', JSON.stringify({ apiEntities: { [endpoint]: { body: JSON.stringify(runs) } } }));
      renameSync(path + '.next', path);
      await until(() => screen().includes('Run changed;'));
      await pause(1200);
      assert.ok(screen().includes('Run changed;'));
      assert.ok(!screen().includes('2/2 jobs loaded'));
    `,
  });
});

function seedLiveV7(root,fixture,version=7){const now=Date.now(),registryRoot=identityRegistryRoot({env:{XDG_CONFIG_HOME:root}});const claim=claimIdentityBootstrap(registryRoot,{credentialKey:syntheticCredential.credentialKey,host:'github.com',now:now-100000});assert.equal(claim.ok,true);const finished=finishIdentityBootstrap(registryRoot,{credentialKey:syntheticCredential.credentialKey,...claim.value,now:now-100000,response:{status:200,body:{id:1,login:'octocat'},rateLimit:{resource:'core',limit:5000,used:0,remaining:5000,resetMs:Math.floor(fixture.core.resetMs/1000)*1000}}});assert.equal(finished.ok,true);const scope=createQuotaScope(finished.value,{root:registryRoot}),state=JSON.parse(readFileSync(scope.path));state.version=version;const id=randomUUID();state.leases[id]={expiresAt:now+6000,floorMs:5000,activeTab:'actions',phaseSeed:{seed:id,registeredAt:now-1000},demand:{core:1,graphql:0}};const raw=JSON.stringify(state)+'\n';writeFileSync(scope.path,raw);writeFileSync(join(root,'old-state.json'),JSON.stringify({path:scope.path,raw}));return {path:scope.path,raw};}
for(const [version,cols] of [[7,100],[7,40],[8,100]])test(`GV9-PTY-01 live protocol${version} lease recovers on ordinary control wake at ${cols} columns`,t=>{
  const {root,prepared}=scenario(t,{cols,prepare:(root,fixture)=>seedLiveV7(root,fixture,version),program:`await until(()=>/Restart|Old pane/.test(screen()));save('restart');assert.equal(calls().filter(call=>call.startsWith('api ')).length,0);assert.ok(!existsSync(root+'/native.jsonl'));const old=JSON.parse(readFileSync(root+'/old-state.json','utf8'));assert.equal(readFileSync(old.path,'utf8'),old.raw);assert.ok(!existsSync(old.path+'.pre-v${version+1}.backup'));await until(()=>screen().includes('ci: pin actions')&&screen().includes('Watching'));assert.equal(JSON.parse(readFileSync(old.path,'utf8')).version,9);assert.equal(readFileSync(old.path+'.pre-v${version+1}.backup','utf8'),old.raw);`});
  assert.equal(JSON.parse(readFileSync(prepared.path)).version,9);assert.equal(readFileSync(prepared.path+`.pre-v${version+1}.backup`,'utf8'),prepared.raw);assert.ok(root);
});

test('explicit setup check preserves the live-v7 restart reason and retries after control recovery',t=>scenario(t,{quotaWindowMs:60000,prepare:seedLiveV7,program:`await until(()=>/Restart|Old pane/.test(screen()));send('s');await until(()=>screen().includes('Setup check unavailable'));assert.ok(!screen().includes('while account coordination recovers'));assert.ok(screen().includes('Restart all gh-glance panes'));assert.equal(calls().filter(call=>call.includes('total_count')).length,0);await until(()=>screen().includes('ci: pin actions'));send('s');await until(()=>screen().includes('Workflows found'));assert.equal(calls().filter(call=>call.includes('total_count')).length,1);`}));

test('job navigation before metadata arrives leaves the pending evidence request usable',t=>scenario(t,{fixtureOverrides:{delayByCommand:{'ci-run':600}},program:`await until(()=>screen().includes('Watching')&&screen().includes('ci: pin actions'));send('j');await pause(150);send('j');await until(()=>screen().split('\\n').some(line=>line.includes('>')&&line.includes('restore')));send('d');await until(()=>screen().includes('Loading exact run'));send('j');await pause(100);assert.ok(screen().includes('Loading exact run'));await until(()=>screen().includes('2/2 jobs loaded'));`}));
test('CI source refresh requests a fresh conditional observation instead of accepting its fresh cache',t=>scenario(t,{program:`await until(()=>screen().includes('Watching')&&screen().includes('ci: pin actions'));send('j');await pause(150);send('j');await until(()=>screen().split('\\n').some(line=>line.includes('>')&&line.includes('restore')));send('d');await until(()=>screen().includes('2/2 jobs loaded'));const listCalls=()=>calls().filter(call=>call.includes('/actions/runs?'));assert.equal(listCalls().length,1);send('r');await until(()=>listCalls().length===2,3000);assert.ok(listCalls()[1].includes('If-None-Match'));await until(()=>screen().includes('Watching')&&!screen().includes('CI evidence'));`}));

for(const stage of ['run','jobs'])test(`CI forced ${stage} admission hold requires an explicit metadata and log retry`,t=>scenario(t,{quotaWindowMs:3600000,fixtureOverrides:stage==='jobs'?{delayByCommand:{'ci-run':800}}:{},program:`await until(()=>screen().includes('Watching')&&screen().includes('ci: pin actions'));send('j');await pause(150);send('j');await until(()=>screen().split('\\n').some(line=>line.includes('>')&&line.includes('restore')));if(${stage==='run'})holdCiAdmission(root);send('d');if(${stage==='jobs'}){await until(()=>calls().some(call=>call.includes('/actions/runs/102?')));holdCiAdmission(root);}const metadata=await admittedStage('2/2 jobs loaded','d');assert.equal(metadata.retried,true);assert.equal(metadata.runBefore,${stage==='jobs'?1:0});assert.equal(metadata.jobsBefore,0);assert.equal(calls().filter(call=>call.includes('/actions/runs/102?')).length,metadata.runBefore+1);assert.equal(calls().filter(call=>call.includes('/attempts/1/jobs?')).length,1);holdCiAdmission(root);send('l');const log=await admittedStage('Log complete','l');assert.equal(log.retried,true);assert.equal(readFileSync(root+'/native.jsonl','utf8').trim().split('\\n').length,2);`}));

test('CI browser failure keeps the selected job and Enter retries only the open', t => {
  const env = {};
  const {result} = scenario(t, {env, prepare(root) {
    env.GH_GLANCE_FIXTURE_OPEN_DELAY = '0.6';
    env.GH_GLANCE_CI_LOG_FILE = join(root, 'log.txt');
    writeFileSync(env.GH_GLANCE_CI_LOG_FILE, 'test failed\n'.repeat(16));
    env.GH_GLANCE_FIXTURE_OPEN_FAILURE_FILE = join(root, 'fail-open');
    writeFileSync(env.GH_GLANCE_FIXTURE_OPEN_FAILURE_FILE, '');
  }, program: String.raw`
await until(() => screen().includes('ci: pin actions') && screen().includes('Watching'));
send('j'); await pause(150); send('j');
await until(() => screen().split('\n').some(line => line.includes('>') && line.includes('restore')));
send('d'); await admittedStage('2/2 jobs loaded', 'd');
send('l'); await admittedStage('Log complete', 'l');
const requests = () => calls().filter(line => line.startsWith('api '));
const opens = () => calls().filter(line => line.startsWith('open '));
const before = requests();
send('\r');
await until(() => opens().length === 1);
send('\u001b[6~');
await until(() => screen().includes('lines 9-16'));
await until(() => screen().includes('Could not open GitHub'), 3000);
assert.match(screen(), /Enter retries/);
assert.match(screen(), /unit tests/);
assert.doesNotMatch(screen(), /fixture browser unavailable|https:|Error:/);
assert.equal(opens().length, 1);
renameSync(root+'/fail-open', root+'/failed-once');
send('\r');
await until(() => opens().length === 2);
send('\u001b[5~');
await until(() => !screen().includes('Could not open GitHub') && screen().includes('lines 1-8'), 3000);
assert.deepEqual(opens(), Array(2).fill('open https://github.com/acme/widget/actions/runs/102/job/1021'));
assert.deepEqual(requests(), before);
assert.match(screen(), /unit tests/);
`});
  assert.equal(result.fixtureCalls.filter(call => call.startsWith('open ')).length, 2);
});

test('leaving CI cancels a pending open and repeat Enter starts it only once', t => {
  const env = {GH_GLANCE_FIXTURE_STALL_VIEW: '1'};
  scenario(t, {env, prepare(root) { env.GH_GLANCE_FIXTURE_OPEN_PID = join(root, 'pid'); }, program: String.raw`
await until(() => screen().includes('ci: pin actions') && screen().includes('Watching'));
send('j'); await pause(150); send('j');
await until(() => screen().split('\n').some(line => line.includes('>') && line.includes('restore')));
send('d'); await admittedStage('2/2 jobs loaded', 'd');
send('\r');
await until(() => existsSync(root + '/pid'));
const pid = Number(readFileSync(root + '/pid', 'utf8'));
process.kill(pid, 0);
send('\r'); await pause(150);
send('\u001b');
await until(() => !screen().includes('CI evidence'));
await until(() => { try { process.kill(pid, 0); return false; } catch (e) { return e.code === 'ESRCH'; } }, 2500);
assert.equal(calls().filter(call => call.startsWith('open ')).length, 1);
assert.ok(!screen().includes('Could not open GitHub'));
`});
});
