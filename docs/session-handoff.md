# Session Handoff — current state & next steps

**Purpose:** the running "where we are" note so a new chat/session can pick up
without re-deriving context. `AGENTS.md` points every agent here. **Read this
first, and update the top block at the end of any session that changes state.**

> Keep it short. This is a pointer to truth (code + `docs/`), not a second copy
> of it. Durable decisions still live in `docs/decisions/` (ADRs + LEARNINGS).

---

## ⏱️ Status — updated 2026-12-31 (Europe/Madrid)

**Feature:** MCP lead fields, email-thread metadata, pipeline card tags.
Branch `cursor/mcp-lead-fields-pipeline-tags-3d6a`.

- MCP create/update/bulk now write every studio-editable lead field,
  including About, substages, contact methods, tags, next action, country,
  source, and owner. `get_lead_schema` lists allowed values.
- Leads store email-thread URL, last-email date (`YYYY-MM-DD`), and a short
  summary. Drawer shows the URL as a new-tab link.
- Pipeline cards show compact wrapping tags (source, flag, type, owner, days
  since contact, next action; overdue is rose). Empty tags are omitted.
- Migration 0051 is additive. Runtime `ensureWave3Schema` adds the columns
  if production D1 lags. Send / `email:send` unchanged.

**Previously shipped:** Opt-in MCP email send (PR #12). Settings MCP tab
cleanup (PR #11). Stateless MCP server (PR #10).

## How to update this file
Rewrite the **Status** block at end of any session that changes state.
