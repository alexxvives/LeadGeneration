-- Migration 0053: Maileroo open/click tracking, signature UTM, interest
-- fields, and per-send deliverability. Strictly additive. Runtime
-- ensureWave3Schema also ADD COLUMNs / CREATE TABLE if production D1 lags.

ALTER TABLE boards ADD COLUMN open_tracking_enabled INTEGER NOT NULL DEFAULT 1;
ALTER TABLE boards ADD COLUMN signature_website_url TEXT;
ALTER TABLE boards ADD COLUMN signature_utm_enabled INTEGER NOT NULL DEFAULT 0;

ALTER TABLE outreach ADD COLUMN first_opened_at TEXT;
ALTER TABLE outreach ADD COLUMN open_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE outreach ADD COLUMN first_clicked_at TEXT;
ALTER TABLE outreach ADD COLUMN click_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE outreach ADD COLUMN last_opened_at TEXT;
ALTER TABLE outreach ADD COLUMN real_open_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE outreach ADD COLUMN last_open_ip TEXT;
ALTER TABLE outreach ADD COLUMN last_open_user_agent TEXT;
ALTER TABLE outreach ADD COLUMN last_open_automatic INTEGER;
ALTER TABLE outreach ADD COLUMN delivered_at TEXT;
ALTER TABLE outreach ADD COLUMN bounce_reason TEXT;
ALTER TABLE outreach ADD COLUMN deferred_at TEXT;
ALTER TABLE outreach ADD COLUMN deferred_reason TEXT;
ALTER TABLE outreach ADD COLUMN complained_at TEXT;

CREATE TABLE IF NOT EXISTS outreach_webhook_events (
  event_id     TEXT PRIMARY KEY,
  outreach_id  TEXT NOT NULL,
  event_type   TEXT NOT NULL,
  received_at  TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS outreach_webhook_events_outreach_idx
  ON outreach_webhook_events (outreach_id);
