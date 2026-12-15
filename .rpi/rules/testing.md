---
description: TDD protocol and testing philosophy -- red-green-refactor, regression tests, verification hierarchy
paths:
  - "**/*.test.*"
  - "**/*.spec.*"
  - "**/test/**"
  - "**/tests/**"
  - "**/__tests__/**"
  - vitest.config*
  - jest.config*
  - pytest.ini
  - pyproject.toml
---

# Testing

## TDD Protocol

All code changes follow Red-Green-Refactor:

1. **Red** -- Write a failing test FIRST
2. **Green** -- Minimum code to pass
3. **Refactor** -- Clean up with green tests

No exceptions. Bug fixes need a regression test.
Refactors need existing coverage. No "tests later."

Before chaining onto an API, confirm the method/type actually
exists -- docs, types, or a tiny probe (don't assume, e.g., that
`.abortSignal()` exists on a Supabase `.single()` call). Run the
targeted test BEFORE committing the first attempt, not after --
a revert costs more than the probe would have.

## Verification Sequencing

Run checks sequentially, never as parallel Bash calls.
For this repository, run `npm run lint` and `npm test` sequentially.
There is no typecheck step. Add `npm run test:pty` for rendering or terminal
lifecycle changes. Add `npm run test:efficiency` for acquisition, scheduling,
collector, or efficiency changes; `npm test` excludes that suite. Return
failure if any required check fails.

Release preparation follows the short gate in
`docs/release/release-playbook.md`: fast units and focused regressions, reusing
valid unchanged-input evidence. Full implementation checks above are not
repeated automatically during release preparation.

## Mocking Boundary

Mock only what you do not own -- third-party APIs, network calls, the clock,
randomness, hardware. Code you own gets exercised for real: your modules, your
database, your file layout. Prefer a real object, an in-memory implementation
of your own interface, or a disposable fixture.

A mock of code you own encodes your belief about that code. The belief and the
code then drift independently, and the mock keeps passing after the real thing
changes. Where a mock is warranted, pin it to the real contract with at least
one probe against the real provider. A permanent mock with no contract probe is
an assumption, not a test.

## Prove the test can fail

For each promise, including “no change”, exercise the path a caller actually uses. A helper test can miss a route that never calls the helper. Assert a specific result from an independent expectation. Pair it with a nearby case that requires a different result.

Run a plausible wrong edit on a disposable copy. Keep the command, failing assertion and output. Restore and run the same check again. Reuse an equivalent failure and recovery on the same inputs. A setup error or a green test on the wrong edit leaves the behavior unproved. Never weaken a valid test to make the suite pass. When narrowing a snapshot, state which behavior stays covered and why the removed fields vary independently.

## Coverage Is Evidence, Not a Target

Report coverage; don't defend it. An exclusion list that exists to keep a
global number above a threshold has inverted the measurement -- the number then
describes the exclusions, not the code.

When covered code falls below the bar, either write the missing tests or lower
the threshold and say so. A second config with a quieter threshold for the
untested files is the same evasion with more steps.
