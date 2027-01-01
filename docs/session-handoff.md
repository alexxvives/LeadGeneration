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

- Below `lg`, a bottom tab bar holds Search, Leads, Pipeline, Outreach, and
  More. More is a grouped list. Demo and signed-in sessions do not show
  Guest / Sign in.
- Phone Leads is a native list: large title, search field, filter sheet,
  swipe Delete / Call / Email, Select mode, and a floating Add button.
  Export lives in the filter sheet.
- The phone lead card uses Contacts-style actions, grouped fields, and
  bottom sheets for Stage and Reached via. Notes is a timeline with a
  sticky composer.
- Phone Pipeline uses one scrolling stage row. Empty stages show an icon
  and one line. Long-press opens Move to stage.
- Phone Outreach shows the queue as a list. A row opens a full-screen
  composer with Skip and Send.
- Desktop sidebar, table, kanban, and drawer chrome are unchanged.
- Brand colors stay ink / aurora / amber. Page titles have no subtitles.
  Errors stay toasts.

**Previously in flight:** Maileroo tracking + Contacted substages (PR #15)
and per-board follow-ups (PR #16). Neither is merged.

## How to update this file
Rewrite the **Status** block at end of any session that changes state.
