# 0044. Wave 3 product architecture for multi-venture outreach

- Status: accepted
- Date: 2026-12-19
- Amends: [0029](0029-draft-is-ready-no-approve.md)
- Amended by: [0047](0047-stateless-mcp-server.md) (`email:send` is now opt-in)

## Context

LUMIA, AKADEMO, and Relify run several Spain segments from one workspace.
Wave 1 and Wave 2 hardened send security and studio chrome. The remaining
gaps were product-native: one template per language, import/search loading
every lead to dedupe, no mailbox pause after repeated SMTP failures, and no
scoped agent keys.

## Decision

- Outreach profiles may override subject/pitch and follow-up steps per
  `companyType`. Missing keys fall back to the language template.
- Placeholders add `{segment}`, `{city}`, and `{website_domain}`.
- Import/search dedupe by normalized company, website domain, and primary
  email. Directory hosts (Booksy, Instagram, …) and free-mail domains are
  not used as domain keys.
- Follow-up sequences auto-draft after a human first send. Each follow-up
  still needs its own Send click (Art. I.1 / ADR 0029). Drain of
  `scheduled_for` only sends first-touch rows a human already queued.
- SMTP pool mailboxes pause after 3 consecutive failures; Settings can
  unpause.
- Workspace API keys are SHA-256 hashed. Allowed scopes: `leads:read`,
  `leads:write`, `boards:read`, `enrich:run`, `metrics:read`. `email:send`
  is permanently rejected.
- D1 changes are additive. Runtime `ensureWave3Schema` applies the same
  columns/tables if production has not run migration 0050 yet.

## Alternatives considered

- Auto-send follow-ups on the delay date — rejected; violates HITL send.
- Load the full workspace on every import — rejected; HYG-4.
- Grant API keys a send scope behind a flag — rejected; send stays a human
  click.

## Consequences

- `POST /api/outreach/drain-scheduled` needs `CRON_DRAIN_TOKEN` or an admin
  session.
- Existing `lodestar-prod` starts without a downtime migration window.
