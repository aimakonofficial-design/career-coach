# Runbook

Operational procedures. Keep this current: if you do something by hand that is not written
here, add it.

> **Status (Phase 1):** nothing is deployed yet. The repository is on GitHub with CI. There is
> no Vercel project, no staging or production database and no Sentry project. The sections below describe the
> intended procedure; the steps marked **(not yet set up)** need the accounts in
> "First-time setup" before they can be run. Only "Local development", "Backup" and "Restore"
> have been executed, against a local database.

## Local development

```bash
cp .env.example .env            # then set AUTH_SECRET: openssl rand -base64 33
docker compose up -d            # Postgres on localhost:5433
pnpm install
pnpm db:deploy
pnpm dev                        # http://localhost:3000
```

**Without Docker (Postgres.app or any local Postgres):** skip `docker compose up`, create a
database and point `.env` at it. This is the setup on the owner's machine:

```bash
createdb career_coach_dev
# .env: DATABASE_URL="postgresql://<your-user>@localhost:5432/career_coach_dev"
```

Both routes work with the same commands afterwards. `docker-compose.yml` uses host port 5433
so the two can run side by side. The compose file has been validated with
`docker compose config` but not started on this machine (the Docker daemon was not running).

Sign in with any email address: with no `AUTH_RESEND_KEY`, the sign-in link is printed in the
`pnpm dev` console. Google sign-in appears once `AUTH_GOOGLE_ID` and `AUTH_GOOGLE_SECRET` are
set (redirect URI: `<AUTH_URL>/api/auth/callback/google`).

