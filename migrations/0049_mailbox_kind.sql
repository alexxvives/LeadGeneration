-- Migration 0049: mailbox pool member kind (smtp | resend).
-- Additive. Existing rows default to smtp. At most one Resend member per profile.

ALTER TABLE smtp_mailboxes ADD COLUMN kind TEXT NOT NULL DEFAULT 'smtp';

CREATE UNIQUE INDEX IF NOT EXISTS smtp_mailboxes_one_resend_idx
  ON smtp_mailboxes (workspace_id, profile_id)
  WHERE kind = 'resend';
