# 0051. Maileroo open and click tracking

- Status: accepted
- Date: 2027-01-01

## Context

Alex wants Relify open rates. Maileroo can emit `opened` / `clicked` /
`delivered`. Hermes ignored those events, did not send `tracking` on the
API, mapped `delivered` to `sent`, and production rejects Maileroo webhooks
with 503 because `MAILEROO_WEBHOOK_SECRET` is unset. Tracking pixels can
hurt cold-email deliverability, so boards need an off switch.

## Decision

- Send Maileroo `tracking` from a per-board `openTrackingEnabled` flag
  (default on).
- Store `firstOpenedAt`, `openCount`, `firstClickedAt`, `clickCount` on
  outreach. Map delivered / bounce / deferred / reply. Complaints are
  stored separately (`complainedAt`). Deduplicate on Maileroo `event_id`.
- Verify HMAC `x-maileroo-signature`; keep the legacy shared-secret headers.
- Open rate = unique opens ÷ delivered when delivery data exists, else ÷
  sent. Resend / SMTP show not tracked, not 0%.

## Alternatives considered

- Always-on tracking with no board toggle — rejected; pixels affect
  deliverability.
- Poll Maileroo for historical opens — rejected; out of scope and would
  rewrite live send rows.
- Treat Resend opens as 0% — rejected; Resend is not wired for opens.

## Consequences

Alex must set `MAILEROO_WEBHOOK_SECRET` and point the Maileroo webhook at
`/api/webhooks/maileroo`. Existing Relify rows stay `sent` until a new
event arrives. See `docs/maileroo-open-tracking.md`.
