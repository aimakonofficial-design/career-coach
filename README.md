# Career Coach platform

Specification: [`docs/SPEC.md`](docs/SPEC.md). Conventions: [`CLAUDE.md`](CLAUDE.md).
Operations: [`docs/runbook.md`](docs/runbook.md).

```bash
cp .env.example .env     # set AUTH_SECRET
docker compose up -d
pnpm install
pnpm db:deploy
pnpm dev
```

Open http://localhost:3000, enter any email, and follow the sign-in link printed in the
`pnpm dev` console.

`pnpm dev` compiles the course content into `.content/` first. Content commands:

```bash
pnpm content:validate    # every content rule, and runs all course code (about 100 s)
pnpm content:validate --no-exec --course w01-python-that-runs-unattended   # fast, one course
pnpm content:build       # compile content/ into .content/ (server-only, git-ignored)
pnpm content:check-urls  # request every external link (needs the network; never part of a pull request's checks)
```

Course 1 is at http://localhost:3000/en/courses/w01-python-that-runs-unattended once you are
signed in and have been given access: `pnpm course-access enroll <your email> frontier --by "<your name>"` (see
"Course access" in `docs/runbook.md`). Without it the page says "Page not found".
