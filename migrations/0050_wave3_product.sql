-- Migration 0050: Wave 3 product upgrades.
-- Strictly additive. Safe to re-run via runtime ensureWave3Schema (CREATE IF NOT EXISTS
-- + guarded ALTER). Existing lodestar-prod rows keep working with NULL/default values.

-- Mailbox circuit breaker (SMTP pool).
ALTER TABLE smtp_mailboxes ADD COLUMN consecutive_errors INTEGER NOT NULL DEFAULT 0;
ALTER TABLE smtp_mailboxes ADD COLUMN paused_until TEXT;
ALTER TABLE smtp_mailboxes ADD COLUMN last_error TEXT;

-- Queued / threaded outreach.
ALTER TABLE outreach ADD COLUMN scheduled_for TEXT;
ALTER TABLE outreach ADD COLUMN sequence_step INTEGER NOT NULL DEFAULT 0;
ALTER TABLE outreach ADD COLUMN in_reply_to TEXT;
ALTER TABLE outreach ADD COLUMN references_header TEXT;
ALTER TABLE outreach ADD COLUMN message_id TEXT;
CREATE INDEX IF NOT EXISTS outreach_scheduled_idx
  ON outreach (scheduled_for)
  WHERE scheduled_for IS NOT NULL AND status IN ('draft', 'approved', 'failed');

-- Workspace agent API keys (hashed; email:send is never a valid scope).
CREATE TABLE IF NOT EXISTS workspace_api_keys (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL,
  name          TEXT NOT NULL,
  prefix        TEXT NOT NULL,
  key_hash      TEXT NOT NULL,
  scopes_json   TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  last_used_at  TEXT,
  revoked_at    TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS workspace_api_keys_hash_idx
  ON workspace_api_keys (key_hash);
CREATE INDEX IF NOT EXISTS workspace_api_keys_ws_idx
  ON workspace_api_keys (workspace_id);
