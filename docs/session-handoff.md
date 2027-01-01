# Session Handoff — current state & next steps

**Purpose:** the running "where we are" note so a new chat/session can pick up
without re-deriving context. `AGENTS.md` points every agent here. **Read this
first, and update the top block at the end of any session that changes state.**

> Keep it short. This is a pointer to truth (code + `docs/`), not a second copy
> of it. Durable decisions still live in `docs/decisions/` (ADRs + LEARNINGS).

---

## ⏱️ Status — updated 2027-01-01 (UTC)

**Feature:** Mobile studio redesign, stacked on PR #16
(`cursor/board-follow-ups-84ce`). Branch `cursor/mobile-redesign-8170`.
Do not merge until Alex reviews.

- Below `lg`, the hamburger overlay is a bottom tab bar: Search, Leads,
  Pipeline, Outreach, More. More holds Dashboard, Tasks, Calendar,
  Collaborators, Boards, Runs, Settings, and the account card.
- Lead drawer on phones is a full-screen sheet. Close X is in a top action
  bar; the company name has its own row. Stage and Reached via chips wrap.
  Fields have labels above 16px inputs. Desktop drawer chrome is unchanged:
  no From, no Pipeline section, website open icon, conversation mail icon,
  classic corner close X.
- Pipeline phone tabs wrap. Swipe changes stage. Cards keep flag, type tag,
  days counter, and unseen-note dot.
- Phone Leads keeps one toolbar row. Filters open under it. An empty filter
  result offers Clear filters. Opening header search hides the title and
  board pill so the field stays inside 390px.
- Dashboard on phones keeps four primary stats, then a compact metric list.
- Phone header search suggestions stay inside the field width and paint
  below the header. Toasts sit under the phone header so they do not cover
  Send or the tab bar. While the lead sheet is open, phone toasts sit at
  the bottom so they do not cover the company name.
- Brand colors stay ink / aurora / amber. Page titles have no subtitles.
  Errors stay toasts.

**Previously in flight:** Maileroo tracking + Contacted substages (PR #15)
and per-board follow-ups (PR #16). Neither is merged.

## How to update this file
Rewrite the **Status** block at end of any session that changes state.
