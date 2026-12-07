-- Migration 0048: per-profile SMTP mailbox pool (rotation + server-side daily caps).
-- Additive only. Passwords are AES-GCM encrypted (token-crypto), never returned to clients.

CREATE TABLE IF NOT EXISTS smtp_mailboxes (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL,
  profile_id    TEXT NOT NULL,
  from_name     TEXT,
  from_email    TEXT NOT NULL,
  host          TEXT NOT NULL,
  port          INTEGER NOT NULL DEFAULT 465,
  username      TEXT NOT NULL,
  pass_enc      TEXT NOT NULL,
  enabled       INTEGER NOT NULL DEFAULT 1,
  daily_cap     INTEGER NOT NULL DEFAULT 30,
  ramp_start    TEXT,
  ramp_steps    TEXT,
  cap_override  INTEGER,
  last_sent_at  TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS smtp_mailboxes_ws_profile_idx
  ON smtp_mailboxes (workspace_id, profile_id);

-- Sends counted per mailbox per Europe/Madrid calendar day.
CREATE TABLE IF NOT EXISTS smtp_mailbox_daily (
  mailbox_id TEXT NOT NULL,
  day        TEXT NOT NULL,
  count      INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (mailbox_id, day)
);

-- Which mailbox sent each email (follow-ups reuse it).
ALTER TABLE outreach ADD COLUMN mailbox_id TEXT;
ALTER TABLE outreach ADD COLUMN mailbox_email TEXT;
CREATE INDEX IF NOT EXISTS outreach_lead_mailbox_idx
  ON outreach (lead_id, sent_at DESC)
  WHERE mailbox_id IS NOT NULL AND status = 'sent';
