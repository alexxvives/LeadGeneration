# Session Handoff — current state & next steps

**Purpose:** the running "where we are" note so a new chat/session can pick up
without re-deriving context. `AGENTS.md` points every agent here. **Read this
first, and update the top block at the end of any session that changes state.**

> Keep it short. This is a pointer to truth (code + `docs/`), not a second copy
> of it. Durable decisions still live in `docs/decisions/` (ADRs + LEARNINGS).

---

## ⏱️ Status — updated 2027-01-01 (Europe/Madrid)

**Feature:** PR #14 review fixes on `cursor/pipeline-zoom-dupes-search-dnd-3d6a`.
PR stays open, not merged.

- Column zoom is a header click (~25% wider). Headers stay readable; the board
  scrolls sideways. Conversation columns read Pre-demo / Post-demo.
- Pipeline cards put the country flag inline after the title. Under the title,
  the business-type chip is on the left and the days counter is on the right.
  Days are days since the last inbound reply. With no reply the counter uses
  the first outreach send, then the created date. It turns red after 10 days.
- The amber “Contacted with no contact method” border and title dot are gone.
  The rose unresponsive clock is also off the pipeline card. A rose dot means
  an unseen note for this user (`lead_note_seen`). New MCP journal notes are
  prefixed `AI:` and authored as `AI (<API key name>)`.
- Search dropdown is wider, wraps long names, and drops stale hits while a new
  query loads.
- Leads table Type and Location columns no longer overlap.
- Add lead opens a draft form. Save creates the lead; Cancel discards it.
- `/app?view=pipeline&board=<id>` opens Pipeline even when the first-visit tour
  would otherwise rewrite the URL.

**Previously shipped:** MCP lead fields, email-thread metadata, pipeline card
tags (PR #13, master `4bccf0a`). Production Worker version
`f3014d30-1983-493b-95c5-0564f60d5222` finished 2026-12-31 12:39 UTC. `/app`
still requires sign-in, so live pipeline tags were not clicked in this session.

## How to update this file
Rewrite the **Status** block at end of any session that changes state.
