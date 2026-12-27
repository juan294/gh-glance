# Security Policy

## Supported Versions

Only the current release line receives security patches.

| Version | Supported           |
| ------- | ------------------- |
| 0.24.x  | Yes                 |
| 0.23.x  | No                  |
| 0.22.x  | No                  |
| 0.21.x  | No                  |
| 0.20.x  | No                  |
| 0.19.x  | No                  |
| 0.18.x  | No                  |
| 0.17.x  | No                  |
| 0.16.x  | No                  |
| 0.15.x  | No                  |
| 0.14.x  | No                  |
| 0.13.x  | No                  |
| 0.12.x  | No                  |
| 0.11.x  | No                  |
| 0.10.x  | No                  |
| 0.9.x   | No                  |
| 0.8.x   | No                  |
| 0.7.x   | No                  |
| 0.6.x   | No                  |
| 0.5.x   | No                  |
| 0.4.x   | No                  |
| 0.3.x   | No                  |
| 0.2.x   | No                  |
| < 0.2   | No (never released) |

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues.**

### Preferred: GitHub Private Vulnerability Reporting

Use GitHub's built-in private disclosure mechanism:

1. Go to https://github.com/juan294/gh-glance/security/advisories
2. Click "Report a vulnerability"
3. Fill in the details -- include steps to reproduce, impact assessment, and any suggested mitigations

### Alternative: Email

Send a report to **juan294@gmail.com** with the subject line:
`[gh-glance] Security vulnerability report`

Include:

- Description of the vulnerability
- Steps to reproduce
- Potential impact
- Suggested fix (if any)

## Disclosure Timeline

| Milestone | Target |
|-----------|--------|
| Acknowledge receipt | Within 48 hours |
| Initial assessment | Within 5 days |
| Patch for critical issues | Within 14 days of confirmation |
| Patch for non-critical issues | Within 60 days |
| Public disclosure | After patch is released |

We follow coordinated disclosure and will notify you before publishing any advisory.

## Security Model

gh-glance shells out to the `gh` CLI via Node's `execFile` with fixed argument
arrays (`execFile("gh", ["run", "list", ...])`) -- never a shell string built
by concatenating repository data. There is no code path that interpolates
issue titles, branch names, commit messages, or any other repository-supplied
text into a shell command. This rules out shell injection as an attack
surface.

The dashboard also renders untrusted repository content -- issue and pull
request titles, commit messages, branch and label names, advisory summaries.
On a public repository anyone can choose those strings, and a commit subject has
no byte restrictions at all. Because a terminal interprets control characters,
that content is sanitized where it enters the application, in the parsing step,
before it is stored or rendered:

- **Stripped:** C0 control characters (`U+0000`-`U+001F`), `DEL`, and C1
  (`U+0080`-`U+009F`). That covers `ESC`, so no escape sequence an attacker
  writes can be assembled by the terminal -- no hyperlink spoofing, no cursor
  movement over already-drawn rows, no bell, and no newline inflating one row
  into several. Each run is replaced with a space rather than deleted.
- **Deleted:** the explicit bidirectional overrides and isolates
  (`U+202A`-`U+202E`, `U+2066`-`U+2069`). A single `RLO` in an issue title makes
  the rest of that cell render reversed on any terminal that applies bidi
  reordering, which is the same "the row shows something other than its data"
  failure the control-character strip prevents -- and because these measure as
  zero columns, they cost no width and survived truncation untouched. Deleted
  rather than replaced with a space, precisely because they measure zero: a
  space would add a visible column and shift every cell to its right.
- **Preserved:** everything else, including emoji and ZWJ sequences, CJK and
  other wide characters, combining marks, and genuine right-to-left text. `LRM`
  and `RLM` (`U+200E`/`U+200F`) are untouched, because they are how ordinary
  mixed-direction Arabic and Hebrew titles render correctly -- the deletion above
  is scoped to the explicit overrides, not to bidi as a category. A sanitizer
  that stripped by "printability" would also erase the tool's own status icons
  and desynchronize column alignment.
- **Clamped:** each field is limited to 300 codepoints, cut on a codepoint
  boundary so a surrogate pair is never severed.

This is the application's own guarantee, made at its own boundary. It does not
rely on the rendering library's behaviour, which is documented to preserve some
escape sequences on purpose so that callers can pass styled strings through.

