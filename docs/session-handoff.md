# Session Handoff — current state & next steps

**Purpose:** the running "where we are" note so a new chat/session can pick up
without re-deriving context. `AGENTS.md` points every agent here. **Read this
first, and update the top block at the end of any session that changes state.**

> Keep it short. This is a pointer to truth (code + `docs/`), not a second copy
> of it. Durable decisions still live in `docs/decisions/` (ADRs + LEARNINGS).

---

## ⏱️ Status — updated 2027-01-01 (UTC)

**Feature:** Native phone studio, stacked on PR #16
(`cursor/board-follow-ups-84ce`). Branch `cursor/mobile-redesign-8170`.
PR #17. Do not merge until Alex reviews.

- Below `lg`, the large-title row holds the view title, a compact board
  chip, and the lead-search icon. There is no separate top bar. A bottom
  tab bar holds Search, Leads, Pipeline, Outreach, and More.
- Phone Leads is a native list: search field, filter sheet, swipe
  Delete / Call / Email, Select mode, and a floating Add button.
- The phone lead card uses a 24px company name, type and stage under it,
  Contacts-style actions, grouped fields, and bottom sheets.
- Phone Pipeline uses one scrolling stage row with an edge fade. Cards
  are full-width rows. Long-press opens Move to stage.
- Phone Outreach shows the queue as a list. A row opens a full-screen
  composer with Skip and Send.
- Dashboard hides open/click rows until tracking exists. Theme lives on
  the More sheet.
- Desktop sidebar, table, kanban, and drawer chrome are unchanged.
- Brand colors stay ink / aurora / amber. Page titles have no subtitles.
  Errors stay toasts.

**Previously in flight:** Maileroo tracking + Contacted substages (PR #15)
and per-board follow-ups (PR #16). Neither is merged.

## How to update this file
Rewrite the **Status** block at end of any session that changes state.
