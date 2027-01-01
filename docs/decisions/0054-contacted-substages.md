# 0054. Contacted substages from Maileroo opens and clicks

- Status: accepted
- Date: 2027-01-01

## Context

In Conversation already splits into substages behind a header toggle.
Contacted was one column, even on Maileroo boards that record real opens
and clicks. Alex asked for the same toggle, with sent, opened, and clicked.

## Decision

- Tracking boards (Maileroo, and **Track opens and clicks** left on) show a
  **Contacted** focus beside Stages and In conversation. The three columns
  are Sent, Opened, and Clicked. Header click-to-widen still applies.
- Other boards keep a single Contacted column. Leads are not parked in Sent.
- A send lands the lead in Sent. The first real open moves Sent to Opened.
  The first click moves Sent or Opened to Clicked. Apple, proxy, and
  10-second prefetch opens do not count. The step never moves backwards.
- A manual drag sets the step. Backfill on the first request after deploy
  fills only a null `contacted_step`, so that drag stays until a later
  tracking event moves the lead forward. A workspace with no tracking board
  yet is left unmarked, so enabling Maileroo tracking later still backfills.
- MCP `substage` accepts `sent | opened | clicked` when the stage is
  `contacted`, and the existing in-conversation steps otherwise.

## Consequences

Migration **0054** adds `leads.contacted_step`. Runtime `ensureWave3Schema`
adds the column if D1 lags. Outreach no longer shows the open/click sort
filters; Leads and MCP `list_leads` still do.
