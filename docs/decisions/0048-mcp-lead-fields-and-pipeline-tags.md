# 0048. MCP lead fields, email-thread metadata, and pipeline card tags

- Status: accepted
- Date: 2026-12-31

## Context

Agents (including LUMIA) manage leads over `/api/mcp`. `create_lead` /
`update_lead` ignored About, substages, and contact methods even though the
studio drawer edits them. Pipeline cards also needed compact origin / country /
owner / next-action tags. Email-thread upkeep needs a URL, last-email date, and
summary on each lead.

## Decision

- Reuse existing columns where they exist: `about_blurb`, `conversation_step`,
  `contact_method`, `tags`, `company_type`, and the soonest pending follow-up
  as next action + due date (`YYYY-MM-DD`).
- Add nullable lead columns: `country`, `lead_source`, `owner_name`,
  `email_thread_url`, `last_email_at`, `last_email_summary` (migration 0051 +
  runtime `ensureWave3Schema`). No backfill of live rows.
- MCP create/update/bulk write those fields through `updateLeadCrm`, with the
  same validation as the studio PATCH. `get_lead_schema` and `get_board`
  publish allowed stages, substages, sources, and owners.
- Pipeline cards show compact tags and omit empty values. Country flags fall
  back to a country parsed from `location` when `country` is empty.

## Alternatives considered

- Store extras in `customFields` — rejected; cards, MCP, and validation need
  first-class fields.
- Dedicated next-action columns — rejected; follow-ups already drive Calendar
  and pipeline chips.

## Consequences

Agents can fully manage a lead without the UI. Existing production rows stay
unchanged until someone sets the new fields. Send gating (`email:send`) is
unchanged.
