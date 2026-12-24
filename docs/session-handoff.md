# Session Handoff — current state & next steps

**Purpose:** the running "where we are" note so a new chat/session can pick up
without re-deriving context. `AGENTS.md` points every agent here. **Read this
first, and update the top block at the end of any session that changes state.**

> Keep it short. This is a pointer to truth (code + `docs/`), not a second copy
> of it. Durable decisions still live in `docs/decisions/` (ADRs + LEARNINGS).

---

## ⏱️ Status — updated 2026-12-24 (Europe/Madrid)

**Feature:** Stateless Hermes MCP server. Branch `cursor/hermes-mcp-server-e2a1`.
**Do not deploy** until the PR is reviewed. Verify: `tsc --noEmit`,
`npm run lint`, `npm test`, `npm run build`.

- `POST /api/mcp` is Streamable HTTP JSON-RPC (`initialize`, `ping`,
  `tools/list`, `tools/call`). Auth is `Authorization: Bearer hm_…`.
- Tools cover boards, leads, drafts, pitch templates, finder, runs, tasks,
  conversations, mailbox health, and metrics. No send / drain tool.
- New key scopes: `boards:write`, `outreach:write`, `tasks:write`. Older
  `leads:write` keys still work for those mutations.
- Settings → Agent API Keys shows the copyable MCP URL and header format.

**Previously shipped:** Studio layout refinements (PR #9). Studio chrome
polish (PR #6). Dashboard follows the sidebar board; Make primary persists;
Settings follows the sidebar board (PR #4 / #5). Wave 3 product, Wave 2
chrome, Wave 1 security.

## How to update this file
Rewrite the **Status** block at end of any session that changes state.
