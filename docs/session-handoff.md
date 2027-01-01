# Session Handoff — current state & next steps

**Purpose:** the running "where we are" note so a new chat/session can pick up
without re-deriving context. `AGENTS.md` points every agent here. **Read this
first, and update the top block at the end of any session that changes state.**

> Keep it short. This is a pointer to truth (code + `docs/`), not a second copy
> of it. Durable decisions still live in `docs/decisions/` (ADRs + LEARNINGS).

---

## ⏱️ Status — updated 2027-01-01 (UTC)

**Feature:** Maileroo open/click tracking, per-lead signature UTMs, interest
filters, and board deliverability.
Branch `cursor/maileroo-open-tracking-84ce`. PR
[#15](https://github.com/alexxvives/LeadGeneration/pull/15); do not merge until
Alex reviews.

- Maileroo sends pass `tracking` from per-board `openTrackingEnabled`
  (default on). Settings → Sending can turn it off.
- Webhook maps delivered / opened / clicked / bounce / deferred / complaint
  / reply, verifies HMAC `x-maileroo-signature`, and ignores duplicate
  `event_id`s. Bounce SMTP reason is stored per send.
- Per-board signature website + UTM switch. HTML wraps the visible host;
  plain text stays unchanged.
- Leads and Outreach can sort/filter by opens, clicks, last opened, and
  real opens. Phone is shown on those rows. MCP `list_leads` accepts
  `min_opens`, `min_clicks`, `real_opens_only`, `sort`.
- Dashboard and MCP `get_board_metrics` show delivered, bounced, deferred,
  complaints, and delivery rate.
- Migration **0053** is additive. Runtime `ensureWave3Schema` adds columns
  if production D1 lags. Rebased onto master `045a856` (PR #14).
- **Prod blocker:** live Maileroo webhook returns 503 because
  `MAILEROO_WEBHOOK_SECRET` is unset. Alex must set it and configure the
  Maileroo dashboard — [`docs/maileroo-open-tracking.md`](maileroo-open-tracking.md).
  Same doc covers Google Postmaster TXT verification for `itsrelify.com`.
- Send / `email:send` unchanged. No unsubscribe line. No reply classification
  or automatic follow-ups.
- Validation and delivery errors on Outreach, Leads, the lead drawer,
  Dashboard, and Settings → Sending toast instead of inline text.
- Email thread fields fill from sends and webhooks. **Open conversation**
  deep-links to `/app?view=conversations&lead=…`. Backfill is idempotent and
  runs on the first request after deploy — [`docs/email-thread.md`](email-thread.md).
  It has not been run against production.

**Previously shipped:** Pipeline zoom, duplicate warnings, ranked search, and
mobile drag (PR #14, master `045a856`). MCP lead fields + pipeline tags (PR #13).
Opt-in MCP email send (PR #12).

## How to update this file
Rewrite the **Status** block at end of any session that changes state.
