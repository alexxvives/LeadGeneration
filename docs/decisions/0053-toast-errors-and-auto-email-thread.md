# 0053. Toast-only errors and automatic email-thread fields

- Status: accepted
- Date: 2027-01-01

## Context

Outreach, the lead drawer, Dashboard, Leads, and Settings → Sending showed
validation and delivery errors as inline rose text. The drawer Email thread
fields (`email_thread_url`, `last_email_at`, `last_email_summary`) were manual,
even after Hermes had already stored the send.

## Decision

- Validation, error, and status messages on those screens go to the existing
  toast system. An invalid field may keep a red border.
- Hermes writes the email-thread fields from sends and provider events.
  The drawer shows a header mail icon, tooltip **Open conversation**, only
  when a thread exists. Maileroo has no webmail. The drawer no longer offers
  a manual override; MCP `update_lead` can still set `email_thread_url`.
- A manual drawer or MCP value wins until the next real event.
- Existing sends are backfilled idempotently on the first request after deploy.
  Empty fields and earlier automatic summaries can be filled. Manual text stays.

## Alternatives considered

- Keep inline errors and add toasts as well. Rejected: Alex asked for toasts only.
- Store a Hostinger or Maileroo webmail URL. Rejected: Maileroo has no webmail,
  and Relify replies currently live outside Hermes.
- Overwrite every thread field on backfill. Rejected: manual MCP notes must survive.

## Consequences

- Opening a bounced lead toasts the bounce reason instead of printing it in the drawer.
- Production backfill waits for deploy. This branch does not rewrite live Relify rows.
