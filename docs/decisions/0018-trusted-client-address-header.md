# 0018: The trusted client-address header on Vercel

Date: 2026-11-25. Status: accepted by the coordinator on the security agent's recommendation,
carrying out the owner's instruction in decision 0017, item 3 ("Hosting is Vercel, as SPEC
section 7 says. Write the trusted client-address header list from Vercel's own documentation
and make the plan's rule exact; the interim rule is accepted until then. The check on the
deployed host stays a launch condition."). Reported to the owner. Written by the implementer.

## Context

The sign-in limit (plan for Phase 2, section 6.1; item SI1) counts sign-in emails per client
address. The address comes from one request header, named in `CLIENT_IP_HEADER`. Until now the
code refused `X-Forwarded-For` and `Forwarded` by name on every stage, because a client can
write into a list. While the host was unknown, an interim rule (coordinator, 2026-11-25)
accepted any other valid name on staging and production, because the list of trusted names in
`TRUSTED_CLIENT_IP_HEADERS` was empty.

The owner named Vercel. Vercel's documentation, as read on 2026-11-25:

- https://vercel.com/docs/headers/request-headers (the page shows "Last updated December 13, 2025"):
  - `x-forwarded-for`: "The public IP address of the client that made the request."
  - "If you are trying to use Vercel behind a proxy, we currently overwrite the
    [`X-Forwarded-For`] header and **do not forward external IPs**. This restriction is in
    place to prevent IP spoofing."
  - "Trusted Proxy is available on Enterprise plans" and "**Enterprise customers** can
    purchase and enable a trusted proxy to allow your custom `X-Forwarded-For` IP."
  - `x-vercel-forwarded-for`: "This header is identical to the `x-forwarded-for` header.
    However, `x-forwarded-for` could be overwritten if you're using a proxy on top of Vercel."
  - `x-real-ip`: "This header is identical to the `x-forwarded-for` header."

Of these headers, only `x-forwarded-for` is documented as overwritten, and the reason given is
to prevent spoofing. For `x-real-ip` and `x-vercel-forwarded-for` the page says only that each
is "identical to" `x-forwarded-for`. It makes no statement about what happens to a value a
client sends in them. (For contrast, it does say that "Vercel removes any
`x-vercel-waf-source` header that the client sends".)

## Decision

1. `TRUSTED_CLIENT_IP_HEADERS` holds exactly `x-forwarded-for`. On staging and production,
   `CLIENT_IP_HEADER` must name it; any other name stops the server, `Forwarded` and every
   test-only name included. On development and test, any valid name except `X-Forwarded-For`
   and `Forwarded` is accepted, because nothing in front of a local server overwrites them
   (`next start` keeps a value a client sends and fills the header from the connection only
   when it is absent: `next/dist/server/base-server.js`, `??=`).
2. **The value rule.** The value must be exactly one IPv4 or IPv6 address (Node's `isIP` on the
   trimmed value). A list is never split and no entry of it is used. A value that is absent,
   empty, a list (a header sent twice arrives as one), carries a port, has brackets or is not an
   address is counted in the one shared bucket. On staging and production, Sentry is told of the
   first such request in each hour's window. IPv6 counts by its /64, IPv4-mapped IPv6 (dotted or in hex) as IPv4. An IPv6 zone id (`fe80::1%eth0`), which `isIP` accepts, is taken and counted by the address's /64, so every zone of an address maps to the same /64.
   The rule runs on every stage, so the fixture journeys send bare addresses in documentation
   ranges.
3. `x-real-ip` and `x-vercel-forwarded-for` are not listed: the documentation gives no
   guarantee about values a client sends in them.
4. **This reverses the earlier refusal of `X-Forwarded-For` on staging and production.** The
   refusal guarded against taking a client-written entry from a list. On Vercel the header is
   documented as overwritten, so it is not a list the client writes into. If the documentation
   is wrong for this deployment, or a proxy appends to the header, the value rule makes the
   realistic failure fail closed: a list or an address with a port is never a client of its own.
   Such requests fall into the shared bucket, which a client cannot leave by changing the value,
   and Sentry hears of it. A client could evade the per-network limit only if Vercel passed a
   client's single forged address through unchanged, which is what the documentation says it
   prevents and what the deployed check tests.

## The claim ends when

- a proxy or CDN is put in front of Vercel;
- Vercel's trusted-proxy feature (Enterprise) is enabled;
- the host changes.

Any of these empties the claim: the list is rewritten and the deploy check repeated before
real visitors.

## Consequences

- **Unverified:** the exact format of the value Vercel sends (the page says "The public IP
  address", singular, and nothing about IPv6 or lists); how IPv6 clients appear; and whether the
  behaviour is the same on the `*.vercel.app` address and on a custom domain. The check on the
  deployed host (runbook, Deploy step 6) remains a launch condition (L1, L2) and is the owner's
  to run. A failed check is a stop: no switch to another header without a new decision.
- The production-start tests (`e2e/fixture-server.spec.ts`, `e2e/runner.spec.ts`,
  `src/server/env.test.ts`) use `x-forwarded-for`. No test-only name is on the list.
- Runbook launch condition L4 (a port or a list counted as a new client) is closed in code.
- **Possible hardening, not built:** refusing to start on staging and production unless
  Vercel's `VERCEL=1` is set, so the list cannot be trusted on another host by mistake.
- **Fallback, if the owner prefers not to reverse the refusal of `X-Forwarded-For`:** list
  `x-vercel-forwarded-for` alone, with the same value rule. Its documentary basis is weaker
  ("identical to" an overwritten header, with no statement about client-sent values), so the
  deployed check would carry all of the proof.
