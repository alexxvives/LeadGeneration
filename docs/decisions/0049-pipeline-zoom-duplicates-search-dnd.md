# 0049. Pipeline column zoom, duplicate warnings, ranked lead search, and mobile drag

- Status: accepted
- Date: 2026-12-31

## Context

Alex asked for four pipeline UX changes without a visual redesign: expand one
stage or conversation-step column, warn on likely duplicate leads, make studio
search usable on ~10k rows, and confirm drag-and-drop on desktop and phone.
Agents also need the same duplicate check so they do not create copies.

## Decision

- Column zoom is a local Pipeline layout toggle. Clicking a stage or
  conversation-step header widens that column by about 25%; clicking again
  restores it. Other columns keep a minimum width so headers stay readable,
  and the board scrolls sideways instead of squeezing. The In Conversation
  focus toggle stays. Conversation column headers use short labels
  (*Pre-demo*, *Post-demo*) so the two evaluating steps stay distinct.
- Pipeline cards put the country flag inline, directly after the title.
  Under the title, a small business-type chip sits on the left and a
  days counter sits on the right. The counter is days since the last inbound
  reply (`Reply received`). With no reply it falls back to the first outreach
  send, then the lead created date. It turns red after 10 days. The card does
  not show source, owner, next action, follow-up, task, or contact-method
  chips. MCP fields from ADR 0048 are unchanged.
- **Add lead** opens a draft form. The row is created only on Save. Cancel
  discards it. The duplicate warning runs on that form.
- Opening the first-visit tour does not rewrite a deep link, so
  `/app?view=pipeline&board=<id>` still opens Pipeline.
- Duplicate detection is advisory. Match email, normalized phone (last 9 digits,
  min 8), website/domain, or an accent-insensitive similar company name, scoped
  to the workspace and optional board. The drawer shows a non-blocking warning
  with a link to the existing lead. MCP adds read-only `find_duplicate_leads`
  and returns `duplicateWarnings` from `create_lead`, `bulk_create_leads`, and
  `update_lead`. Nothing is auto-merged or deleted. Existing import skip/merge
  for exact company, domain, or primary email stays.
- Studio search ranks company, contact, email, phone, and website with accent
  folding and bounded edit distance. `/api/leads/search` ranks the workspace
  list so a paged board can still find unloaded leads. A result opens that lead.
- Phone Pipeline cards are draggable after a short hold. Stage and conversation
  tabs are drop targets. Collision uses the pointer so a card can land on a
  small tab. Hidden desktop columns and hidden phone tabs are disabled as drop
  targets so they cannot steal the drop.

## Alternatives considered

- Auto-merge duplicates — rejected; the request is warn and let the user save.
- Client-only search over the loaded page — rejected; 10k boards are paged.
- Keep rectangle collision for phone tabs — rejected; a large card often never
  intersects a small tab even when the finger is on it.

## Consequences

Search and duplicate checks scan the workspace lead list in memory. That is
fine around 10k rows and should be revisited if boards grow far past that.
Phone drag needs the target tab on screen; the tab strip still scrolls.
