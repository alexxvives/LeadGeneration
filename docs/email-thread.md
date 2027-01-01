# Email thread fields

The lead drawer **Email thread** section fills itself from Hermes send and
webhook data.

- After a send: last email date is the send day, summary is `Sent: <subject>`.
- After a reply: summary is `Replied: <subject or first words>`.
- Delivered, opened, clicked, deferred, bounced, and complained update the
  summary only when that event is more informative. An open never replaces a
  reply. A bounce looks like `Bounced: <reason>`.
- **Open conversation** points at Hermes:
  `/app?view=conversations&board=<boardId>&lead=<leadId>`.
  Maileroo has no webmail URL. The drawer shows a mail icon in the header,
  tooltip **Open conversation**, only when a thread exists. A custom thread
  URL can still be set with MCP `update_lead`.
- MCP `update_lead` (`email_thread_url`, `last_email_at`,
  `last_email_summary`) wins until the next real send, reply, or webhook event.

## Backfill

Existing sends, including the Relify rows already stored, are filled by
`backfillLeadEmailThreads`. It is idempotent and only writes empty fields or
summaries that already start with `Sent:`, `Replied:`, `Delivered:`, `Opened:`,
`Clicked:`, `Deferred:`, `Bounced:`, or `Complained:`.

It runs automatically on the first studio request and on MCP auth after this
change is deployed. It has not been run against production from this branch.

Local demo only:

```bash
node --experimental-strip-types scripts/backfill-email-thread.ts
```
