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
