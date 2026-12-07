# 0021: numpy's wheel is committed and checked against Pyodide's lock file

Date: 2026-12-07. Status: ruled by the architect (issue #140) for plan item W1; built by the
implementer. Not an owner decision: it touches no hard stop of decision 0007. The owner can
reverse it with one line, "W1: download instead".

## Context

Plan phase 2, item W1: numpy's wheel is served to the learner's browser from
`/pyodide/<version>/packages-<hash>/`, checked by the browser, because 16 practice starters
import numpy. The `pyodide` npm package ships no wheel; Pyodide under Node downloads one from
its CDN only when course code imports it (decision 0006). The plan did not say where the build
gets the wheel. Options weighed: (a) download it from Pyodide's CDN at build time and check it;
(b) start Pyodide under Node in the build and let it download; (c) commit it; (d) a CI cache.

## Decision

(c). `scripts/pyodide/wheels/numpy-2.4.6-cp314-cp314-pyemscripten_2026_0_wasm32.whl` (2.96 MB)
is committed. `core-files.json` lists it under `packages` with its SHA-256 and the folder name
`packages-<16 hex>`, the first 16 hexadecimal characters of the SHA-256 of one line
`<file name> <sha256>\n` per wheel, sorted by name. `pnpm pyodide:copy` (before `dev` and
`build`) checks the lock file against `core-files.json`; then each listed wheel's name (a plain
`.whl` name, named in the lock file) and that its listed hash is the lock file's; then the folder
name; then each wheel's bytes (present, matching), and only then publishes; any failure stops
`dev` and `build`. It refuses a folder it would write into or sweep that is a link, not a
real folder.

The integrity of the bytes does not depend on how they travel: the hash comes from
`pyodide-lock.json`, which pnpm verifies inside the npm tarball and whose own hash
`core-files.json` pins. Committing makes every build (local, CI, a deployment) work from a
checkout with no network, adds no third party to any gate, and changes no workflow.

The worker gives Pyodide `packageBaseUrl` and `checkIntegrity: true`; the browser then checks
the wheel itself (Subresource Integrity on `fetch`, from the lock entry). The folder is passed as
an absolute address, made from the worker's own location: Pyodide 314.0.8 joins a wheel's name
to `packageBaseUrl` with `new URL(name, base)`, which throws for a base without an origin (found
by the first journey; the ruling had left that function unread).

## Consequences

- The binary stays in git history for good; each Pyodide upgrade that changes numpy adds about
  as much. This covers numpy only: a second package needs a new ruling (download and verify with
  a cache is the likely answer at that size).
- The validator, `content:verify-wheels` and `content-exec.yml` are unchanged; under Node the
  validator still downloads its own copy.
- What the browser's check catches: a corrupted or truncated file, a half-finished deployment, a
  cache or proxy serving other bytes, a wheel swapped without the lock file. Not someone who
  controls the origin: the lock file comes from the same origin.
- Redistributing Pyodide, CPython's standard library and numpy from this origin needs the
  licence notices checked before the site is published (an issue for the lawyer agent).
- Known limit, found by W1's journey in WebKit: a wrong answer for the wheel that carries its
  immutable caching can be kept by the browser, and numpy then fails on every later Run on that
  device until the entry leaves the cache; nothing wrong is run, and it needs something between
  the server and the browser to serve such an answer. It is probably not specific to WebKit in
  real traffic, since an HTTP cache stores a response before the integrity check (not verified in
  any engine). A retry that bypasses the cache is an issue (#144) for the practice page's item
  and needs the security agent's ruling.
- A wrongly cased spelling of the wheel's address answers 404 with the immutable header, because
  Next matches header rules without regard to case (the core files' rule has done the same since
  R1a); tracked in #146.
- Below about 400 kbit/s numpy cannot be loaded: the wheel downloads inside the Run's 60-second
  limit, and the learner sees the generic "stopped unexpectedly" sentence, not the advice
  (qa's measurement; issue #148, for the architect).
- The secrets scan passes with nothing excluded, but it is not a control on the wheel: as read in
  gitleaks' source it does not read binary files (issue #145), and a wheel's members are
  compressed anyway. What vouches for the wheel is its SHA-256, equal to the public lock file's
  entry; a unit test that `scripts/pyodide/wheels/` holds only the listed files; and, at each
  version change, a listing of the archive's members (the runbook's commands). The security agent
  ran that on numpy 2.4.6: 415 members, 394 under `numpy/`, 21 under `numpy-2.4.6.dist-info/`,
  `unzip -t` clean.
- The runbook's "When Pyodide's version changes" lists the wheel's steps.
