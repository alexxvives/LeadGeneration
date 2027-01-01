-- Migration 0052: per-user last-seen time for lead notes.
-- Additive. Existing leads stay unseen until that user opens the drawer.

CREATE TABLE IF NOT EXISTS lead_note_seen (
  workspace_id TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  lead_id      TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  PRIMARY KEY (user_id, lead_id)
);

CREATE INDEX IF NOT EXISTS lead_note_seen_lead_idx
  ON lead_note_seen (workspace_id, lead_id);
