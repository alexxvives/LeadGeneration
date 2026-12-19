# Session Handoff — current state & next steps

**Purpose:** the running "where we are" note so a new chat/session can pick up
without re-deriving context. `AGENTS.md` points every agent here. **Read this
first, and update the top block at the end of any session that changes state.**

> Keep it short. This is a pointer to truth (code + `docs/`), not a second copy
> of it. Durable decisions still live in `docs/decisions/` (ADRs + LEARNINGS).

---

## ⏱️ Status — updated 2026-12-19 (Europe/Madrid)

**Feature:** Wave 1 platform overhaul (Settings + audit fixes). Branch
`cursor/wave1-platform-overhaul-b16c`. **Do not deploy** until the PR is reviewed.

- Settings pitch edits no longer reload Sending identity on every autosave.
- Test Send renders the active profile pitch with sample/board lead placeholders.
- SMTP `data-end` timeouts persist `uncertain` and are never auto-reclaimed (ADR 0042).
- BYO SMTP pool sends skip the monthly Resend `sendsUsedThisMonth` meter.
- Pitch HTML sanitizer is an allowlist tokenizer on Workers (no regex fallback).
- `ai/fetch-page.ts` uses `safeFetchHtml` (SSRF + byte cap).
- Resend webhooks: constant-time Svix, display-name `from`, untagged BYO inbound.
- Provider secrets sealed `enc:v1:` at rest; plaintext D1 rows still readable.
- Account wipe deletes mailbox pool + idempotency keys; DELETE `/api/account` clears session cookies.
- Daily verify window uses Europe/Madrid midnight. CI runs `npm test`.

**Still true:** "Buscar emails" finder (`POST /api/boards/:id/find-emails`).
Optional `EMAIL_FINDER_WORKSPACE_ID` scopes the routine token.

## How to update this file
Rewrite the **Status** block at end of any session that changes state.