The [Updates panel](docs/user-manual.md#checking-for-updates) makes requests to one fixed address, `https://registry.npmjs.org/gh-glance/latest`: by default once a day for all panes of one configuration directory, and when you ask for it with `U` or `r`. `GH_GLANCE_UPDATES=manual` leaves only the second kind and `GH_GLANCE_UPDATES=off` leaves none. A request sends no account, repository, token, npm setting or gh-glance version, follows no redirect, and reads at most 64 KiB within five seconds. Only a plain `major.minor.patch` version is used from the reply. Links and commands in the reply are ignored: the browser opens two addresses that are fixed in the program, and the upgrade command is chosen from local file paths. gh-glance never runs that command. The clipboard and browser helpers are started with fixed arguments and a short list of environment variables, which excludes every token and `NODE_OPTIONS`.

Panes share the result in `updates/state.json` beside `preferences.json`. The file holds one random identifier, version numbers, times and your last answer to the reminder. It holds no repository, account, command, path or npm response. gh-glance creates the directory with mode `0700` and the file with mode `0600`. It refuses a link, a file or directory of another user, one that others can read or write, and any content that it does not recognize. It reports such a file in the Updates panel, does not change it, and makes no automatic check.

Values arriving from the API are also read through an own-property check before
being used as lookup keys, so a field whose value happens to be `constructor` or
`__proto__` cannot return an unexpected object into the render path.

Successfully parsed rows can be persisted in an authorization-and-target-scoped
`dashboard-cache.json` beside the width-preference file. The cache contains
sanitized repository data such as titles, authors, branches, and Security
findings, but it never contains a GitHub token or other credential. It retains
at most 32 repository targets and 60 rows per tab. The account namespace is
derived from the effective host, a one-way SHA-256 digest of the selected
credential, and its authorization generation. Two credentials for the same
verified account share quota coordination but cannot hydrate each other's
private rows. Unused environment credentials do not change either identity. Raw
token values are never serialized. On POSIX systems, gh-glance restricts the
parent config directory to `0700`, writes temporary and final files as `0600`,
and replaces them atomically. A bounded advisory lock plus three-way merge
preserves unrelated targets, tabs, and width choices when several panes write
at once. Missing, corrupt, future-version, locked, or unwritable state is
advisory: it is ignored rather than weakening authentication or preventing
startup. A failed or blind Security observation never replaces a
last-known-good alert set with an empty one.

Live panes also coordinate through a private `coordination-v2/acquisition.json`
store. A versioned query key binds host, admitted repository identity, access
partition, resource, projection, page size, filters, and cursor generation.
That lightweight file contains claims, subscriptions, generations, bounded
content digests, and references to private per-query snapshot artifacts. Each
artifact contains only sanitized rows and validated ETag/body pairs. A producer
writes the artifact before atomically publishing its metadata reference, so a
reader sees the complete old or new generation rather than a partial pair.
Unreferenced artifacts are removed after publication. Neither layer persists
raw credentials or reuses saved rate-limit headers as authority. Source success
and content-change timestamps remain separate, so a conditional 304 updates
freshness without pretending the display changed.

The optional local collector uses one fixed Unix-domain socket inside the same
private config root. The directory is `0700` and the socket, lock, configuration,
and state files are `0600` on POSIX. Startup rejects symlinked or differently
owned roots, refuses a live owner, and removes stale artifacts only after dead
owner plus inode evidence. Shutdown removes only the lock and socket identities
created by that service instance. Collector hosting and the stdio bridge are not
supported on Windows; no TCP fallback exists.

The collector's optional webhook listener is disabled by default and accepts
only the fixed `/webhooks/github` route on literal loopback addresses. Public
exposure, TLS termination, reverse-proxy configuration, and webhook
registration remain user-owned. The secret path must be absolute and name a
regular, current-user-owned mode-0600 file. The listener authenticates the
exact raw body with HMAC SHA-256 and constant-time comparison before JSON
parsing, target mapping, or queue mutation. It requires JSON content type and
bounded delivery/event headers, limits reads to 25 MiB and ten seconds, and
caps concurrent requests at 32. Buffered request bodies also share a 50 MiB
aggregate allowance; excess concurrent bodies receive 503 without displacing
accepted durable work. The ten-second limit is one absolute body deadline from
handler entry; continued byte activity cannot extend it.

Accepted delivery IDs are retained for at most 24 hours and capped at 10,000;
pending invalidations are compact repository/resource keys capped at 512. Raw
event bodies, signatures, and secrets are not persisted, logged, included in
metrics, or sent over the collector protocol. A 202 response means that the
compact invalidation was durably accepted, not that GitHub data is fresh. Queue
capacity or storage failure returns an error so the sender can retry. Workers
coalesce one key for one second, use the normal governor and secondary-limit
admission path, and remove durable work only after a newer API-validated
generation is published. Access-change events retire the old binding and
revalidate repository access for every target subscription, including uncovered
and background-off resources, before its in-flight result can publish. Queue
replacement fsyncs the new file and its parent directory before 202. Its lock
records PID and nonce ownership; recovery requires dead-owner evidence and an
inode match rather than file age. Negative or materially future queue timestamps
fail closed.

The collector trust boundary is one OS user, not multiple tenants. Its strict
configuration maps each exact host/repository target to one named provider.
Clients never send credentials or arbitrary GitHub operations. Wire frames are
newline-delimited JSON capped at 1 MiB; large snapshots use digest-checked,
ordered chunks capped at 512 KiB and assemble to at most 8 MiB. Per-client and
aggregate outbound queues are bounded, and a stalled client is disconnected.
Wire snapshots project sanitized display rows, pagination, semantic holds, and
source timestamps only. They exclude tokens, access/quota digests, local paths,
validators, raw bodies, reservations, and provider details.

Collector providers default to the current OS user's host-specific `gh` login.
The optional `github-app` provider accepts only a validated host, client ID,
installation ID, absolute private-key path, repository-ID allowlist, and an
explicit read-only permission set. The private key must be a regular,
current-user-owned mode-0600 file. It is read only on the collector machine and
is never sent over the collector protocol. RS256 JWTs live only for signing and
the installation token remains memory-only. App authentication uses a separate
native HTTPS path with the fixed installation-token endpoint,
normal TLS verification, no redirects, a ten-second deadline, and a 1 MiB
response bound. GitHub.com uses `api.github.com`; Enterprise Server uses its
validated host and `/api/v3` prefix.

Installation data continues through the governed `gh api` path. Each child
environment removes all competing GH/GITHUB token variables before setting the
one host-appropriate installation token; tokens and JWTs never enter argv,
state, diagnostics, wire frames, or errors. Installation and human principals
have separate quota identities. Equivalent token renewal keeps the same quota
and access partition, while repository/permission authority changes fence old
snapshots. Mint attempts use a separate persisted rolling allowance and are
not treated as free or merged with data-budget headers. A durable PID/nonce
lease serializes mint ownership across collector processes; abandoned owners
enter bounded backoff, and a persisted authorization revision rejects any mint
that completes after installation authority changes. Installation core
authority comes from conditional `/installation/repositories?per_page=1`, never
`/user`. Authentication, permission, suspension, expiry, and unsupported-source
failures retain last-known-good rows and never fall back to a personal token.

Selected failed/timed-out job logs are a second bounded native HTTPS path,
available only after an explicit standalone action. One admitted authenticated
GET targets the validated host, repository and job's fixed GitHub log endpoint.
Its redirect permits at most one credential-free HTTPS storage GET; further
redirects, invalid storage URLs and unsupported proxies fail closed with an Open
GitHub action. Normal TLS verification stays enabled. Both stages share a 1 MiB
byte bound and a 20-second deadline. Unproven connection closure retains the
conservative quota charge. Captured logs stay in session memory and never enter
dashboard caches, acquisition snapshots or collector frames.

Optional Jev interpretation requires an interactive standalone dashboard,
`--jev`, `TYPESAFE_API_KEY` and explicit permission for the exact repository/access
scope. The pinned SDK sends only to `https://api.typesafe.ai/v1/systemone`, using
`jev-1.14.0`, disabled SDK logging and automatic retries, a four-second action
deadline and a bounded session call cap. Every child-process environment removes
`TYPESAFE_API_KEY`. The key, permissions and normalized results are not persisted
in application state; `x` revokes permission, cancels work and clears results.
In CI it also clears the active log and excerpt. This makes no guarantee about
the provider's retention policy.

Focus discloses topic text, titles, available labels and PR branches. Attention
badges disclose titles, available labels and branches. Separate account,
repository, author, body and URL fields are omitted, but literal metadata can
still identify a project or contain private information. CI interpretation
previews the exact sanitized excerpt before every send, with original line
references and omission/truncation disclosures. Known credential patterns,
authorization/cookie headers, private-key blocks and signed links are redacted
and block submission of the selected range. A clean smaller range can be
reviewed separately. Redaction is not a guarantee that text is secret-free.
Typing, startup, polling and source refresh never send model requests. Model
observations cannot change GitHub conclusions, authorize actions or alter exact
attention membership, reasons or ordering. The live provider contract and
semantic accuracy remain unqualified.

The published npm artifact is also a security boundary. Its manifest contains
only `index.mjs`, `package.json`, `README.md`, `CHANGELOG.md`, and `LICENSE`;
tests, fixture credentials, private keys, collector configuration, webhook
secrets, queues, caches, and coordination state are excluded. Package and deep
imports remain closed through `exports: {}` so internal test seams do not become
an unsupported programmatic API.

Remote collector clients reuse that protocol only through the user's existing
SSH configuration. The process argv is fixed to `ssh -T -o BatchMode=yes -o
ClearAllForwardings=yes -o ForwardAgent=no -- <validated-alias> 'gh-glance
--collector-stdio'`; aliases cannot begin with `-` or contain shell syntax.
Repository names and received row text never enter the remote command. Host-key
checking is not disabled, forwarding and agent forwarding are explicitly disabled, and no key,
software, collector service, or remote configuration is installed or started.

The SSH child receives a deliberate environment allowlist needed by SSH itself.
Local GitHub token variables, `GH_CONFIG_DIR`, `XDG_CONFIG_HOME`, arbitrary
environment values, credential hashes, and local state paths are excluded.
Remote stderr is byte-bounded, redacted, sanitized, and reduced to one concise
diagnostic. Disconnects do not activate the local GitHub data path. The client
kills only the SSH process it created; the shared collector and other clients
continue.

Each SSH snapshot includes collector wall time alongside the already separate
source-success and source-change timestamps. The client keeps a monotonic lower
bound for source age and persists it with the client checkpoint and server epoch
under a private collector-alias/target namespace. Receipt, reconnect, cache load,
or backward wall-clock movement cannot claim newer evidence. Browser opening is
local and accepts only HTTPS URLs on the validated target host.

One nonce-fenced producer owns each due query generation. Its 45-second claim
is heartbeated every ten seconds, and expiration alone cannot transfer
ownership: takeover also requires PID-confirmed death or explicit cancellation.
An indeterminate or suspended owner therefore pauses duplicate acquisition.
No store lock is held during governor admission or network I/O. Busy, corrupt,
unwritable, malformed, oversized, or capacity-exhausted state fails closed and
never falls back to independent pane polling.

Shared acquisition is bounded to 32 MiB total, 1 MiB per entity, 512 entities,
32 live targets, and 128 active subscriptions. Live targets are pinned;
inactive least-recently-used generations are evicted first. Payloads and
capability observations remain access-partitioned. The existing display cache
can migrate validated rows, but it cannot invent validators that were absent.

API admission uses a separate `coordination-v2/quota-<scope hash>.json` file in
the same private directory. Its SHA-256 scope binds the effective host to the
verified principal kind and numeric ID. Neither raw value is stored in the
name or quota ledger. The governor contains only
protocol data: REST/GraphQL observations and epochs, leases, intents,
reservations, fair-lane cursors, probe state, and shared rate-limit blocks. It
contains no token, raw host, login, account identifier, repository, working
directory, title, author, branch, alert, or other cached row. The canonical
state also contains no PID; an ephemeral lock-owner record contains only a PID
and random nonce so a live or suspended owner cannot be mistaken for a dead
one.

Unlike the advisory row cache, the governor is an authorization boundary for
quota-consuming subprocesses. Its directory is `0700`, and canonical,
temporary, lock, recovery-marker, and quarantine files are created as `0600` on
POSIX systems. State replacement is atomic; lock release and dead-owner
quarantine require the exact nonce. Missing state is initialized only while the
private lock is held. Corrupt, stale, busy, or unwritable coordination denies
the request instead of falling back to process-local polling. Started,
interrupted, or process-lost reservations stay charged conservatively until a
later clean probe can account for them.

A separate private `coordination-v2/registry.json` stores credential digests,
verified host/account identities, authorization generations, bootstrap attempt
receipts, migration state, and HTTP permit ownership and waiters. This identity registry
can contain a sanitized login and numeric account ID; it contains no raw
credential or repository rows. The root registry lock precedes a quota-ledger
lock, and neither lock is held across a network request. Unknown identities
must claim a persisted, bounded `/user` attempt before any data is admitted.
Started attempts retain conservative debt across crashes and restarts. Shared
HTTP permits allow up to three concurrent admitted requests per host, preserve
FIFO starts with a minimum 250 ms gap, and enforce the maximum observed cooldown
deadline. Each host permits at most 128 FIFO waiters
containing only process IDs, nonces and bounded timing data. Dead or expired
waiters are pruned. Cancellation removes its matching nonce; if storage is
temporarily unavailable, deferred cleanup remains bounded by the deadline.
Cleaning up a waiter never erases quota uncertainty.

Upgrading from the legacy governor requires stopping old panes first. A live
legacy lease blocks activation with a restart-required message. After leases
stop, uncertain old charges and rate-limit holds must be reconciled or expire
through their applicable reset before new admission. Legacy files are retained
as evidence, and corrupt or unknown state fails closed. Discoverable old leases
that reappear pause new admission. An old binary does not understand this
protocol: arbitrary old binaries started later, panes using a different config
root, and processes on another machine cannot be made participants by this
local migration guard. There is no mixed-version coordination guarantee.

The repository target is the one user-supplied value that both reaches a
subprocess argument and is interpolated into a `gh api` request path, so it is
validated once at the boundary. The `owner/name` half is matched against what
GitHub actually issues as a name: it must contain at least one character that is
not a dot, and may not end in `.git`. That is what rejects `owner/..`, which
otherwise reached the path as `repos/owner/../dependabot/alerts` -- `gh`
forwards the dot segment unnormalized and GitHub resolves it server-side to a
different endpoint than the one intended. Names that merely contain or begin
with a dot, like `owner/.github`, stay valid. When a host is present
(`--repo host/owner/name`), it is validated separately -- as a dotted hostname,
which is what keeps a three-part typo a rejected typo rather than a request to
somewhere else -- and it is **never** interpolated into a request path. It is
passed to `gh` as a `--hostname` argument instead.

Plain `--doctor` prints a report intended to be attached to a bug report. It
reads local evidence and starts no GitHub API request or credential resolution.
The explicit `--doctor --probe` form performs bounded capability requests only
after shared-governor admission. Neither mode prints credentials. Environment
values are printed only for a short curated list
-- the variables that are themselves the thing being diagnosed, such as
`GH_HOST`, `GH_REPO` and `NO_COLOR`. Every other variable it finds, including any
`GH_*`/`GITHUB_*` name it was never told about, is reported as present or absent
and never by value, not even a prefix. Presence-only is the default and printing
is the exception, rather than the other way round, so a credential in a variable
nobody anticipated fails safe. On top of that: anything token-shaped anywhere in
the captured text is replaced; credentials embedded in proxy and remote URLs are
stripped; and no API response bodies are included, only their sizes.

The same redaction covers the other two things this program writes outside the
dashboard: the `--verbose` log, and the message printed if it crashes. Both are
artifacts users are invited to attach to a bug report, and `gh` error messages
quote the URL they failed on -- which is a real path for a credential to reach
them.

Default standalone and `gh` collector providers delegate authentication to the
existing `gh auth login` session, including on GitHub Enterprise and EMU hosts.
Ordinary repository metadata goes through the `gh` CLI; selected standalone job
logs use the bounded native adapter described above. Effective credential
selection follows `gh`'s host-specific environment precedence. When no
applicable environment token is selected, a dedicated non-logging `gh auth
token --hostname <host>` call obtains the local credential, hashes it
immediately, and discards the raw output. Resolution is cached until relevant
configuration changes.

An explicitly configured GitHub App provider is the one authentication
exception: the collector reads its private key locally and uses bounded native
HTTPS to mint an installation token, then supplies that memory-only token to
governed `gh api` data calls. No token or private key is placed in command
arguments, returned to the UI, logged, or written to disk; keychain databases
are never read directly. Failure authentication diagnosis uses cached verified
identity or reports that identity is unavailable, without a network-backed `gh
auth status` call. Optional account and repository strings are sanitized before
rendering, and doctor output remains protected by the presence-only and
redaction rules above. Human login, authorization refresh, and account switching
remain explicit user-owned `gh` commands.

Repository creation is also user-owned. When a local repository has no remote,
gh-glance invokes plain `gh repo create` only after the user presses `Enter`;
that is `gh`'s interactive form, so `gh` owns the setup questions and repository
creation. Quitting the prompt invokes no creation command.

## Scope

Out of scope: issues requiring physical access to the machine, vulnerabilities
in `gh` itself (report those to [cli/cli](https://github.com/cli/cli)), and
issues in development-only dependencies that don't affect the published
package.
