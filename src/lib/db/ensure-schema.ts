/**
 * Runtime additive schema for Wave 3. Production D1 may lag wrangler migrations;
 * every statement is idempotent so the Worker can start on lodestar-prod with
 * zero downtime. JsonStore does not use this — it normalizes on read.
 */
import type { D1Database } from "./d1-store";

const ensured = new WeakMap<object, Promise<void>>();

async function tableColumns(
  db: D1Database,
  table: string,
): Promise<Set<string>> {
  const { results } = await db
    .prepare(`PRAGMA table_info(${table})`)
    .all<{ name: string }>();
  return new Set((results ?? []).map((r) => r.name));
}

async function addColumnIfMissing(
  db: D1Database,
  table: string,
  column: string,
  ddl: string,
): Promise<void> {
  const cols = await tableColumns(db, table);
  if (cols.size === 0) return;
  if (cols.has(column)) return;
  try {
    await db.prepare(`ALTER TABLE ${table} ADD COLUMN ${ddl}`).run();
  } catch {
    /* concurrent isolate already added it */
  }
}

async function runEnsure(db: D1Database): Promise<void> {
  await addColumnIfMissing(
    db,
    "smtp_mailboxes",
    "consecutive_errors",
    "consecutive_errors INTEGER NOT NULL DEFAULT 0",
  );
  await addColumnIfMissing(db, "smtp_mailboxes", "paused_until", "paused_until TEXT");
  await addColumnIfMissing(db, "smtp_mailboxes", "last_error", "last_error TEXT");

  await addColumnIfMissing(db, "outreach", "scheduled_for", "scheduled_for TEXT");
  await addColumnIfMissing(
    db,
    "outreach",
    "sequence_step",
    "sequence_step INTEGER NOT NULL DEFAULT 0",
  );
  await addColumnIfMissing(db, "outreach", "in_reply_to", "in_reply_to TEXT");
  await addColumnIfMissing(
    db,
    "outreach",
    "references_header",
    "references_header TEXT",
  );
  await addColumnIfMissing(db, "outreach", "message_id", "message_id TEXT");

  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS workspace_api_keys (
         id            TEXT PRIMARY KEY,
         workspace_id  TEXT NOT NULL,
         name          TEXT NOT NULL,
         prefix        TEXT NOT NULL,
         key_hash      TEXT NOT NULL,
         scopes_json   TEXT NOT NULL,
         created_at    TEXT NOT NULL,
         last_used_at  TEXT,
         revoked_at    TEXT
       )`,
    )
    .run();
  await db
    .prepare(
      `CREATE UNIQUE INDEX IF NOT EXISTS workspace_api_keys_hash_idx
       ON workspace_api_keys (key_hash)`,
    )
    .run();
  await db
    .prepare(
      `CREATE INDEX IF NOT EXISTS workspace_api_keys_ws_idx
       ON workspace_api_keys (workspace_id)`,
    )
    .run();
  await db
    .prepare(
      `CREATE INDEX IF NOT EXISTS outreach_scheduled_idx
       ON outreach (scheduled_for)
       WHERE scheduled_for IS NOT NULL`,
    )
    .run();

  await addColumnIfMissing(db, "leads", "country", "country TEXT");
  await addColumnIfMissing(db, "leads", "lead_source", "lead_source TEXT");
  await addColumnIfMissing(db, "leads", "owner_name", "owner_name TEXT");
  await addColumnIfMissing(
    db,
    "leads",
    "email_thread_url",
    "email_thread_url TEXT",
  );
  await addColumnIfMissing(db, "leads", "contacted_step", "contacted_step TEXT");
  await addColumnIfMissing(db, "leads", "last_email_at", "last_email_at TEXT");
  await addColumnIfMissing(
    db,
    "leads",
    "last_email_summary",
    "last_email_summary TEXT",
  );

  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS lead_note_seen (
         workspace_id TEXT NOT NULL,
         user_id      TEXT NOT NULL,
         lead_id      TEXT NOT NULL,
         last_seen_at TEXT NOT NULL,
         PRIMARY KEY (user_id, lead_id)
       )`,
    )
    .run();
  await db
    .prepare(
      `CREATE INDEX IF NOT EXISTS lead_note_seen_lead_idx
         ON lead_note_seen (workspace_id, lead_id)`,
    )
    .run();

  await addColumnIfMissing(
    db,
    "boards",
    "open_tracking_enabled",
    "open_tracking_enabled INTEGER NOT NULL DEFAULT 1",
  );
  await addColumnIfMissing(db, "outreach", "first_opened_at", "first_opened_at TEXT");
  await addColumnIfMissing(
    db,
    "outreach",
    "open_count",
    "open_count INTEGER NOT NULL DEFAULT 0",
  );
  await addColumnIfMissing(
    db,
    "outreach",
    "first_clicked_at",
    "first_clicked_at TEXT",
  );
  await addColumnIfMissing(
    db,
    "outreach",
    "click_count",
    "click_count INTEGER NOT NULL DEFAULT 0",
  );
  await addColumnIfMissing(
    db,
    "boards",
    "signature_website_url",
    "signature_website_url TEXT",
  );
  await addColumnIfMissing(
    db,
    "boards",
    "signature_utm_enabled",
    "signature_utm_enabled INTEGER NOT NULL DEFAULT 0",
  );
  await addColumnIfMissing(db, "outreach", "last_opened_at", "last_opened_at TEXT");
  await addColumnIfMissing(
    db,
    "outreach",
    "real_open_count",
    "real_open_count INTEGER NOT NULL DEFAULT 0",
  );
  await addColumnIfMissing(db, "outreach", "last_open_ip", "last_open_ip TEXT");
  await addColumnIfMissing(
    db,
    "outreach",
    "last_open_user_agent",
    "last_open_user_agent TEXT",
  );
  await addColumnIfMissing(
    db,
    "outreach",
    "last_open_automatic",
    "last_open_automatic INTEGER",
  );
  await addColumnIfMissing(db, "outreach", "delivered_at", "delivered_at TEXT");
  await addColumnIfMissing(db, "outreach", "bounce_reason", "bounce_reason TEXT");
  await addColumnIfMissing(db, "outreach", "deferred_at", "deferred_at TEXT");
  await addColumnIfMissing(
    db,
    "outreach",
    "deferred_reason",
    "deferred_reason TEXT",
  );
  await addColumnIfMissing(db, "outreach", "complained_at", "complained_at TEXT");
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS outreach_webhook_events (
         event_id     TEXT PRIMARY KEY,
         outreach_id  TEXT NOT NULL,
         event_type   TEXT NOT NULL,
         received_at  TEXT NOT NULL
       )`,
    )
    .run();
  await db
    .prepare(
      `CREATE INDEX IF NOT EXISTS outreach_webhook_events_outreach_idx
       ON outreach_webhook_events (outreach_id)`,
    )
    .run();
  await addColumnIfMissing(
    db,
    "boards",
    "followup_enabled",
    "followup_enabled INTEGER NOT NULL DEFAULT 0",
  );
  await addColumnIfMissing(
    db,
    "boards",
    "followup_delay_days",
    "followup_delay_days INTEGER NOT NULL DEFAULT 6",
  );
  await addColumnIfMissing(db, "boards", "followup_template", "followup_template TEXT");
  await addColumnIfMissing(
    db,
    "boards",
    "daily_send_cap",
    "daily_send_cap INTEGER NOT NULL DEFAULT 10",
  );
  await addColumnIfMissing(
    db,
    "boards",
    "reply_inbound_seen_at",
    "reply_inbound_seen_at TEXT",
  );
  await addColumnIfMissing(
    db,
    "outreach",
    "rfc_message_id",
    "rfc_message_id TEXT",
  );
}

/** Apply Wave 3 columns/tables once per D1 binding per isolate. */
export function ensureWave3Schema(db: D1Database): Promise<void> {
  const key = db as object;
  const existing = ensured.get(key);
  if (existing) return existing;
  const pending = runEnsure(db).catch((err) => {
    ensured.delete(key);
    throw err;
  });
  ensured.set(key, pending);
  return pending;
}
