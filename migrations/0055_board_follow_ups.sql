-- Migration 0055: per-board one-shot follow-ups + RFC Message-ID for threading.
-- Strictly additive. Runtime ensureWave3Schema also ADD COLUMNs if D1 lags.

ALTER TABLE boards ADD COLUMN followup_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE boards ADD COLUMN followup_delay_days INTEGER NOT NULL DEFAULT 6;
ALTER TABLE boards ADD COLUMN followup_template TEXT;
ALTER TABLE boards ADD COLUMN daily_send_cap INTEGER NOT NULL DEFAULT 10;
ALTER TABLE boards ADD COLUMN reply_inbound_seen_at TEXT;

ALTER TABLE outreach ADD COLUMN rfc_message_id TEXT;
