# Session Handoff — current state & next steps

**Purpose:** the running "where we are" note so a new chat/session can pick up
without re-deriving context. `AGENTS.md` points every agent here. **Read this
first, and update the top block at the end of any session that changes state.**

> Keep it short. This is a pointer to truth (code + `docs/`), not a second copy
> of it. Durable decisions still live in `docs/decisions/` (ADRs + LEARNINGS).

---

## ⏱️ Status — updated 2026-12-19 (Europe/Madrid)

**Feature:** Wave 3 product & architecture upgrades. Branch
`cursor/wave3-product-architecture-78f2`. **Do not deploy** until the PR is
reviewed. Verified locally: `tsc --noEmit`, `npm run lint`, `npm test`,
`npm run build`.

- Segment templates + `{segment}` / `{city}` / `{website_domain}` placeholders.
- Email finder: Catalan/Spanish contact & legal paths, sitemap.xml, DoH MX skip.
- Import/search dedupe by company, domain, and primary email (no full-table load
  of lead bodies).
- Bulk stage/tag/segment/re-draft + Outreach keyboard cockpit (`j/k/e/a/s/x/?`).
- SMTP circuit breaker, Madrid send window + jitter, Cron drain of queued
  first-touch sends.
- Follow-up sequences auto-draft after first Send; cancel on reply/bounce/stage.
- Dashboard funnel + mailbox health; Conversations reply snippets.
- Hashed workspace API keys; `email:send` permanently excluded.
- D1: additive migration `0050` + runtime `ensureWave3Schema`.

**Still true:** Wave 1 security (encryption at rest, XSS/SSRF, SMTP uncertain,
BYO SMTP quota skip) and Wave 2 responsive/WCAG chrome. "Find emails" finder
(`POST /api/boards/:id/find-emails`). Optional `EMAIL_FINDER_WORKSPACE_ID`.

## How to update this file
Rewrite the **Status** block at end of any session that changes state.
