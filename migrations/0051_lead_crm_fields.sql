-- Migration 0051: lead country / source / owner + email-thread fields.
-- Strictly additive. Runtime ensureWave3Schema also ADD COLUMNs if missing.
-- Existing rows stay NULL; no backfill of live lead data.

ALTER TABLE leads ADD COLUMN country TEXT;
ALTER TABLE leads ADD COLUMN lead_source TEXT;
ALTER TABLE leads ADD COLUMN owner_name TEXT;
ALTER TABLE leads ADD COLUMN email_thread_url TEXT;
ALTER TABLE leads ADD COLUMN last_email_at TEXT;
ALTER TABLE leads ADD COLUMN last_email_summary TEXT;
