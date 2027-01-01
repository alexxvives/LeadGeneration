# AGENTS.md — Working in the HERMES mail repo

This file is the **entry point / index** for any AI agent (or human) working in
this repository. Read it first. It is intentionally short: the details live in
`docs/`, and this file just tells you where to look and how to behave.

> **Golden rule:** before writing code, read `docs/constitution.md`. It defines
> the non-negotiable principles that keep this codebase consistent. Every change
> must comply with it.
>
> **Start-of-session:** read [`docs/session-handoff.md`](docs/session-handoff.md)
> for where we left off, and **update it at the end of any session that changes
> state.** (You do not need to be told to read it — it's part of this index.)
>
> **Ship:** close the loop — [`.cursor/rules/close-the-loop.mdc`](.cursor/rules/close-the-loop.mdc).
> Prove with tools, click UI in **cursor-ide-browser** when the screen changed,
> write the handoff, then commit and `git push`, then deploy the Worker.
> Never force-push. Skip commit/push or deploy only when the user explicitly says not to.

---

## What this project is

**HERMES mail** — a human-in-the-loop lead-generation studio. Search a niche →
enrich prospects → auto-draft outreach → human sends per lead.
Next.js (App Router) + TypeScript + Tailwind, local JSON file DB behind a
repository interface, provider-agnostic search (Firecrawl) and email
(Resend/SMTP), all with a zero-key demo mode.

## Documentation index (`docs/`)

| Doc | Read it when you need to… |
| --- | --- |
| [`docs/session-handoff.md`](docs/session-handoff.md) | **At session start.** Current state, what's in flight, next steps. |
| [`docs/AUDIT.md`](docs/AUDIT.md) | Full-repo audit task board (bugs/risks + fix status). |
| [`docs/roadmap-next.md`](docs/roadmap-next.md) | Next value plan + copy-paste execution prompt for agents. |
| [`docs/roadmap-send-paths.md`](docs/roadmap-send-paths.md) | Historical Easy vs Pro send plan (Pro removed — ADR 0026). |
| [`docs/cloudflare-secrets.md`](docs/cloudflare-secrets.md) | Which Wrangler secrets must exist (Gmail / Groq / Gemini…). |
| [`docs/constitution.md`](docs/constitution.md) | **Always first (before coding).** Principles + rules all code must follow. |
| [`docs/how-it-works.md`](docs/how-it-works.md) | Understand the product, the user flow, and the architecture. |
| [`docs/mcp.md`](docs/mcp.md) | Operate Hermes over MCP (scopes, send, locks, recipes). Live page: `/docs/mcp`. |
| [`docs/search-and-enrichment.md`](docs/search-and-enrichment.md) | Touch search, scraping, enrichment, or fit scoring. |
| [`docs/email-providers.md`](docs/email-providers.md) | Change email sending or pick/justify a provider. |
| [`docs/maileroo-open-tracking.md`](docs/maileroo-open-tracking.md) | Maileroo webhook URL, events, secret, Relify open-rate setup. |
| [`docs/email-thread.md`](docs/email-thread.md) | Automatic lead email-thread fields and the idempotent backfill. |
| [`docs/reply-detection.md`](docs/reply-detection.md) | Per-domain reply detection setup required before follow-ups. |
| [`docs/commercialization.md`](docs/commercialization.md) | Work on pricing, plans, auth, or the go-to-market build. |
| [`docs/business-plan.md`](docs/business-plan.md) | Understand the business model / market / strategy. |
| [`docs/financial-plan.md`](docs/financial-plan.md) | Quotas, COGS, recommended prices (why behind `plans.ts`). |
| [`docs/stripe-setup.md`](docs/stripe-setup.md) | Connect Stripe Products, Prices, webhooks, Wrangler secrets. |
| [`docs/decisions/`](docs/decisions/) | Record or review a significant decision (ADR) or a learning. |

Also see [`README.md`](README.md) for setup/run instructions.

## How to work here (quick rules)

1. **Read `docs/constitution.md` before coding.** Then read the doc(s) above
   relevant to your task.
2. **Keep the layering intact.** UI → API routes → `src/lib/service.ts` →
   repository/providers. Never let UI or routes talk to the DB or providers
   directly. See the constitution for the dependency rule.
3. **Never break the two hard invariants:** (a) email only sends per lead —
   a human **Send** click, or MCP `send_lead_email` on a token with opt-in
   `email:send` (no blast; ADR 0029 / 0047), and (b) the app must fully
   work with **no API keys** (demo mode). Add tests/guards, don't remove them.
4. **Types first.** Update `src/lib/types.ts` and let types flow outward.
5. **Verify before you finish:** `npx tsc --noEmit`, `npm run lint`, and — if a
   dev server is up — `npm run smoke`.
6. **Record what you learn.** After any non-trivial change or discovery, add a
   dated entry to `docs/decisions/LEARNINGS.md`, and if it was a real decision
   with alternatives, add an ADR in `docs/decisions/`. Keep docs in sync with
   code — stale docs are worse than none.
7. **Keep all docs current in the same change.** If code changes, update the
   docs in the same session — never leave them stale. Specifically:
   - Any change to the architecture, layering, or data flow → update
     `docs/how-it-works.md` and the project map in this file.
   - Any new env var, external service, or config option → update `.env.example`
     and the relevant doc.
   - Any new phase or decision → add an ADR in `docs/decisions/` and update its
     `README.md` index.
   - At the end of every session that changes state → rewrite the status block
     in `docs/session-handoff.md` (date, recently done, in flight, next steps).
   - If `docs/constitution.md` principles are amended → record an ADR explaining
     why. Constitution changes need explicit justification.
   Stale documentation is treated as a bug, not a nice-to-have (constitution
   Article V.3).
8. **Always commit and push to GitHub after every change.** After each completed
   batch of work, create a git commit **and** `git push` to the current branch.
   Do not wait to be asked. Follow the repo’s commit-message style. Never
   force-push `main`/`master`. Update `docs/session-handoff.md` in the same
   commit when state changed. Skip commit/push only when the user explicitly
   says not to.

## How an agent ships

Done is the five steps in [`.cursor/rules/close-the-loop.mdc`](.cursor/rules/close-the-loop.mdc)
(always on). That rule points here and at `docs/` — it does not replace them.
A Cursor **stop hook** (`.cursor/hooks.json`) nudges once if git is still dirty.

| Step | Where |
| --- | --- |
| Read constitution + session-handoff before editing. UI also reads lodestar-ui. | [`docs/constitution.md`](docs/constitution.md), [`docs/session-handoff.md`](docs/session-handoff.md), [`.cursor/skills/lodestar-ui/SKILL.md`](.cursor/skills/lodestar-ui/SKILL.md) |
| Prove with tools, not a story: `npx tsc --noEmit`, `npm run lint`, `npm run smoke` when the flow changed and dev is up. | Commands below; constitution Art. III.4 |
| UI: click the changed flow in **cursor-ide-browser** (http://localhost:3000). A static screenshot is not validation. Auth is production-only. | [`.cursor/skills/dogfood/SKILL.md`](.cursor/skills/dogfood/SKILL.md), [`.cursor/skills/accessibility/SKILL.md`](.cursor/skills/accessibility/SKILL.md) |
| Update session-handoff in the same change. Findings → LEARNINGS. A real decision → ADR. | [`docs/decisions/`](docs/decisions/), [`.cursor/skills/adr-skill/SKILL.md`](.cursor/skills/adr-skill/SKILL.md) |
| Commit and `git push` to the current branch (`master` is integration). Never force-push. Deploy the Worker after every change. | [`.cursor/rules/git-commit-push.mdc`](.cursor/rules/git-commit-push.mdc) |

Deploy stays: `npm run cf:build`, then `$env:OPEN_NEXT_DEPLOY='true'; npx wrangler deploy`.

## Commands

```bash
npm run dev          # dev server (http://localhost:3000) — always demo/JSON store
npm run seed         # pre-fill demo leads
npm run build        # production build (run this to catch issues dev hides)
npm run lint         # eslint
npm run smoke        # end-to-end flow test (needs dev server running)
npx tsc --noEmit     # typecheck
npm run cf:preview   # build + run the Worker locally (real D1)
npm run cf:deploy    # build + deploy to Cloudflare Workers
npm run cf:migrate   # apply D1 migrations (prod); :local for local D1
```

CI (GitHub Actions): on push/PR to `master`/`main` runs `tsc --noEmit`, `npm run lint`,
and `npm test` (`.github/workflows/ci.yml`).

## Project map

```
src/middleware.ts    Auth enforcement on /app + /api (production only).
src/auth.config.ts   Edge-safe Auth.js base config (used by middleware).
src/auth.ts          Full Auth.js: D1 adapter + workspace provisioning (server).
src/app/             Routes. Pages + thin API handlers (api/*/route.ts).
  pricing/ login/    Public marketing + sign-in pages.
  api/{auth,billing,webhooks/stripe,turnstile}   Commercial endpoints.
  api/mcp              Stateless Streamable HTTP MCP (MCP tokens; send needs email:send).
  docs/mcp             Public MCP agent guide.
src/components/      UI. studio/* is the app (sidebar at lg+, overlay below);
                     BrandMark / icons / ui are primitives.
src/lib/
  types.ts           Domain models (Workspace/Board/Run/Lead/Contact/Task/Outreach) — source of truth.
  lead-cache.ts      Client merge of slim poll/GET into cached leads (lastWriteAt / writePending).
  service.ts         Coordination layer + plan/quota enforcement (Ctx-based).
  request-context.ts getCtx(): D1 binding + session → workspace-scoped repo.
  config.ts          Env + capability detection (incl. authRequired).
  plans.ts           Plans/quotas/price-env — single source of truth.
  workspace.ts       Workspace provisioning + monthly usage window.
  errors.ts          QuotaError (→ API 402).
  cf.ts              Cloudflare D1 binding resolver (prod only).
  ai/                Optional Workers AI (blurbs + default pitch); demo-safe null.
  db/                Repository (LeadRepository) + JsonStore (dev) & D1Store (prod), workspace-scoped.
  search/            Firecrawl provider, enrichment, demo fallback.
  outreach/          Locale-aware draft templates + compliance footer.
  email/             Rate-limited sender (resend/maileroo/smtp/demo).
  billing/           Stripe client + plan↔price mapping.
  mcp/               JSON-RPC MCP tools, auth, and secret stripping.
  api-keys.ts        Hashed `hm_…` agent keys + scopes (`email:send` is opt-in).
docs/                All long-form docs (see index above).
scripts/             seed + smoke.
migrations/          D1 SQL 0001–**0055** (init … board follow-ups).
wrangler.jsonc, open-next.config.ts   Cloudflare Workers deploy config.
data/                Local JSON DB (git-ignored).
```
