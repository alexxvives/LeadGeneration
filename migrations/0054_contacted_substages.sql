-- Migration 0054: Contacted substages (sent / opened / clicked).
-- Additive. Runtime ensureWave3Schema adds the column if D1 lags.
-- Existing contacted leads are backfilled in the app from stored send,
-- real-open, and click data. The backfill only fills a null step.

ALTER TABLE leads ADD COLUMN contacted_step TEXT;
