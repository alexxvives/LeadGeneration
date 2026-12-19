# 0042. Encrypt BYO provider secrets at rest; never auto-retry uncertain SMTP sends

- Status: accepted
- Date: 2026-12-19

## Context

Workspace Resend / Maileroo / SMTP credentials lived in plaintext D1 columns,
unlike mailbox-pool passwords (`smtp_mailboxes.pass_enc`). Separately, an SMTP
timeout after `DATA` could mark outreach `failed`, and `claimOutreachForSend`
would reclaim that row — a double-send risk. An outer 45s SMTP timeout also
reported `phase='connect'`, losing `maybeDelivered`.

## Decision

1. Seal `resend_api_key`, `resend_webhook_secret`, `maileroo_api_key`,
   `smtp_pass`, and `profile_send_settings_json` on write with
   `enc:v1:` + AES-256-GCM (`token-crypto.ts`, keyed from `AUTH_SECRET`).
   Reads accept legacy plaintext so a rolling deploy needs no destructive
   migration.
2. Persist outreach `status='uncertain'` when the provider may already have
   accepted the message. `claimOutreachForSend` never reclaims `uncertain`.
3. SMTP timeouts keep the live phase so `data-end` still sets `maybeDelivered`.

## Alternatives considered

- **One-shot D1 rewrite of every secret.** Rejected: downtime risk and a
  failed decrypt would lock workspaces out of sending.
- **Keep retrying `failed` after ambiguous SMTP.** Rejected: duplicate cold
  email is worse than asking a human to inspect the mailbox.
- **New D1 column `delivery_uncertain`.** Rejected: a status value is enough
  and stays additive at the type layer (SQLite stores status as TEXT).

## Consequences

- `AUTH_SECRET` rotation without re-encrypting rows makes sealed secrets
  unreadable; the user re-enters keys in Settings (same as OAuth tokens).
- UI treats `uncertain` like a non-sendable error until a human resolves it.
- No new migration is required for Wave 1.
