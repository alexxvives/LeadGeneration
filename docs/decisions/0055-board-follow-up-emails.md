# 0055. Per-board one-shot follow-up emails

- Status: accepted
- Date: 2027-01-01

## Context

Alex approved automatic follow-up emails: one nudge per lead, in the
same thread, sharing the daily send cap. Hermes already drafts optional
profile sequences, but Relify replies never reach the app (Hostinger MX,
Maileroo send-only). Constitution Art. I.1 still requires a per-lead
Send click or MCP `email:send`.

## Decision

- Per-board toggle, off by default. Delay 5–7 days (default 6). Body is
  a 2–3 line board template.
- After the first human send, Hermes drafts one follow-up. Drain/cron
  still skips `sequence_step > 0`. A human Send or MCP `send_lead_email`
  is required.
- Follow-ups reuse `sendApprovedOutreach`, mailbox rotation, and warm-up
  caps. Due follow-ups reserve daily slots so new leads cannot fill the
  whole cap. Relify has no mailbox pool, so the board daily cap
  (default 10) is the hard limit while follow-ups are on.
- Follow-ups send as `Re: <original subject>` with `In-Reply-To` and
  `References` set to the stored RFC Message-ID. Tracking, signature
  UTMs, links, and unsubscribe lines stay off.
- Follow-ups refuse to turn on until reply detection has recorded an
  inbound reply for that board. Maileroo inbound routing is handled on
  `/api/webhooks/maileroo` via `validation_url`. SMTP stays blocked
  (no IMAP).
- Due follow-ups sit in the normal Outreach queue with a Follow-up tag.
  They still use the shared daily cap and a manual Send. MCP
  `list_due_followups` stays.

## Alternatives considered

- Unattended cron send of due follow-ups — rejected; current drain only
  sends rows a human already queued, and sequences still need Send.
- IMAP polling of Hostinger — rejected; Hermes has no IMAP support and
  Maileroo Easy does not store mailbox passwords.
- Move apex MX to Maileroo — rejected; that would take `info@` off
  Hostinger.

## Consequences

Alex must forward a copy of replies into Maileroo or Resend inbound
before enabling follow-ups. See `docs/reply-detection.md`. Profile
sequences stay available when the board toggle is off.
