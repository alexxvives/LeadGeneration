# Session Handoff — current state & next steps

**Purpose:** the running "where we are" note so a new chat/session can pick up
without re-deriving context. `AGENTS.md` points every agent here. **Read this
first, and update the top block at the end of any session that changes state.**

> Keep it short. This is a pointer to truth (code + `docs/`), not a second copy
> of it. Durable decisions still live in `docs/decisions/` (ADRs + LEARNINGS).

---

## ⏱️ Status — updated 2026-12-08 (Europe/Madrid)

**Feature:** "Buscar emails" — non-AI email finder for New leads with a website and no email.
- Code: `src/lib/email-finder/{ssrf,extract,crawl,batch}.ts`; API `POST /api/boards/:id/find-emails?limit=N` (session, or `Authorization: Bearer <EMAIL_FINDER_TOKEN>` for routines; token file on the box: `/home/box/secrets/hermes_email_finder_token`).
- UI: "Buscar emails" button on the Leads view (desktop title row next to Export Excel; phone toolbar icon), loops batches of 25 with Stop.
- Marker `customFields.__email_finder` = JSON `{status, at, source}`; statuses found / no_email / skipped_social / skipped_prior_send / unreachable; retried after 30 days.
- Skips leads with a sent/sending outreach row or an "Email sent" note, and social/marketplace hosts (incl. topdoctors, doctoralia).
- Found → `draftOutreach` (board profile language). Never sends.

## How to update this file
Rewrite the **Status** block at end of any session that changes state.
