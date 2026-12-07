# Session Handoff — current state & next steps

**Purpose:** the running "where we are" note so a new chat/session can pick up
without re-deriving context. `AGENTS.md` points every agent here. **Read this
first, and update the top block at the end of any session that changes state.**

> Keep it short. This is a pointer to truth (code + `docs/`), not a second copy
> of it. Durable decisions still live in `docs/decisions/` (ADRs + LEARNINGS).

---

## ⏱️ Status — updated 2026-12-07 (Europe/Madrid)

**Live:** https://leadgeneration.alexxvives.workers.dev  
**Version:** `2673a020-e0d9-47a0-bbaa-1398b1db9d7b`  
**Rollback:** `c853d6d3-3a29-4b73-82aa-b7d9150b51de`  
**Commit:** `9fbca81`  
**Migrations:** `0048_smtp_mailbox_pool` applied remote (additive). smtp_mailboxes is empty — LUMIA still on Resend.

### This pass
- Per-profile SMTP mailbox pool (Zoho `smtp.zoho.eu:465`): rotation, Madrid-day caps, optional 5/10/20/30 ramp, Settings UI, outreach remaining-capacity hint.
- No mailboxes configured. AKADEMO unchanged (Resend).

### Next
1. Alex adds LUMIA mailboxes in Settings → Sending → Mailbox pool (LUMIA profile) when Zoho inboxes exist.
2. Confirm Reply-To is `info@itslumia.com` on that profile before the first pool send.
3. Browser-check the new Settings panel and outreach cap hint.

---

## How to update this file
Rewrite the **Status** block at end of any session that changes state.