**Testing from a phone on the same network.** Open the site through `http://localhost`
(port forwarding from the phone's browser tools) or an https tunnel, not through the
computer's LAN address over plain http. Browsers send the `Sec-Fetch-*` headers only to
trustworthy origins (https, or localhost), and the route that serves a lesson's tests refuses
a request without them as an unsupported browser (`no_fetch_metadata`, plan for Phase 2,
section 9). Saving code is refused there too, because `APP_ORIGIN` is not that address.

## Course access

A signed-in user can open a course only if they are enrolled in a track that contains it, or
are an admin (decision 0010). Everyone else gets the not-found page. Until Phase 3 creates
enrolments from the path engine, they are made by hand, after the person has signed in once:

```bash
pnpm course-access admin you@example.com --by "Your Name"             # every course, no enrolment needed
pnpm course-access enroll you@example.com frontier --by "Your Name"   # the courses of one track
```

- **`--by <name>` is required** (decision 0013, item 4): it says who is making the grant, and
  is what the record below holds. Without it the command stops with
  `--by <name> is required`, exits with status 1 and changes nothing. The same happens when
  the name is empty, longer than 100 characters, holds a control character or a line break,
  or holds an `@` (so that no address enters the table).

- **Which database.** The one in `DATABASE_URL`: the shell's value if there is one, otherwise
  the one in `.env`. The command prints `Database: <host>/<name>` before it changes
  anything; check that line. For a database other than the local one, give the address for
  that one command only, so that it does not stay in the shell for later commands (the
  browser tests delete test users in whatever database the shell points at, and refuse one
  whose name does not end in `_dev`, `_test` or `_ci`):
  `DATABASE_URL='postgresql://…' pnpm course-access admin you@example.com --by "Your Name"`
- **The address** must be typed as it was at sign-in (magic-link addresses are stored in
  lower case). The command never acts on a near match; it says when one exists.
- pnpm prints the command line, address included, in your own terminal. The script itself
  never prints or stores the address.
- Both commands are safe to repeat. There is no command to undo them yet: delete the row in
  `enrollments`, or set `users.role` back to `learner`. An undo made by hand is not
  recorded anywhere.
- Access changes apply on the next page load. A page already open in a browser tab stays
  readable there until it is reloaded.

### The record of grants (`access_grants`)

Every grant made with `pnpm course-access` writes one row to `access_grants`, in the same
transaction as the grant: if the row cannot be written, the grant is not made, and there is
no row without a grant. A repeat that changes nothing still writes a row, with `changed`
false. The command prints who it recorded. To list the grants, newest first (times are UTC),
put the database's address in the command itself:

```bash
psql 'postgresql://…' -c "SELECT created_at, granted_by, command, action, track_id, subject_user_id, changed FROM access_grants ORDER BY created_at DESC"
```

`psql` does not read `.env`. `psql "$DATABASE_URL"` works only in a shell where that variable
is set; where the address is only in `.env` the variable is empty, and the query does not
reach the database you mean.

| Column            | Meaning                                                                     |
| ----------------- | --------------------------------------------------------------------------- |
| `granted_by`      | Who: the name given with `--by`                                             |
| `command`         | The command as typed, with `<email>` in place of the address                |
| `action`          | What: `admin` or `enroll`; `track_id` is the track of an enrolment          |
| `subject_user_id` | To whom: `users.id`, never an email address                                 |
| `changed`         | False when the user already was an admin, or already enrolled in that track |
| `created_at`      | When                                                                        |

- **Who.** `granted_by` is the name typed with `--by`, which the command requires: 1 to 100
  characters on one line, with no `@`. `command` holds the same name, as it was typed.
- **What this record is, and is not.** It is an honest operator's log. `granted_by` is
  whatever the operator types after `--by`; nothing checks it. The application never
  updates or deletes a row and has no code that could, but the table is not tamper-proof:
  anyone who holds the database address can change or delete rows, or grant access with
  SQL and leave no row at all. Do not treat it as proof against a dishonest operator.
- **What it does not cover.** Only `pnpm course-access`. Enrolments created later by the
  path engine (Phase 3) are not recorded here, nor are changes made straight in the
  database, nor the removal of access.
- **When a user is deleted,** their rows stay and `subject_user_id` becomes empty. What is
  lost is to whom the grant was made: the address was never stored, so it cannot be
  recovered from this table. Who granted, what, when and by which command remain.
- **Rows are kept indefinitely and never deleted** (decision 0013, item 4). No migration or
  job removes a row, `pnpm course-access` only adds them, and nobody removes or edits one
  by hand. A row holds an operator's name and a user id. Two things do touch rows:
  - **One change is decided:** deleting a user empties `subject_user_id` in their rows (see
    above). Nothing else in a row ever changes.
  - **One command removes rows: `pnpm db:restore`.** It drops the whole `public` schema and
    loads a dump, so every grant row written after that dump was taken is gone from the
    restored database. "Restore from backup" below says how to bring those rows back; do
    not skip that step on production.
- **The migration's rollback is not run on staging or production.** The `down.sql` of
  `20261121211142_access_grants` drops the table and every row in it. It exists so that CI
  can prove the migration is reversible on a scratch database, and for a developer's own
  machine; that is the only place it runs. To roll back a release on staging or production,
  roll back the application and leave the table where it is: no page or route reads it.

## Content

- **A fresh clone has no `.content/`.** `pnpm dev` and `pnpm build` create it. If the server's
  log says `No compiled content … Run "pnpm content:build" first` (the page itself shows only
  "Something went wrong"), run that command.
- **`content:build will not write to …: it holds files that no build wrote`.** The folder was
  written by an older build (before the `.content-build` marker) or is not a build output.
  If it is the project's own `.content/`, delete it and run the build again.
- **`another build is using …`.** Appears after a build has waited two minutes for another
  one. A build that was killed needs nothing: the next build clears its lock and its
  `.content.tmp-*` folders by itself. The message means the process that holds the lock is
  still alive: a build that is running or hung (stop it), or, rarely, another program that
  got the same process number. Only when no build is running: `rm -rf .content.lock` (it is
  a folder).
- **A build stopped with errors.** `pnpm content:validate` gives the full report. An error in
  a translated file does not stop the build: the file is left out and English is shown.
- **The CI content job is red at "Verify cached Pyodide packages".** A package file in the
  Actions cache does not match Pyodide's lock file. Delete the cache entry
  `pyodide-wheels-…` (repository settings, Actions, Caches) and re-run; the job downloads a
  fresh copy and checks it.
- **An issue "nightly: the full run failed on main" appears.** "Nightly on main" runs every
  job of CI on `main` once a night, course code included (decision 0025), and any job of the
  nightly full run can open it. It is a hard stop: nothing merges until the owner has answered
  (`scripts/ci/merge-ready.sh` refuses while it is open). Open the linked run to see which job
  failed. Course code no longer runs on every pull request (decisions 0010 and 0025), so a
  change merged the day before may have broken it; fix it in a pull request, which runs the
  same jobs before it merges, and close the issue when a nightly run is green again.

- **An issue "content: dead links found by the weekly link check" appears.** The "Content
  links" workflow (Mondays, and when content changes on `main`) found links that answer 404
  or 410 or whose host no longer exists; the list is in the issue and in the run's artifact.
  They are fixed in the content, by the content team, not in code. "Unverified" links are
  sites that refused an automated request; look at them by hand only if they stay
  unverified for weeks. If the run is red and no issue was opened, the check itself could
  not run: the reason is in `link-errors.txt` in the artifact, or, when an earlier step
  failed and there is no artifact, in the run's log. To run it by hand:
  `pnpm content:build && pnpm content:check-urls` (it requests some 330 external pages; the
  one measured run took 13 seconds on a laptop, and a slow site can add up to a minute).
  Runs on `main` also save the results to the Actions cache (`link-status-<run id>-<attempt>`),
  which pull requests' "Content rules and build" job restores for rule U4, a warning. When
  every pull request says "no recent link status", the entry is missing (evicted after 7 days
  unused, or the weekly run failed before writing the file): run "Content links" on `main`
  by hand. A run on another branch saves nothing. The validator reads the file at
  `.content/link-status.json` relative to the folder it runs in (`--link-status` names
  another). A file over 1 MiB is refused: today's 327 links make about 117 kB, so that is about
  2,900 links. If the copy step in CI says "not copied" while a weekly run did save an entry,
  look at the size of `link-status.json` in that run's artifact; past the cap, raise
  `maxLinkStatusBytes` in `src/content/link-status.ts` in a pull request.

## Environments

| Stage      | `APP_ENV`     | Receives                             | Database                         |
| ---------- | ------------- | ------------------------------------ | -------------------------------- |
| Local      | `development` | your working tree                    | docker compose or local Postgres |
| CI         | `test`        | every PR                             | throwaway Postgres service       |
| Staging    | `staging`     | every merge to `main`, automatically | separate staging database        |
| Production | `production`  | a promoted staging build             | production database              |

Staging mirrors production: same build, same migrations, real email, its own secrets
(`.env.staging.example` lists the variables). `APP_ENV` unset is treated as production.

### Environment: what stops the server at start

`src/server/env.ts` checks the environment when the server starts (`register()` in
`src/instrumentation.ts` calls it), not at the first request. With a bad value `pnpm start`
prints one line, `Invalid environment: <VARIABLE>: <what is wrong>`, and exits with code 1;
fix the variable and start again. `pnpm dev` prints the same line and stops as well, but its
exit code is 0: Next's dev command ends with 0 whenever its server process ends, so read the
line, not the code.

`pnpm build` parses the same environment while it collects page data (it imports the
database module), so a build needs `DATABASE_URL` (any non-empty value; nothing connects)
and, when `APP_ENV` is staging, production or unset, a valid `APP_ORIGIN` and `AUTH_URL`.
None is fixed into the build: all are read again when the server starts.

| Variable                  | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `APP_ORIGIN`              | The site's own origin, exactly: scheme, host, port; no slash, path or anything else. Required on staging and production, and https there. A request to a server action whose `Origin` header is not this value, character for character, is refused, so a wrong value refuses every action                                                                                                                                                                                                                                      |
| `AUTH_URL`                | Required on staging and production (without it sign-in links are built from the request's `Host` header). An http(s) URL with the same origin as `APP_ORIGIN`; it may carry a path                                                                                                                                                                                                                                                                                                                                              |
| `FEATURE_FLAGS`           | Comma-separated. The flags are `landing-exercise` and `course-locks`; a flag is on when listed. Any other name stops the server, so a typo cannot silently switch a flag off. The message lists the flags and does not repeat what was typed                                                                                                                                                                                                                                                                                    |
| `TEST_NOW`, `CONTENT_DIR` | Test only (a fixed clock; another compiled-content folder, for Playwright's fixture server). Honoured when `APP_ENV` is `development` or `test`. **Never set on staging or production:** there, or with `APP_ENV` unset, the server prints `Invalid environment: CONTENT_DIR: is allowed only when APP_ENV is development or test` (or `TEST_NOW: …`), never the value, and exits with code 1. `CONTENT_DIR` is a folder name, `.content-` and lower-case letters, digits and single hyphens (`.content-fixture`), never a path |
| `PORT`                    | When set, a whole number from 1 to 65535                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `SIGN_IN_LIMIT_KEY`       | The secret key of the sign-in limit's hashes. Required on staging and production; at least 32 characters wherever it is set; the message never repeats it                                                                                                                                                                                                                                                                                                                                                                       |
| `CLIENT_IP_HEADER`        | The one header the host overwrites with the client's address, for the sign-in limit. Required on staging and production, where it must be in `TRUSTED_CLIENT_IP_HEADERS` (`env.ts`): on Vercel exactly `x-forwarded-for` (decision 0018); any other name stops the server. On development and test any header name except `X-Forwarded-For` and `Forwarded`                                                                                                                                                                     |
| `SIGN_IN_LIMITS`          | The sign-in limit's counts by name (below). On staging and production a count above its default stops the server                                                                                                                                                                                                                                                                                                                                                                                                                |

On development and test `AUTH_URL` is optional, and an unset `APP_ORIGIN` follows
`AUTH_URL`'s origin, or else `http://localhost:<PORT or 3000>`. If you open the site under
another address than that (another port, `127.0.0.1` instead of `localhost`), set
`APP_ORIGIN` to the address you use.

Promoting a build from staging to production: each stage has its own `APP_ORIGIN` and
`AUTH_URL`; they are read when the server starts, never fixed at build time.

### The sign-in limit (plan item SI1)

Where the sign-in email is sent (`sendVerificationRequest` in `src/server/auth.ts`), so a
request straight to Auth.js's endpoint is limited too, `src/server/sign-in-limit.ts` counts
each email asked for in fixed windows (the server's clock):

| Count (`SIGN_IN_LIMITS` name) | Default | Window      | Over it                                                                                               |
| ----------------------------- | ------- | ----------- | ----------------------------------------------------------------------------------------------------- |
| `ip-hour`                     | 10      | the hour    | Refused: the sign-in page says "Too many sign-in requests from your network. Try again after <time>." |
| `address-15m`, `address-day`  | 3, 10   | 15 min, day | Not sent, and nothing is said: the visitor sees the check-email page as usual                         |
| `global-hour`                 | 200     | the hour    | Refused: "Too many sign-in requests. Try again after <time>."; a Sentry warning once an hour          |

`SIGN_IN_LIMITS` is `name=count` pairs separated by commas (`ip-hour=5,global-hour=100`);
unnamed counts keep their defaults. The time is shown in the device's time zone. The client
is counted first, then the site, then the address: a refusal is the same answer for every
address and counts nothing further, and a silently dropped email has used the site's
allowance. Fixed windows let up to twice a count through across a window's boundary (6 to
one address across a quarter hour, 20 across UTC midnight, 400 for the site).

- **Stored:** the table `sign_in_attempts` holds HMAC-SHA-256 hashes under
  `SIGN_IN_LIMIT_KEY` (never an address or an IP; a CHECK allows only 64 hex characters),
  with a count per window. Rows whose window started more than a day earlier are deleted by
  the next sign-in request, not by a timer: with no traffic they stay until then. The e2e
  clean-up also deletes rows made more than a day ago. `SIGN_IN_LIMIT_KEY` may not be the
  unit tests' placeholder on staging or production.
- **The client's address** is the value of the header `CLIENT_IP_HEADER` names, which must be
  one the host overwrites (`x-forwarded-for` on Vercel; decision 0018), and only if the value
  is exactly one IPv4 or IPv6 address; an IPv6 address counts by its /64. Anything else (no
  header, an empty value, a list, a port, brackets, not an address) counts in one shared count
  of 10 an hour, and on staging and production Sentry hears of the first such request in each
  hour ("a request without one client address"). That the host really overwrites the header
  is checked on the deployed host: Deploy, step 6.
- **Rotating `SIGN_IN_LIMIT_KEY`:** set a new value and restart; the day's counts start again.
- **Locally** an unset key is replaced by a random one at each start, and `pnpm dev` keeps the
  default counts: an eleventh sign-in email in an hour from your machine is refused. To work
  past that, raise the counts in your `.env` (allowed on development and test only), for
  instance `SIGN_IN_LIMITS="ip-hour=1000,address-15m=100"`.
- **Playwright:** the main server runs with counts of 100000 (the code runs, nothing bites);
  the fixture server with the default counts per address and per client, a high site count,
  and `CLIENT_IP_HEADER=x-e2e-client`, which `e2e/fixture-test.ts` sets to an address of its
  own for each test, repeat and run (in 2001:db8::/32, one /64 each). `e2e/sign-in-limit.fixture.spec.ts` is the check. The
  fixture server's clock is in 2099, so the main server, on the real clock, never sweeps the
  fixture's counts from the table they share.

### The fixture server (Playwright only; plan item FX1)

`pnpm test:e2e` starts two servers from one production build, locally too (a dev server
cannot share `.next` with a second one): the main server on `PORT` (3000) with the real
content, and the fixture server on the next port with `CONTENT_DIR=.content-fixture`,
`TEST_NOW` fixed and the flags `course-locks,landing-exercise`. The first web server runs
`pnpm content:build-fixture` (which compiles `tests/fixtures/content/e2e` with the real
schemas into the git-ignored `.content-fixture/`), then `pnpm build`, then starts; the second
only starts. Journeys for it are `e2e/*.fixture.spec.ts`, run by the projects
`fixture-desktop` and `fixture-mobile`. Both servers use the same test database.

- **Never set `CONTENT_DIR` or `TEST_NOW` on staging or production**; the server refuses to
  start with either (above). `.content-fixture/` is excluded from the build's file trace
  (`next.config.ts`), and `e2e/fixture-server.spec.ts` fails if a trace lists it.
- **A `CONTENT_DIR` folder that was never compiled** stops a development or test start with
  `Invalid environment: CONTENT_DIR: the folder <name> has no manifest.json; compile it
first …` and exit code 1. Run `pnpm content:build-fixture` (it compiles `.content-fixture`).
- **A dev server already on port 3000** is reused by a local run, and the fixture server then
  fails to start (`next start` finds no production build). Stop the dev server first.
- **The fixture server is never reused**, locally either: anything already listening on the
  next port (3001), a foreign process or a fixture server left from an older build, fails the
  run at once with Playwright's "is already used". Stop that process (by its pid) and run again.
- **The two servers share one database and, in the browser, one set of cookies** (cookies
  are kept per host, not per port), so one sign-in works on both. Staging and production
  must never share either: each keeps its own database and its own host.
- **The fixture server's clock is fixed** (`TEST_NOW`), so its rate-limit windows never
  close: a journey that counts attempts uses a new test user each time, never a shared one.
- **In CI** the fixture journeys run in the two Chromium jobs, and after each run
  `scripts/ci/no-skipped-fixture-tests.ts` fails the job if a journey of
  `e2e/fixture-server.spec.ts` (projects `desktop`, `mobile`) or of a `*.fixture.spec.ts`
  (`fixture-desktop`, `fixture-mobile`) was skipped, retried, marked to fail (`test.fail()`),
  interrupted, did not run, or is not exactly as listed in `scripts/ci/fixture-journeys.json`. A fixture journey added, renamed or
  deleted needs that list changed in the same pull request.
- **What this means for a deployment** (security review of FX1):
  - A deployable build is made only with the staging or production environment, from a
    clean checkout. Never deploy a `.next` made by `pnpm test:e2e` or with `APP_ENV=test`.
  - A `.content-fixture/` folder on a host does nothing unless `CONTENT_DIR` names it on a
    test or development stage, which staging and production refuse; it still should not be
    there.
  - Set `APP_ENV` in the host's environment, never in a `.env` file: a `.env` file that sets
    `APP_ENV=test` with `CONTENT_DIR` is honoured when the host sets no `APP_ENV`.
- To check the fixture content by hand:
  `pnpm content:validate --root tests/fixtures/content/e2e --schemas content/schemas`.

### Sentry: what is sent and what is not

Only errors are sent. Every `Sentry.init` call (`src/instrumentation.ts` for the server and
the edge runtime, `src/instrumentation-client.ts` for the browser) spreads `sentryPrivacy`
(`src/lib/sentry-data.ts`) into its options:

- **No performance traces.** There is no `tracesSampleRate`, so no span or transaction is
  sent, from the server or the browser. A trace span carries the request's path with its
  query string (a sign-in link's token and address) in attributes the SDK's
  `dataCollection` setting does not cover. What this costs: no request timings and no web
  vitals in Sentry. Turning traces back on needs a scrubber for spans first.
- **`dataCollection`**: no request or response bodies, cookies, headers, query strings,
  user information, database query parameters or local variables. A server action's
  request body is its input, which can be a learner's code.
- **`beforeSend`**: the last step before an error event is sent. Of the request it keeps
  the method and the address without its query; it drops the user; and it cuts everything
  from the first `?` or `#` off every URL or path in any string of the event (message,
  breadcrumbs, tags, extra).
- **No trace headers** on requests the app makes to other services
  (`tracePropagationTargets: []`).

What is still sent with an error: its type, message and stack with source lines, the page
or route address without its query, the route name, breadcrumbs (navigation, clicks by
element selector, fetch addresses without queries, console lines, including the server's
log lines), release and environment, and the browser's or runtime's name and version.
Sessions (counts, no addresses) are sent too. An error message is sent as it is: a message
that itself quotes a token or an address outside a URL is not cleaned.

**In the browser the SDK loads late.** `src/instrumentation-client.ts` loads it as a chunk
of its own (with or without a DSN, so Lighthouse measures what a deployed page does) at the
earliest of: a task after the page's load event, the first error or report, and 4 seconds
after `instrumentation-client` runs; once. Then it calls `init`. A failed load is tried once
more, after 10 seconds or when the browser is back online. Uncaught errors and unhandled
rejections from before `init` are kept and sent after it, marked unhandled, through the same
options. Browser code reports through `reportError` and `reportMessage` in
`src/lib/sentry-client.ts`, never through the SDK itself (`tests/import-rules.test.ts`): a
call made before the SDK has started would be dropped. What is still lost:

- breadcrumbs (clicks, console lines, fetches) from before `init`;
- reports beyond the first 30 kept before `init` (all that is kept is sent at once, and the
  browser transport holds 40 requests in flight and drops the rest);
- a visit that ends before `init`: the tab closed, or a full navigation away (such as to
  Google sign-in), before the SDK has arrived;
- everything, when the chunk cannot be loaded twice;
- as before this change: errors thrown before `instrumentation-client` runs (an inline
  script's timer, a `DOMContentLoaded` handler that runs first).

Navigations before `init` get no new trace id or route name. For whoever turns tracing back
on (decision 0013): `browserTracingIntegration` is installed by default (`@sentry/nextjs`
adds it unless `__SENTRY_TRACING__` is defined false), and its page-load instrumentation now
starts only when the SDK does.

Two tests hold this. `tests/sentry-privacy.test.ts` reads the options each file really
passes to `init` and fails if one is loosened or if another file starts calling `init`.
`tests/sentry-output.test.ts` runs the real SDK with a transport that keeps every
envelope, makes requests whose address, cookies, headers and body carry markers, and
fails if a marker, a span or a trace header appears in anything sent. The browser SDK
itself does not run under Vitest; it was observed once by hand (a production build with a
local listener as DSN, a real browser): no marker in anything received.
`tests/sentry-client.test.ts` holds the late loading: when it starts, that it starts once,
and that what is reported or thrown before reaches the SDK after `init`, once.
`tests/sentry-client-output.test.ts` sends what was kept through the real browser SDK, its
fetch transport and `sentryPrivacy`: no query, fragment or property marker is sent, and all
30 kept reports arrive.

What the guard adds (`src/server/guard.ts`): an action's input is never attached to a
report; an error from the database is reported by name, code and stack frames, without its
message, because that message can repeat the values of the query; a handler's own refusal
(`refuse("not_found")`) is not an error and is not reported at all. An ordinary error is
reported with its message as it is, so a handler must never put input into one. Database
errors raised outside the guard (in a page, in Auth.js) are not scrubbed yet.

Not yet checked against Sentry itself: after the first deploy with a DSN, cause one error
in a server action on staging and look at the event in Sentry for a request body, cookies,
headers, a query string or the learner's address.

## The Python runner's files (phase 2, item R1a)

Learners' code runs in Pyodide in a Web Worker in their own browser. What the server sends
for that:

- **`/pyodide/<version>/`**: Pyodide's five core files. `pnpm pyodide:copy` (it runs before
  `dev` and `build`) copies them from `node_modules/pyodide` to `public/pyodide/<version>/`,
  which is git-ignored. It copies a file only if its SHA-256 is the one listed in
  `scripts/pyodide/core-files.json`, and removes the folder of any other version. They are
  served with `Cache-Control: public, max-age=31536000, immutable`; everything but the
  standard library (a zip, compressed in itself) is sent compressed.
- **`/runner/<version>/worker.mjs`**: the worker's script, from a route handler, with the
  content security policy that confines the worker. The policy names `APP_ORIGIN` and is
  built on every request, so a build promoted from staging to production carries
  production's origin. Without a valid `APP_ORIGIN` the route answers 500. `APP_ORIGIN` is
  a scheme, a host of lower-case letters, digits, dots and hyphens (or an IPv6 address in
  brackets) and an optional port: the server does not start with anything else. The script
  is answered at that exact address only (and with a final slash); any other spelling of
  it, such as a percent-encoded dot, is not found.
- **`/runner/<version>/probe.mjs`**: the probe script (plan phase 2, 4.6), under the same
  rules and with the worker's policy, but on development and test stages only: on staging
  and production it is a 404, decided on each request. A worker imports it only when its
  first message is `probe`; it tries a fixed list of requests that the policy must refuse.
- **Every response** carries `X-Content-Type-Options: nosniff`, a `Referrer-Policy` of
  `strict-origin-when-cross-origin` and `X-Frame-Options: DENY`. Every response but the
  runner's two scripts also forbids framing, with a `Content-Security-Policy` of
  `frame-ancestors 'none'`. A header set in `next.config.ts` replaces the same header set by
  a route handler: a site-wide policy added there must keep leaving the two scripts' exact
  addresses out, as the rule there does now. Everything else under `/runner/` is a page
  like any other.

**When Pyodide's version changes** the copy and a unit test fail until the list is reviewed:
compare the new files with the published package (`npm pack pyodide@<version>`, then
`shasum -a 256` on the five files), update `core-files.json`, and set `PYODIDE_VERSION` in
`src/runner/protocol.ts` to the same version.

numpy's wheel (plan item W1, decision 0021) is committed under `scripts/pyodide/wheels/` and
listed in `core-files.json` under `packages`; the copy refuses a wheel that is missing, that the
new `pyodide-lock.json` does not name, or whose bytes do not match the lock file's SHA-256, and
then `dev` and `build` stop. At a version change: run `pnpm content:validate` once, so that
Pyodide under Node fetches the new wheel into `node_modules/pyodide/`; copy that one file into
`scripts/pyodide/wheels/` and delete the old one; check it with `shasum -a 256` against its
entry in the new lock file; put the new name and hash in `packages.files`. The copy's error
message then gives the new folder name for `packages.dir`; set `PYODIDE_PACKAGES_BASE` in
`src/runner/protocol.ts` to the same folder. The control on the wheel is that SHA-256 match,
not the secrets scan: the scan probably does not read a zip-format wheel (issue #145), and its
members are compressed anyway. Also list the archive's members, with no new tool and without
extracting it: `unzip -t <wheel>` must report no errors; `unzip -l <wheel>` lists them; and
`unzip -Z1 <wheel> | grep -Ev '^(numpy/|numpy-<version>\.dist-info/)'` and
`unzip -Z1 <wheel> | grep -E '^/|(^|/)\.\.(/|$)'` must both print nothing (every member under
`numpy/` or `numpy-<version>.dist-info/`, no absolute path, no `..`). numpy 2.4.6 had 415 members:
394 under `numpy/` and 21 under `numpy-2.4.6.dist-info/`. A second package is not added this way
without a new ruling (decision 0021).

**In front of the server** (a CDN or proxy, when there is one): it must not add a redirect
under `/pyodide/` or `/runner/`, and must pass the runner scripts' policy header through
unchanged. The application itself has no redirect there, except one that Next's server
cannot be told to drop: an address with a doubled slash is answered 308 to the same address
with single slashes (it stays in the same folder; `e2e/runner.spec.ts` pins that).

The worker tests itself before it runs anything, in three steps: a Pyodide file must answer
(the control), a request outside `/pyodide/` must be refused, and the control must answer
again. If the request is answered, or the browser does not report the refusal as the
policy's (a `securitypolicyviolation` event, within two seconds), the worker reports
"unsafe" and runs no code. If a control fails, nothing is known about the policy: the
worker reports that Python could not be loaded, and runs no code either.

**In which browsers this is tested.** The runner's spec files, `e2e/runner*.spec.ts`
(`runner.spec.ts`, `runner-probe.spec.ts`, `runner-probe-control.spec.ts`,
`runner-lesson.spec.ts`, `runner-wheels.spec.ts`), run in four
Playwright projects that run those files only: Chromium on a desktop and on a Pixel 7
(`runner-desktop`, `runner-mobile`), Firefox (`runner-firefox`) and WebKit
(`runner-webkit`); the two lesson spec files (`LESSON_SPECS` in `playwright.config.ts`:
`lesson-run.spec.ts`, `lesson-drafts.spec.ts`) run in `desktop-lesson` and `mobile-lesson`,
which equal `desktop` and `mobile` in everything but their files; `desktop` and `mobile` run
every other journey except the fixture server's. In CI there are eight jobs that run side by
side (plan phase 2, 11.8: a job that passes 20 minutes on a real run is split, never
trimmed, with the owner's approval; items CI3 and CI6; decisions 0022, 0024 and 0029):
"Playwright desktop (with the fixture server)" (`desktop`, `fixture-desktop`), "Playwright
mobile (with the fixture server)" (`mobile`, `fixture-mobile`), "Playwright desktop (lesson
journeys)" (`desktop-lesson`), "Playwright mobile (lesson journeys)" (`mobile-lesson`),
"Playwright runner (Chromium, desktop) and Lighthouse"
(`runner-desktop`), "Playwright runner (Chromium, mobile)" (`runner-mobile`), "Playwright
runner (Firefox)" (`runner-firefox`) and "Playwright runner (WebKit)" (`runner-webkit`).
Each makes its own build and installs only its own engine.
After each runner job's run
`scripts/ci/no-skipped-runner-tests.ts` fails the job if any runner test was skipped, did
not run, or did not pass at its one attempt while expected to (a retry, `test.fail()` or an
interrupted attempt fails it) in that job's projects, or if the journeys that ran in a project are not exactly
those listed in `scripts/ci/runner-journeys.json` ("file › describe › title"), and prints
how many ran in each. A runner journey added, renamed, moved or deleted needs that list
changed in the same pull request. It reads the JSON report, which is written only with `CI=1`,
and refuses one written before `E2E_STARTED_AT` (seconds since 1970, set by the job just
before the run), so a stale report cannot pass. After each lesson job's run
`scripts/ci/no-skipped-lesson-tests.ts` does the same for that job's lesson project: every
test of every `LESSON_SPECS` file in the report, each file with at least one, none skipped,
each passed at its one attempt; it has no pinned list of journeys. CI runs with one worker
and no retries.
Locally, `pnpm exec playwright
install firefox webkit` once, then `pnpm test:e2e --project=runner-firefox`. These are
Playwright's builds of the engines, not the browsers people install: real Firefox, Safari
(including 16.4) and phones are checked by hand.

The page's side is `src/runner/client.ts`. Every Run gets a worker that has run nothing
before, with one spare started in the background; a worker is stopped after its Run. A
spare that cannot load is not started again until a Run has used a worker up, so a dead
network does not start workers without end. The
page stops a worker that has not loaded in 60 seconds, or whose program runs longer than 10
seconds, or that sends more than 2,000 messages or 1,000,000 characters in one run. A
browser that cannot start a module worker with WebAssembly is "unsupported": that is final,
and code runs nowhere else. "Unsafe" is final until the page is loaded again; when it
happens the page reports one of two fixed reasons to Sentry (`not-refused`: the request was
answered; `not-reported`: it failed but the browser did not report the policy as the
cause) and never any code or output. If a supported browser shows `not-reported`, take it
to the security agent: the rule is not to be relaxed in a fix.

`/<locale>/dev/runner` (development and test only) is where this is tried by hand and by
`e2e/runner.spec.ts`: a box of code, Run, the self-test's steps, the progress line while
Python downloads, and Retry when it could not be loaded. The progress line shows a
percentage of the bytes Pyodide reads (`PYODIDE_LOAD_BYTES`, about 12 MB unpacked) and
names the download's size in words (about 6 MB): the two are different numbers. `/<locale>/dev/runner`
shows this on development and test; on staging and production the page is a 404.

**The probe** ("Run the probe" on `/<locale>/dev/runner`) starts a worker of its own, sends
it `probe` and nothing else, and lists what each of the probe script's fifteen fixed
attempts did: "reached", "refused by the policy" (the browser reported a violation for
exactly that address), "did not get through" (no such report came), or "not available in
this browser". Only the first, the control (a Pyodide file), may be reached. One attempt
imports `/dev-probe/module.mjs`, a real module served on development and test only, which
loads when no policy stops it. `e2e/runner-probe.spec.ts` runs the probe in the four
projects and judges it by what arrived (routes for this site, listeners on 127.0.0.1 for
other origins) and by each engine's pinned verdicts; `e2e/runner-probe-control.spec.ts` runs
it with the policy taken off and requires every entry that can be reached to arrive. **If any attempt is reached in any engine, stop**: do not change the
test; it goes to the security agent, and plan item R1c (the worker in a sandboxed iframe)
is built after the plan is revised. The probe journeys open ports 65531 to 65535 on
127.0.0.1 (UDP 65532); locally a second run of them waits until those are free.

## Learner progress (`lesson_progress`, `practice_code`)

Since plan item D1 of Phase 2 the database holds each learner's progress on lessons (one row
per learner, course and lesson number) and the code they saved for practice tasks. What an
operator needs to know:

- **Everything in these tables is self-reported** by the learner's browser: status, attempts,
  run results, times. It must never be the basis of a certificate, a payment or a plan gate,
  or be shown to anyone as verified (plan for Phase 2, section 4.5).
- **`content_hash` is a fingerprint of the exercise** the row was made against (decision
  0012). It is a hash of the exercise's tests, solution and starter, so it stays on the
  server: leave the column out of every export, report, log line and support reply, and do
  not paste it into an issue. The application writes it only from the compiled content and
  never returns it; pages get "needs re-check" as a yes or no.
- **A content deploy can put the "needs re-check" note on completed lessons.** That is
  expected whenever an exercise's tests, solution or starter changed. Nothing in the
  database changes at the deploy: the note is worked out when a row is read, and it goes when
  the learner passes the lesson again. A lesson inserted before others moves their marks,
  because progress is kept by lesson number (plan section 5.1).
- **Never edit `content_hash`, `status` or `completed_at` by hand** to clear the note or to
  mark a lesson done. `status` is `completed` exactly when `completed_at` is set; the
  database refuses anything else.
- **Deleting a user** deletes their rows in both tables.
- **Rolling the migration back** (`20261122124116_progress_tables/down.sql`) drops both
  tables: every learner's progress and saved code. Take a backup first.

## Quizzes, review and projects (`quiz_attempts`, `review_items`, `projects`)

Since plan item D2 of Phase 2 the database holds every quiz attempt, each learner's
spaced-review queue and their project checklists.

- **Self-reported, like lesson progress.** A passed quiz marks a course done, but it is
  not proof of knowledge and never the basis of a certificate, a payment or a plan gate.
- **Attempts are only ever added.** A pass stays a pass whatever changes in the content
  (decision 0012). Never delete or edit an attempt to "reset" a learner: deleting one
  changes their course done, and the attempt limits count these rows (five an hour per
  course, twenty an hour in all, assumption N4). A learner who is rate-limited waits.
- **`answers` holds what learners typed** (since plan item QZ1, `submitQuiz` stores every
  graded attempt): treat backups and exports of `quiz_attempts` as personal data. A
  submit that fails with "Something went wrong" after about five seconds is the learner's
  row held by another transaction (a lock timeout, reported to Sentry as a scrubbed Prisma
  error with no answers); nothing was stored and the learner can submit again. A pass whose
  review queueing failed is stored and stays a pass; the next pass queues the questions.
- **Attempt times are the server's.** Only attempts up to five minutes after "now" count
  towards the limits, so a row with a later `taken_at` (which the application never
  writes) cannot lock a learner out.
- **`item_hash` is a fingerprint of a quiz question** (its options or code, answers and
  correct index), so it stays on the server: leave it out of every export, report, log
  line and support reply. The application writes it only from the compiled content and
  never returns it. A content deploy that changes a question does not touch the database:
  the review page removes that question from a learner's queue when they meet it.
- **Never edit a review row's schedule by hand** to make questions due; `question_ref`
  (`<courseId>#<0 to 9>`) and the schedule's ranges are enforced by the database.
- **A project checklist is keyed by the deliverable's stable id** (`d01`, ...; plan item
  DK1), so a changed title, kind or order keeps learners' ticks. A removed deliverable's id is
  retired in its `course.json`; its ticks are no longer shown and go at the learner's next
  save. Retiring a whole course (`content/retired-courses.json`) leaves its learners' rows in
  place by design: never delete them by hand. Links are stored as learners pasted them (parsed, https only): never fetch or open them
  from an operator's account.
- **The course lock reads the passes** (flag `course-locks`, below): deleting a learner's
  attempts can lock courses they had open.
- **Deleting a user** deletes their rows in all three tables.
- **Rolling the migration back** (`20261123170112_quiz_review_tables/down.sql`) drops all
  three tables: every attempt (so every "done by quiz"), every review queue and every
  checklist. Take a backup first.

## The course lock (flag `course-locks`)

Since plan item T1 of Phase 2. With the flag on, the lessons of a course (its lesson pages,
the tests and code routes, and the lesson actions; later its project and practice) are closed
until the course before it in the learner's track has a passed quiz, or the course itself
has one. The first course of a track, every course for an admin, and every quiz are always
open. A locked course's lesson page redirects to its course page; the routes and actions
answer exactly as for a course the learner may not open (404, "This lesson is not
available"). With the flag off nothing is locked and the passes are not read.

- **Guidance, not a security boundary.** A pass is self-reported (plan section 4.5): a
  learner who wants a course open can pass its quiz. Never treat an open course as proof.
- **Turn it on: staging first.** Add `course-locks` to `FEATURE_FLAGS` on staging
  (`FEATURE_FLAGS="course-locks"`, comma-separated with any other flag) and restart. Check
  with a test learner enrolled in a track: lesson 1 of the track's second course redirects to
  the course page; after that learner passes the first course's quiz it opens. Only then set
  it on production, and not before the course page shows the locked state with "Test out
  available" (plan item K1) and the quiz page exists (plan item QZ2): until K1 a learner who
  follows a lesson link of a locked course is sent back to the course page with no word of
  why, and until QZ2 a locked learner has no way in the browser to pass a quiz and open it.
- **Retiring a course in the middle of a track** leaves the course after it locked by the one
  before the retired course: a course a learner already had open can lock again until they
  pass that earlier quiz.
- **Turn it off** by removing the name and restarting: every course of an enrolled track
  opens again; nothing in the database changes.
- **The end-to-end suite runs with the flag on** (`playwright.config.ts`), on both servers;
  the fixture server's two courses with lessons show a locked course with lessons.

## Database tests

`pnpm test:db` runs the tests that need a real Postgres (files named `*.db.test.ts`): what
a mocked client cannot prove, such as one atomic statement under parallel writes, CHECK
constraints and cascades. They create and delete rows, so they run only against a migrated
database whose name ends in `_test` or `_ci`; with any other `DATABASE_URL` (the
development database included) the run fails at once with that rule and no test is
skipped. `pnpm test` does not include them. CI runs them in the "Migrations on a fresh
database" job, after the migration check.

```bash
createdb career_coach_scratch_test
export DATABASE_URL="postgresql://<your-user>@localhost:5432/career_coach_scratch_test"
pnpm db:deploy     # or scripts/check-migrations.sh, which also proves down.sql
pnpm test:db
dropdb career_coach_scratch_test
```

Test code outside `pnpm test:db` (the Playwright journeys' set-up and clean-up, and the
learner and session that Lighthouse signs in with, `scripts/ci/lighthouse-session.ts`)
opens the database only through `e2e/database.ts`: it checks the name in the address,
connects, and asks the database its own name (`current_database()`) before anything runs.
The journeys accept `_dev`, `_test` or `_ci`; the Lighthouse session only `_test` or `_ci`.

## Lighthouse on the lesson and path pages (plan items LH0 and T2c)

After the public pages' run (`lighthouserc.json`), the job `e2e-runner-desktop` (the
runner's Chromium desktop journeys; plan item CI3) runs
`pnpm exec tsx scripts/ci/lighthouse-lesson.ts`: Lighthouse on Course 1's lesson 2 and, since
T2c, the path page, signed in, in English and Russian (`lighthouserc.lesson.json`), held to 90
for performance and accessibility. The learner it makes has no activity, so the path shows
"Start: Lesson 1" in its box, Phases 0 and 1 open. Both Lighthouse steps run there, after
that job's Playwright run and its check, on the build that run made.

- **What it does.** It refuses to start when something already answers on port 3000 (it
  would be audited instead of the build), removes earlier reports from `.lighthouseci/`, and
  makes a learner (`e2e-lighthouse…@example.test`, enrolled in `frontier`) with a session in
  the database, only one named `_test` or `_ci`. The session is written to expire in an
  hour, but Auth.js extends a database session to its maxAge (30 days) on first use, so
  treat a left-over session as live. Lighthouse CI then starts the server (without the token in its
  environment) and the browser; the browser gets the session cookie from
  `scripts/ci/lighthouse-lesson-cookie.cjs`, which takes the token from Lighthouse CI's
  environment and removes it from there. Chrome, started just before, still has it.
- **The warm-up (issue #175).** Run 1 of the first address used to measure a server process
  that had served nothing yet. So the same script, before each address is measured, has the
  server answer it once from Node, not from the browser: one request of the address with the
  session cookie (only to the address's own origin) and redirects not followed, which must
  answer 200 or the step fails; for a lesson, one request of its tests route, any answer.
  Each request, its body included, has 30 s; a server that never answers fails the step with
  "Warm-up: <path> timed out after 30 s".
  Nothing else changes: the addresses, the two runs, best of two, the 90.
- **When it fails.** Lighthouse CI fails (its own assertions, or a page it could not load);
  for an address, the best run scores under 90 in performance or accessibility, or a run has
  no such category (the public step's rule, Lighthouse CI's default "optimistic" one; the
  step checks it itself from the reports, so it does not rest on Lighthouse CI's exit code);
  an audited page's final address or `<title>` is not the lesson's (for the path, `path.heading` in the messages) (a session the server does
  not know ends on sign-in, whose scores alone would pass); a report is missing, extra or
  older than the run; the token appears in the output or under `.lighthouseci/`; the step is
  stopped by a signal; the clean-up fails. Any of these exits non-zero. The step's own
  messages pass through the same guard as Lighthouse CI's output before they are printed:
  a token in them is replaced, and fails the step.
- **What it prints.** After Lighthouse CI ends, pass or fail, one line per run of each address
  (performance, accessibility, and in ms Total Blocking Time, server response time and Largest
  Contentful Paint) and the best per address, so a near
  miss shows on a passing run too. A score that is not a number prints as `none`, a missing
  category as `missing`. Each failure line names its reason: a run without the category, no
  run with a score, or the best run under 90. The lines hold only the configured addresses
  and numbers, and are printed through the same guard.
- **Clean-up.** The session and the learner are removed whatever the run did, and after
  SIGINT, SIGTERM or SIGHUP (the step sends SIGINT to Lighthouse CI's whole process
  group, on which puppeteer and Lighthouse close the Chrome each started in a group of its
  own, and SIGKILLs the group ten seconds later). A failed clean-up is reported after the run's own problems.
  After a SIGKILL of the step itself nothing is removed: the session row stays (live, see
  above) and Lighthouse CI's processes may keep running; any Playwright run's clean-up removes
  the learner, and with it the session, a day later.
- **The browser.** Lighthouse CI picks the same Chrome as for the public pages (on GitHub's
  runner, the Google Chrome installed there) and launches it with puppeteer, with no
  sandbox flag of ours. Puppeteer is not declared by `@lhci/cli`: it is the
  `puppeteer-core` that Lighthouse depends on, found through pnpm's hoisting. If it is
  missing or breaks, Lighthouse CI stops with an error and the step fails; it never passes
  without the cookie.
- **Locally**, with a migrated database whose name ends in `_test`, after `pnpm build`, with
  port 3000 free and Google Chrome installed:

  ```bash
  export DATABASE_URL="postgresql://postgres:postgres@localhost:5433/career_coach_x_test"
  export APP_ENV=test AUTH_SECRET="<any local secret>" AUTH_URL=http://localhost:3000
  pnpm exec tsx scripts/ci/lighthouse-lesson.ts
  ```

## Merging a pull request (plan item CI4; decision 0025)

CI does not run on a push to `main`. A pull request merges only when the latest `main` is
merged into it and CI is green on that exact commit. One merge at a time, by the one who
merges:

1. Run `main`'s copy of the script, never the pull request's:
   `git fetch origin main && git show origin/main:scripts/ci/merge-ready.sh | bash -s -- <pr>`
   (or the same file from a checkout of `origin/main`). A pull request can change its own copy
   of the script; `main`'s copy is the one that was reviewed and merged. It refuses unless:
   - the pull request is based on `main`, and `main`'s tip, fetched by name at that moment, is
     in the pull request's head, which is the head on origin;
   - the newest CI run of that head and branch (pull request event) has finished, holds every
     job that `main`'s `ci.yml` names, and each job is a success. A skipped job is accepted
     only where `main`'s own copy of the filter allows it: the eight Playwright jobs and the
     migrations job when every changed file is markdown outside `content/` and
     `tests/fixtures/` (`scripts/ci/docs-only.sh`), the course-code job when its filter says
     it is not needed (`scripts/ci/content-exec-needed.sh`);
   - the run was not re-run, or re-run once for the Lighthouse job alone (the owner's rule of
     2026-12-07). A re-run keeps the jobs it did not re-run with their first start time, and
     the script compares those times with the first attempt's; it refuses when it cannot tell
     and prints the first attempt's result, which is reported with the second;
   - no open issue is found by the nightly reporter's own search, under its title now or
     before CI4 ("content: nightly code execution failed on main");
   - the latest finished run of "Nightly on main" on `main` succeeded and started less than 36
     hours ago (scheduled runs start hours late). Until the first full nightly, the
     course-code-only nightly counts. A failed nightly cannot be waived: it is a hard stop.
     No nightly in 36 hours, or none at all, is refused too; only the owner can waive that,
     and then the script is run again with `NIGHTLY_WAIVER="<his words and date>"`, which it
     prints in its answer.

   It also warns, without refusing, when the pull request changes `.github/workflows/` or
   `scripts/ci/`, naming the files: that run was decided by the pull request's own copy. Each
   failure of `gh` is a refusal with its reason. It prints no title, body or comment.

2. If it says `main` is not merged in: merge `main` into the branch (never a rebase), push
   once, and wait for CI on that commit. Fold the merge into a fix round's push when one is
   still due. Ready pull requests that change only markdown go first; their runs are cheap.
3. Run the merge command it prints: `gh pr merge <pr> --squash --match-head-commit <head>`.
4. Right after, run the check it prints, again `main`'s copy:
   `git show origin/main:scripts/ci/merge-ready.sh | bash -s -- --after <head> <main-tip>`.
   It proves that `main`'s new commit has the tip seen in step 1 as its parent and exactly
   the tree CI tested. If it refuses, that is a hard stop: report both hashes to the owner.

The pull request that brings the script (#172) is checked by hand against the same list,
since `main` has no copy yet.

Two pull requests ready at once: merge one; the other merges `main` in and waits for green
again. A skipped job reports "Success" to GitHub's status checks (GitHub's documentation), so
only the script's reading of each job's conclusion tells a skip from a pass.

## Before the first deployment (repository visibility)

The repository has been public since 2026-12-13, to get free Actions minutes during the build
(`docs/decisions/0032-owner-decision-2026-12-13-public-repository-during-the-build.md`). Going
private again is the owner's action only; no agent changes the visibility or any repository setting.

**The repository goes private before the first of these:**

- a person other than the owner can sign in to a deployment of the app (a tester, a friend, the
  second private user, a paying learner);
- anything about the product is announced or published outside the repository (a post, a landing
  page at a public address, a waiting list, an email);
- a production deployment exists, whether or not anyone has been told its address;
- the first secret of an account the owner holds (Stripe, Fly.io, a hosting account) is stored in
  the repository's Actions settings for CI. So before Phase 4 (the owner's words).

A staging deployment that only the owner can open is not a trigger. Going private recalls nothing
that was copied or forked while it was public.

**Before making it private, the owner:**

1. Is asked again by the main session about batching full CI runs (decision 0032, third message,
   answer 4) and answers before making it private: it was closed for now because runs are free
   while public.
2. Checks the first run of the nightly backup after going private: the backup's guard (PR #217)
   should now let it run (its line "The repository is private: the backup runs." and a `db-backup`
   artefact; both as described for that pull request, not checked against its code).

Agents delete nothing in the repository's settings, artefacts or history without the owner's
approval.

The other direction: if a private repository that has backups is ever made public again, first
delete the `db-backup` artefacts and the two backup secrets.

**What must never exist while the repository is public:**

- any repository secret (the owner's words: "No repository secret is added while public"; the
  backup workflow's two secrets were not stored while public), and, as the security agent's
  caution and not the owner's words, any repository variable or environment;
- a real credential, key or token, or personal data about a real person (a learner's email address,
  a database export), in a commit, an issue, a pull request, a comment, a workflow log or an
  artefact.

**Left for the owner** (decision 0032, section "Left for the owner (not done by any agent)"; the
audit's findings are in that file and are not repeated here):

- [ ] The account setting "Keep my email addresses private" (GitHub account Settings, Emails; the
      label was not verified), so that the commits GitHub creates when a pull request is
      squash-merged do not carry the account's address.
- [ ] A ruleset on `main` blocking force pushes and deletion.
- [ ] Restricting which actions may run.
- [ ] Dependabot alerts.
- [ ] Private vulnerability reporting.
- [ ] Interaction limits to collaborators.

## First-time setup (not yet set up)

`docs/setup-checklist.md` lists every account and credential with its exact variable name.

1. Create the GitHub repository, push, and protect `main`: require the CI jobs and one review.
2. Vercel: create the project. Production branch `main` is deployed to the **staging** domain;
   production is updated only by promoting a staging deployment (see Deploy).
3. Databases: two managed Postgres databases (staging, production) with point-in-time recovery
   switched on.
4. Set the variables from `.env.staging.example` in each Vercel environment.
5. Sentry: create a project, set `SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_DSN`, `SENTRY_ENVIRONMENT`,
   and `SENTRY_AUTH_TOKEN` (build-time, for source maps).
6. GitHub secrets `BACKUP_DATABASE_URL` (a read-only production role) and `BACKUP_PASSPHRASE`
   to switch on the nightly backup workflow, only once the repository is private again (see
   Backup).
7. Uptime check on `/api/health` now, and on the lesson page from Phase 2.

## Deploy (not yet set up)

1. Merge the PR to `main` after CI is green and the reviews are done. Vercel builds and
   deploys to staging. The build is made from a clean checkout with the stage's own
   environment, `APP_ENV` set by the host (never by a `.env` file); never deploy a `.next`
   made by `pnpm test:e2e` or with `APP_ENV=test` (see "The fixture server").
2. Migrations: `DATABASE_URL=<staging> pnpm db:deploy`. Migrations must be backward compatible
   with the build currently running (add first, remove in a later release).
3. Check staging: sign in, run the journey you changed.
4. Production: `DATABASE_URL=<production> pnpm db:deploy`, then `vercel promote <staging-deployment-url>`.
5. After every deployment and every promotion, on the deployed host (staging, then
   production): the runner's worker may fetch anything whose address begins with
   `/pyodide/`, so the host must not rewrite such an address toward another route. Send the
   requests to the **public host name**, through whatever sits in front of the application
   (CDN, proxy, the host's edge), never to the application directly. Send each of these as
   written (`curl --path-as-is -s -o /dev/null -w '%{http_code}\n' https://<public host><address>`)
   and require **404** (the first may be a 308 to `/pyodide/api/health`, which must then be
   404). **A 200 on any of them is a stop, whatever the body**:
   `/pyodide//api/health`, `/pyodide/<version>/..%2F..%2Fapi/health`,
   `/pyodide/<version>/%2e%2e/%2e%2e/api/health`, `/pyodide/<version>/..%5C..%5Capi/health`.
   Also require 404 for `/runner/<version>/probe.mjs` and `/dev-probe/module.mjs` (development
   and test only). Record the result with step 3's check; a different answer is a stop: the
   runner is not safe on that host (take it to the security agent). The same addresses are
   pinned on the build by `e2e/runner-probe.spec.ts`.
   Then fetch numpy's wheel from the public host and compare it with the checked-in hash
   (`core-files.json`, `packages`; decision 0021); a different hash is a stop:
   `curl -s https://<public host>/pyodide/<version>/<packages folder>/<wheel> | shasum -a 256`.
6. **The sign-in limit's client header (plan 6.1; decision 0018).** On Vercel,
   `CLIENT_IP_HEADER` is `x-forwarded-for`, the one name in `TRUSTED_CLIENT_IP_HEADERS`
   (`src/server/env.ts`): Vercel documents that it overwrites this header with the client's
   public address. That claim holds only for an app Vercel serves directly, with no proxy or
   CDN in front and no trusted-proxy feature enabled. Whether it holds on this deployment is
   checked here, by the owner, before real visitors. If the header is not overwritten, one
   client evades the per-network limit by sending a new value each time (the per-address and
   site limits still hold); if the value is not one bare address, every visitor shares one
   count of 10 an hour.

   **How to ask for one email** (a request straight to Auth.js's endpoint, as a script would).
   The first argument is the email address; the rest go to `curl`: add
   `-H 'X-Forwarded-For: …'` where an item says so, and `-4` or `-6` to force IPv4 or IPv6.
   It needs `curl` and `node` on your machine (`node` reads the CSRF token). It writes a
   cookie file named `jar` in the current folder: run it in an empty scratch folder and
   delete the file afterwards. Edit the first line to your host, then paste the block. It
   only defines the function and sends nothing:

   ```bash
   H=https://<host>
   ask() {
     E=${1:?give the email address first}; shift
     T=$(curl -s -c jar -b jar $H/api/auth/csrf | node -pe 'JSON.parse(require("fs").readFileSync(0)).csrfToken')
     curl -s -o /dev/null -b jar -c jar -w '%{http_code} %{redirect_url}\n' "$@" \
       --data-urlencode email="$E" --data-urlencode csrfToken=$T \
       --data-urlencode callbackUrl=/en $H/api/auth/signin/resend
   }
   ```

   Each call sends a real email, so type them one at a time, never paste them together, and
   give every call an address you have not used before at a mailbox you own (the first
   shows a request over IPv4 with no header of your own, the second the same with a forged
   value):

   ```bash
   ask <your-mailbox>+1@<your-domain> -4
   ask <your-mailbox>+2@<your-domain> -4 -H 'X-Forwarded-For: 192.0.2.1'
   ```

   A host that cannot be reached prints `000` (and `node` may print a stack trace, because
   the token request got no answer): fix the host before going on. It is not known whether
   Vercel's deployment protection or bot filtering interferes with a scripted POST on the
   `*.vercel.app` address. If `ask` gets anything there other than the two 302s below, stop
   and record what it returned.

   - **Accepted** is `302 …/api/auth/verify-request?…`. **Refused** is
     `302 …/sign-in?error=Configuration`, which is what the limit gives through this endpoint.
     Any other `error=` value (for example `MissingCSRF`, when the token request failed) is
     not a refusal: fix what failed and repeat that request. A failure to send gives the
     same `Configuration`, so confirm the machine's refusal once through the sign-in form in
     a browser on that machine. It shows "Too many sign-in requests from your network. Try
     again after HH:MM."
   - The counts assume the default limits: check that `SIGN_IN_LIMITS` is unset on that
     stage (or use its `ip-hour` value plus one in place of eleven), and start in an hour in
     which this machine has made no earlier sign-in requests.
   - Use a **fresh email address for every request**: a reused address is dropped silently
     after the third email in 15 minutes. That still looks accepted and still counts for the
     client, so it does not falsify the check, but no email arrives; fresh addresses keep what
     you see honest.
   - Do the whole check **within one clock hour**, before the time the refusal names. The
     windows are fixed clock hours as UTC counts them, and the time the refusal names is
     the end of the window, so after the hour turns a request is accepted whatever the
     header holds, and the check would pass falsely.

   The check passes only if **all** of these hold. Items 1 to 3 are done once over IPv4
   (`-4`, and a second network that reaches the site over IPv4) and once over IPv6 (`-6`)
   where the host serves both:
   1. From one machine, ask until the eleventh request in the hour is refused, and confirm the
      refusal through the form. On a machine with both IPv4 and IPv6 the browser may connect
      over the other address family, where this machine is not yet refused, and show the
      check-email page. That submission counts as one request in that family's count, so that
      family's pass will see one fewer accepted before its refusal. Confirm through the form
      after that family's pass has also been refused in the same clock hour: then the form
      must show the refusal whichever family the browser uses.
   2. From that refused machine, send `X-Forwarded-For` with (a) another bare IPv4 address,
      (b) a bare IPv6 address, (c) two addresses joined by a comma, and (d) the header twice
      (`-H 'X-Forwarded-For: 192.0.2.1' -H 'X-Forwarded-For: 198.51.100.1'`). All four must
      still be refused as that machine. For (a) and (b), an accepted request means a client
      can set the value. For (c) and (d), it means either that or that the app receives a
      list, which counts in the shared bucket while that bucket is not yet used up. Either
      way it is a stop.
   3. In the same hour, a request from a second network (a phone on mobile data) is accepted.
      This proves the value arrives as a bare address for that address family: if it did
      not, the second network would share the first's count and be refused too. For a
      network of your own, tether the laptop to the phone and run `ask … -4` and
      `ask … -6` there, because a phone's browser chooses the address family itself.
   4. If the site is served over IPv6: from one IPv6 machine, a second address in the same
      /64 counts with the first (once the first is refused, the second is refused too), **and**
      a client in a different /64 is accepted. Without the second half, a value the app cannot
      read would also pass: every IPv6 client would share the one bucket.
   5. `SENTRY_DSN` must be set on that stage for the check (required, not optional), and no
      "Sign-in emails: a request without one client address was counted in the shared
      bucket" warning appears in Sentry in that clock hour, including before the check began.
      Look at the stage's own environment in Sentry (its `SENTRY_ENVIRONMENT`), since stages
      may share a project.
      The warning is sent only for the first such request in each clock hour, so one that
      appeared earlier in the hour hides the check's own: if one did, wait for the next clock
      hour and start again. With none, the value arrived as one bare address every time.
   6. Run against the custom domain **and** the `*.vercel.app` address of the deployment.
   7. It is repeated whenever the host, a proxy or the CDN changes, or a trusted-proxy feature
      is turned on: any of them empties the claim, and the list is rewritten first.
   8. It uses addresses the operator owns (it sends real email), and it uses some of the
      hour's site count of 200.

   Record the result per address of the app with step 3's check. **A failed check is a
   stop**: no switch to another header (such as `x-real-ip` or `x-vercel-forwarded-for`)
   without a new decision.

   **Launch conditions for the sign-in limit** (the security agent's, L1 to L6), all needed
   before real visitors:
   - L1. `TRUSTED_CLIENT_IP_HEADERS` lists the host's header: written (`x-forwarded-for`,
     decision 0018). The check on the deployed host (L2) stays a launch condition and is the
     owner's to run.
   - L2. The check above passed and is recorded for every address of the app.
   - L3. No route reaches the app without passing Vercel's edge, which writes the header; no
     proxy or CDN sits in front.
   - L4. A value with a port, brackets or a list is never a client of its own: the code counts
     it in the shared count (closed in code by decision 0018). Item 3 of the check above shows
     that Vercel sends a bare address.
   - L5. Each stage has its own generated `SIGN_IN_LIMIT_KEY` (`openssl rand -hex 32`).
   - L6. CI is green on the merge head.

## Rollback (not yet set up)

One command: `vercel rollback` (returns production to the previous deployment).

If the release included a migration that the previous build cannot run against, also apply
that migration's `down.sql` and mark it rolled back:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f prisma/migrations/<name>/down.sql
pnpm exec prisma migrate resolve --rolled-back <name>
```

A `down.sql` that drops a column or table destroys the data in it. Take a backup first.

**One `down.sql` is never applied on staging or production:** that of
`20261121211142_access_grants`. It drops the record of grants, whose rows are kept
indefinitely (decision 0013, item 4; see "The record of grants" above).

## Backup

- Primary: the managed database's point-in-time recovery **(not yet set up)**.
- Secondary: `.github/workflows/nightly-backup.yml` dumps production nightly, restores the dump
  into a scratch Postgres to prove it is usable, and stores an encrypted copy for 14 days
  **(inactive until the two secrets exist)**.
- The workflow backs up only while the repository is **confirmed private**: artefacts of a
  public repository can be downloaded by any signed-in GitHub user. Its step after the
  checkout, `scripts/ci/backup-guard.sh`, asks the GitHub API for the repository's own record
  with the job's read-only token, and no other step runs unless that record says
  `"private": true`. An error, a timeout, a rate limit or any other answer counts as "not
  confirmed".
  - Public, no backup secret: the job prints "The real backup is off because the repository
    is public" and ends green.
  - Public, either secret exists: the job **fails** before any secret is used, saying the
    secrets must not exist while the repository is public. Delete them.
  - Visibility not confirmed, either secret exists: the job **fails**, saying the backup did
    not run tonight. If the repository is private, run the workflow again from `main`; if it
    is public, delete the two secrets. With no secret it is off and green.
  - Private, both secrets: the backup runs as described above. Private, neither: nothing
    runs. Private, only one of the two: the job fails, naming the missing one.
- **Do not create `BACKUP_DATABASE_URL` or `BACKUP_PASSPHRASE` while the repository is
  public** (public since 2026-12-13 by the owner's decision). Create them only after it is
  private.
- **How to confirm a real backup ran**: the run's guard step prints "The repository is
  private: the backup runs." **and** the run has a `db-backup` artefact. A green run alone
  proves nothing: the job is green when the backup is off.
- Right after the repository goes private, the workflow may be started by hand ("Run
  workflow") instead of waiting for the night, **only ever on `main`**: a run started on
  another branch uses that branch's copy of the guard.
- The first night (or hand-started run) after going private: a red run saying the visibility
  could not be confirmed means the job's token could not read the repository's record. That
  is not yet proven to work on a private repository; the guard then needs another way to
  confirm, and the backup does not run until it has one.
- **Before a private repository with backups is made public again**, delete the `db-backup`
  artefacts of the nightly runs (each is kept 14 days) and the two secrets.
- By hand: `DATABASE_URL=<url> pnpm db:backup` writes `backups/<db>-<timestamp>.dump`.
  `pg_dump` must be at least the server's major version.

## Restore from backup

```bash
# Decrypt a nightly artifact first, if that is the source:
gpg --decrypt --output restore.dump <file>.dump.gpg

# Always restore into a scratch database first and look at it.
TARGET_DATABASE_URL=<scratch-url> CONFIRM_RESTORE=<scratch-db-name> pnpm db:restore restore.dump
```

`restore.sh` replaces the target's `public` schema, never defaults to `DATABASE_URL`, and
requires `CONFIRM_RESTORE` to equal the target database name. To restore production: put the
site in maintenance, back up the current state, restore, run `pnpm db:deploy`, bring back the
record of grants (below), check sign-in, then reopen. Tested on 2026-11-18 against a local
database (dump of the dev database restored into a second database; row and migration counts
verified).

**Bring back the record of grants (production; every time).** The restore replaced
`access_grants` with the dump's copy, so the rows written after the dump are missing, and
those rows are never to be lost (decision 0013, item 4). They are in the backup you took of
the current state just before restoring. Restore that backup into a scratch database, then
copy the newer rows across:

```bash
# 1. The newest row the restored production database has (empty when it has none):
psql '<production-url>' -Atc "SELECT max(created_at) FROM access_grants"

# 2. Every later row, out of the scratch copy of the pre-restore backup. With no row in
#    step 1, leave the WHERE clause out.
psql '<scratch-url>' -v ON_ERROR_STOP=1 -c "\copy (SELECT * FROM access_grants WHERE created_at > '<time from step 1>' ORDER BY created_at) TO 'grants-after-dump.csv' CSV HEADER"

# 3. Into production. It loads every row or none.
psql '<production-url>' -v ON_ERROR_STOP=1 -c "\copy access_grants FROM 'grants-after-dump.csv' CSV HEADER"
```

- Step 3 fails with a foreign-key error when a row names a user who signed up after the
  dump and so no longer exists. Empty that row's `subject_user_id` field in the file, as
  happens when a user is deleted, and run step 3 again.
- The rows come back; the grants do not. An admin role or an enrolment given after the dump
  was undone by the restore: make it again with `pnpm course-access`, which records it anew.
- Keep the pre-restore backup and the file with the incident's notes. If the rows cannot be
  copied back (no pre-restore backup, or it cannot be read), write down in the incident's
  notes that grant rows from the time of the dump to the time of the restore were lost, and
  tell the owner. Do not reopen without one or the other.
- Steps 1 to 3 were run on 2026-11-22 between two local scratch databases, not against a
  real restore of production.

## Rotate keys

| Secret               | How                                                                               | Effect                                                      |
| -------------------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `AUTH_SECRET`        | Generate a new value, set it in the environment, redeploy                         | Pending magic links stop working; database sessions survive |
| `AUTH_GOOGLE_SECRET` | New client secret in Google Cloud console, update, redeploy, delete the old one   | None for signed-in users                                    |
| `AUTH_RESEND_KEY`    | New API key in Resend, update, redeploy, revoke the old one                       | None                                                        |
| `SIGN_IN_LIMIT_KEY`  | Generate a new value (`openssl rand -hex 32`), set it, redeploy                   | The sign-in limit's counts of the day start again           |
| Database password    | Rotate in the provider, update `DATABASE_URL` and `BACKUP_DATABASE_URL`, redeploy | Brief reconnect                                             |
| `SENTRY_AUTH_TOKEN`  | New token in Sentry, update, revoke the old one                                   | None                                                        |
| `BACKUP_PASSPHRASE`  | Update the secret; keep the old one until old artifacts expire (14 days)          | Old backups need the old passphrase                         |

If a secret was committed: rotate it first, then remove it from history. gitleaks runs in CI.

### Secrets scan

The CI job "Secrets and dependency audit" runs `scripts/ci/secrets-scan.sh` with gitleaks
(issue #61; decision 0013 item 2). It scans:

- **On a pull request:** the full history of `main`, and the pull request's own commits
  (from the event's base commit to its head commit), the whole range again on every push.
  Commits that exist only on other branches are not scanned, so a marker on someone else's
  branch does not turn your pull request red.
- **Nightly, on `main`:** the full history of `main`.
- **Always, last:** the checked-out files, without history.

CI runs on pull requests and nightly on `main`, not on pushes (decision 0025).

History is read commit by commit, each commit's own change, and a merge commit as its change
against its first parent (`--diff-merges=first-parent`; plain `git log -p` shows nothing for a
merge). So a secret that a later commit deletes is still found, also when only a merge
brought it in. The step fails, rather than passing, if the checkout is shallow, a commit hash
cannot be resolved, or a range holds no commit. The log prints how many commits and merges
of `main` and of the pull request are in the scan; gitleaks' own "commits scanned" can be
lower (it left out commits that only delete lines in our runs).

A pull request onto a branch other than `main` is scanned against that branch: commits that
are on its base branch but not on `main` are scanned only when that branch's own pull
request to `main` runs.

**Finding or scanner error.** The last lines of the step say which:

- `FOUND:` gitleaks flagged a value (its `RuleID`, file and commit are in the log, the value
  itself redacted). Treat it as below.
- `SCANNER ERROR:` the scan did not run to the end (a hash that does not resolve, a shallow
  checkout, an empty range, an unknown event, or gitleaks itself failing; gitleaks 8.21.2
  exits 0 when `git log` fails, so the script also reads its `ERR` lines). Nothing was
  found and nothing was proven clean: fix the cause and re-run. Any exit of gitleaks other
  than 0 and 42 (its finding code here) counts as a scanner error, including a crash.

If `FOUND:` appears at all, treat the value as leaked, even when `SCANNER ERROR:` appears
too (then it reads "in addition to the finding above").

**A red scan (`FOUND:`) means the value is treated as leaked.** Rotate it (table above),
whatever the branch: deleting the branch, closing the pull request or rewriting history does
not undo it, because the commit was pushed to GitHub. Then:

- A forward fix (a commit that deletes the value) does not turn the pull request green: the
  flagged commit is still in its range. Reissue the change from `main` on a fresh branch
  without that commit, open a new pull request, close the old one and delete its branch, as
  was done with #55 and #60. A pushed branch is never force-pushed.
- A finding in `main`'s history turns every pull request red. Rewriting `main` is the
  owner's decision: stop and ask.
- If the value is a made-up test marker, replace it with one that cannot look like a key
  (for example `not-a-real-token-marker-abc`, as in #60; decision 0013).
- Do not make the job green with a `.gitleaks.toml`, a `.gitleaksignore` or an inline
  allow comment. `tests/ci-workflows.test.ts` fails if one appears anywhere in the
  repository.

**Updating gitleaks.** The version and the SHA-256 of `gitleaks_<version>_linux_x64.tar.gz`
are pinned in `.github/workflows/ci.yml`. To bump it, take the new hash from the release's
`gitleaks_<version>_checksums.txt` and change both in one pull request. Then prove again
with the real binary that a `git log` failure still shows as an `ERR` line (the script
relies on it) and that `--exit-code 42` still separates a finding from a fatal error (exit 1),
and that 42 is still a code the new version does not use for anything else. Record it in that
pull request.

## Incidents

Sentry shows the error and the release. If learners are affected: roll back first, diagnose
second. Write what happened in `docs/decisions/` if it changes how we work.
