# 0052. Per-lead signature UTMs, interest filters, and board deliverability

- Status: accepted
- Date: 2027-01-01

## Context

Alex approved three follow-ups on Maileroo tracking: identify which lead
clicked a Relify signature link, build a call list from real opens, and
see bounce reasons plus delivery health per board. Unsubscribe lines and
reply classification stay out of scope.

## Decision

- Per-board `signatureWebsiteUrl` + `signatureUtmEnabled` (default off).
  HTML sends wrap the visible host after sanitization. Plain-text bodies
  stay unchanged so wrapping does not change.
- Store Maileroo open IP / user-agent only when present. Classify
  automatic opens conservatively (Google Image Proxy UA, Apple `17/8`,
  open within 10s of delivery). Expose interest sort/filter in Leads,
  and MCP `list_leads`. Outreach no longer shows those filters.
- Store bounce / deferred reasons and complaint time. Dashboard and
  `get_board_metrics` show delivered, bounced, deferred, complaints, and
  delivery rate (delivered ÷ sent).

## Alternatives considered

- Hardcode Relify UTMs — rejected; other boards need the same switch.
- Rewrite plain-text hosts to the long UTM URL — rejected; visible text
  and wrapping would change.
- Treat missing IP/UA as automatic — rejected; too aggressive for a call
  list.

## Consequences

Alex must turn on the Relify signature UTM setting after deploy. Postmaster
setup for `itsrelify.com` is in `docs/maileroo-open-tracking.md`.
