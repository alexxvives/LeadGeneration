# Session Handoff — current state & next steps

**Purpose:** the running "where we are" note so a new chat/session can pick up
without re-deriving context. `AGENTS.md` points every agent here. **Read this
first, and update the top block at the end of any session that changes state.**

> Keep it short. This is a pointer to truth (code + `docs/`), not a second copy
> of it. Durable decisions still live in `docs/decisions/` (ADRs + LEARNINGS).

---

## ⏱️ Status — updated 2026-12-31 (Europe/Madrid)

**Feature:** Pipeline column zoom, duplicate warnings, ranked search, mobile drag.
Branch `cursor/pipeline-zoom-dupes-search-dnd-3d6a`. PR opened, not merged.

- Pipeline columns (stages and In Conversation steps) have Expand / Restore.
- Creating or editing a lead warns on email, phone, website/domain, or similar
  name. MCP `find_duplicate_leads` plus `duplicateWarnings` on create/update.
- Studio search ranks name, company, email, phone, and website; a result opens
  the lead. `/api/leads/search` covers leads not yet paged into the board.
- Desktop drag between stages and conversation steps still works. Phone cards
  drag after a hold onto stage or step tabs.

**Previously shipped:** MCP lead fields, email-thread metadata, pipeline card
tags (PR #13, master `4bccf0a`). Production Worker version
`f3014d30-1983-493b-95c5-0564f60d5222` finished 2026-12-31 12:39 UTC. `/app`
still requires sign-in, so live pipeline tags were not clicked in this session.

## How to update this file
Rewrite the **Status** block at end of any session that changes state.
