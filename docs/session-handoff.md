# Session Handoff — current state & next steps

**Purpose:** the running "where we are" note so a new chat/session can pick up
without re-deriving context. `AGENTS.md` points every agent here. **Read this
first, and update the top block at the end of any session that changes state.**

> Keep it short. This is a pointer to truth (code + `docs/`), not a second copy
> of it. Durable decisions still live in `docs/decisions/` (ADRs + LEARNINGS).

---

## ⏱️ Status — updated 2027-01-01 (UTC)

**Feature:** Maileroo tracking plus Contacted substages.
Branch `cursor/maileroo-open-tracking-84ce`, rebased onto master `045a856`
(PR #14). PR [#15](https://github.com/alexxvives/LeadGeneration/pull/15)
stays open. Do not merge until Alex reviews.

- Outreach is back to the previous queue. Phone stays on the rows. Leads
  filters and MCP `list_leads` (`min_opens`, `min_clicks`, `real_opens_only`,
  `sort`) stay.
- Lead drawer no longer shows Source, Owner, Last email date, Last email
  summary, From, Country, Tags, or the thread-link override. The website
  open control is an icon inside the website field. **Open conversation**
  is a header mail icon, shown only when a thread exists. Close is a round
  button on the popup corner. DB columns and MCP fields are unchanged.
- Maileroo boards with tracking on get a **Contacted** pipeline focus:
  Sent, Opened, Clicked. Other boards keep one Contacted column.
- A real open moves Sent → Opened. A click moves to Clicked. Automatic
  opens do not. Steps never move backwards. Backfill fills only a null step.
- Migration **0054**. Runtime `ensureWave3Schema` adds `contacted_step` if
  D1 lags. The backfill runs on the first request after deploy and has not
  been run against production. A workspace with no tracking board yet is
  left unmarked so enabling tracking later still backfills.

**Previously shipped:** Pipeline zoom, duplicate warnings, ranked search, and
mobile drag (PR #14, master `045a856`).

## How to update this file
Rewrite the **Status** block at end of any session that changes state.
