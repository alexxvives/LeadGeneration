# Session Handoff — current state & next steps

**Purpose:** the running "where we are" note so a new chat/session can pick up
without re-deriving context. `AGENTS.md` points every agent here. **Read this
first, and update the top block at the end of any session that changes state.**

> Keep it short. This is a pointer to truth (code + `docs/`), not a second copy
> of it. Durable decisions still live in `docs/decisions/` (ADRs + LEARNINGS).

---

## ⏱️ Status — updated 2027-01-01 (UTC)

**Feature:** Per-board one-shot follow-up emails.
Branch `cursor/board-follow-ups-84ce`, based on PR
[#15](https://github.com/alexxvives/LeadGeneration/pull/15)
(`cursor/maileroo-open-tracking-84ce`). Separate PR; do not merge until Alex
reviews.

- Toggle off by default. Delay 5–7 days (default 6). One follow-up per lead.
- Same thread: `Re: <original subject>`, `In-Reply-To` / `References` from the
  stored RFC Message-ID. No tracking, UTM, links, or unsubscribe line.
- Follow-ups share the daily cap with new leads. Due follow-ups reserve slots.
  Relify has no mailbox pool, so the board daily cap (default 10) applies while
  follow-ups are on.
- Sending stays human: studio Send or MCP `send_lead_email` with `email:send`.
  Cron drain still skips follow-up drafts.
- Due follow-ups appear in the normal Outreach queue with a Follow-up tag.
  They still share the daily cap. MCP `list_due_followups` stays.
- Follow-ups refuse to turn on until Hermes has recorded an inbound reply for
  that board. Setup: [`docs/reply-detection.md`](reply-detection.md).
- MCP: `list_due_followups`; `get_board` / `update_board` expose
  `followup_enabled`, `followup_delay_days`, `followup_template`.
- Migration **0055**. Runtime `ensureWave3Schema` adds columns if D1 lags.
- Base PR #15: Outreach has no open/click filters; Contacted substages apply
  on Maileroo boards with tracking on. The lead drawer no longer shows From,
  the Pipeline section, or the thread-link override. The website open control
  is an icon inside the website field. **Open conversation** is a header mail
  icon, shown only when a thread exists. Close is a round button on the popup
  corner.

**Previously shipped:** Contacted substages and Maileroo tracking (PR #15, not
merged). Pipeline zoom and ranked search (PR #14, master `045a856`).

## How to update this file
Rewrite the **Status** block at end of any session that changes state.
