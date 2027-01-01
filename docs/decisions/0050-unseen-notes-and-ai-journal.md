# 0050. Unseen notes and AI-authored MCP journal lines

- Status: accepted
- Date: 2027-01-01

## Context

Agents write notes through MCP and Alex misses them on the pipeline. Cards
also painted an amber border and a pulsing amber dot on every Contacted lead
that had no contact method, which read as a default highlight.

## Decision

- Drop the “no contact method” border and dot. Replied leads keep the sky
  treatment. The unresponsive rose clock is also removed from pipeline cards.
- A journal note is unseen when its `createdAt` is newer than that user’s
  `lead_note_seen.last_seen_at` and the note was not written by that user.
  The card shows a small rose dot at the top-right, half outside the card.
  Opening the lead drawer marks the notes seen for the current user and
  accents those notes with a left border for that open.
- New MCP journal notes, follow-ups, and tasks are stored with an `AI:`
  prefix (skipped when the text already starts with `AI:`) and author
  `AI (<API key name>)`. Existing rows are left alone. `lead.notes` from
  MCP also appends that journal line.

## Alternatives considered

- Hide the counter when a lead has no note — rejected earlier; created date
  remains the days-counter fallback.
- One shared seen flag for the workspace — rejected; Alex and Ona share a
  login today, but the row is per user so a later account split still works.
- Client-only localStorage for seen state — rejected; a second browser would
  keep showing notes already opened.

## Consequences

- Migration `0052_lead_note_seen` is additive. JsonStore keeps the same rows
  in `leadNoteSeen`.
- Demo identity is user id `local`. MCP callers are `apikey_<key id>`, so
  their own writes are unseen for the human.
