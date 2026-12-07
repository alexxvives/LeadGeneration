# Session Handoff — current state & next steps

**Purpose:** the running "where we are" note so a new chat/session can pick up
without re-deriving context. `AGENTS.md` points every agent here. **Read this
first, and update the top block at the end of any session that changes state.**

> Keep it short. This is a pointer to truth (code + `docs/`), not a second copy
> of it. Durable decisions still live in `docs/decisions/` (ADRs + LEARNINGS).

---

## ⏱️ Status — updated 2026-12-07 (Europe/Madrid)

**Live:** https://leadgeneration.alexxvives.workers.dev  
**Version:** `b03f89b8-252e-44d1-9176-386532155081`  
**Rollback:** `2673a020-e0d9-47a0-bbaa-1398b1db9d7b`  
**Commit:** `84ab0c3`  
**Migrations:** `0049_mailbox_kind` applied remote. LUMIA profile `op_imztg7md` has a Resend pool member (`mbx_op_imztg7md_resend`, cap 25, enabled). Reply-To set to `info@itslumia.com` (was empty).

### This pass
- Resend can sit in the mailbox pool alongside SMTP so LUMIA keeps ~25/day via Resend while Zoho warms up.
- AKADEMO has no pool (unchanged).

### Next
1. Alex adds Zoho SMTP mailboxes in Settings → Sending → Mailbox pool (LUMIA profile) when the inboxes exist.
2. Browser-check the Resend pool card and outreach cap hint.

---

## How to update this file
Rewrite the **Status** block at end of any session that changes state.
