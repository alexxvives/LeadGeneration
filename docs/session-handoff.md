# Session Handoff — current state & next steps

**Purpose:** the running "where we are" note so a new chat/session can pick up
without re-deriving context. `AGENTS.md` points every agent here. **Read this
first, and update the top block at the end of any session that changes state.**

> Keep it short. This is a pointer to truth (code + `docs/`), not a second copy
> of it. Durable decisions still live in `docs/decisions/` (ADRs + LEARNINGS).

---

## ⏱️ Status — updated 2026-12-24 (Europe/Madrid)

**Feature:** Settings UI cleanup. Branch `cursor/settings-mcp-cleanup-e6e4`.
**Do not deploy** until the PR is reviewed. Verify: `tsc --noEmit`,
`npm run lint`, `npm test`, `npm run build`.

- Settings tab **MCP** replaces Agent API Keys. `/api/workspace/api-keys`
  and `hm_…` tokens are unchanged. The tab shows the MCP URL, Bearer
  header, and token create / list / revoke.
- Pitch no longer shows the board-switch helper. Sending & Mailboxes no
  longer repeats “How do you want to send?” under the tab heading.
- MCP server from PR #10 stays in place: `POST /api/mcp`, Bearer `hm_…`,
  no send tool.

**Previously shipped:** Stateless MCP server (PR #10). Studio layout
refinements (PR #9). Studio chrome polish (PR #6). Dashboard follows the
sidebar board; Make primary persists; Settings follows the sidebar board
(PR #4 / #5). Wave 3 product, Wave 2 chrome, Wave 1 security.

## How to update this file
Rewrite the **Status** block at end of any session that changes state.
