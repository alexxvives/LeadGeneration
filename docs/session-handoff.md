# Session Handoff — current state & next steps

**Purpose:** the running "where we are" note so a new chat/session can pick up
without re-deriving context. `AGENTS.md` points every agent here. **Read this
first, and update the top block at the end of any session that changes state.**

> Keep it short. This is a pointer to truth (code + `docs/`), not a second copy
> of it. Durable decisions still live in `docs/decisions/` (ADRs + LEARNINGS).

---

## ⏱️ Status — updated 2026-12-24 (Europe/Madrid)

**Feature:** Opt-in MCP email send. Branch `cursor/mcp-email-send-9cd2`.
**Do not deploy** until the PR is reviewed. Verify: `tsc --noEmit`,
`npm run lint`, `npm test`, `npm run build`.

- MCP tokens can include `email:send`. The Settings → MCP checkbox is
  unchecked by default. `leads:write` / `outreach:write` never imply send.
- `send_lead_email` and `send_test_email` reuse the studio send pipeline
  (caps, suppression, mailbox pool, workspace isolation, secret stripping).
- REST `/api/send` stays session-only.

**Previously shipped:** Settings MCP tab cleanup (PR #11). Stateless MCP
server (PR #10). Studio layout refinements (PR #9). Studio chrome polish
(PR #6). Dashboard follows the sidebar board; Make primary persists;
Settings follows the sidebar board (PR #4 / #5). Wave 3 product, Wave 2
chrome, Wave 1 security.

## How to update this file
Rewrite the **Status** block at end of any session that changes state.
