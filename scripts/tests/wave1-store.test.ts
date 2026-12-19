/**
 * D1/JSON store regressions: claim uncertain, lock race, wipe, IN chunking,
 * re-draft toEmail, mailbox slot helpers.
 */
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { D1Store } from "@/lib/db/d1-store";
import type { Outreach } from "@/lib/types";

process.env.AUTH_SECRET = "test-secret-for-wave1-store";

function d1(sql: DatabaseSync) {
  const stmt = (q: string, args: unknown[] = []) => ({
    bind: (...a: unknown[]) => stmt(q, a),
    first: async <T>() => (sql.prepare(q).get(...(args as never[])) ?? null) as T | null,
    all: async <T>() => ({ results: sql.prepare(q).all(...(args as never[])) as T[] }),
    run: async () => {
      const r = sql.prepare(q).run(...(args as never[]));
      return { success: true, meta: { changes: Number(r.changes) } };
    },
  });
  return {
    prepare: (q: string) => stmt(q),
    batch: async (stmts: { all?: () => Promise<unknown>; run?: () => Promise<unknown> }[]) => {
      const out = [];
      for (const s of stmts) {
        if (s.all) out.push(await s.all());
        else if (s.run) out.push(await s.run());
      }
      return out;
    },
  };
}

function applyMigrations(sql: DatabaseSync) {
  const dir = "migrations";
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
    try {
      sql.exec(readFileSync(`${dir}/${f}`, "utf8"));
    } catch {
      /* D1-only migration */
    }
  }
}

const sql = new DatabaseSync(":memory:");
applyMigrations(sql);
sql.exec("PRAGMA foreign_keys = OFF");
const store = new D1Store(d1(sql) as never, "ws1");

sql.exec(`
  INSERT INTO workspaces (id, name, plan_id, leads_used_this_month, sends_used_this_month, created_at, updated_at)
  VALUES ('ws1', 'W', 'pro', 0, 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
`);

await store.updateWorkspace("ws1", {
  resendApiKey: "re_live_plain",
  smtpPass: "smtp-secret",
  profileSendSettingsJson: JSON.stringify({ p1: { resendApiKey: "re_profile" } }),
});
const raw = sql.prepare(
  "SELECT resend_api_key, smtp_pass, profile_send_settings_json FROM workspaces WHERE id = ?",
).get("ws1") as {
  resend_api_key: string;
  smtp_pass: string;
  profile_send_settings_json: string;
};
assert.ok(raw.resend_api_key.startsWith("enc:v1:"), "resend key sealed at rest");
assert.ok(raw.smtp_pass.startsWith("enc:v1:"), "smtp pass sealed at rest");
assert.ok(raw.profile_send_settings_json.startsWith("enc:v1:"), "profile settings sealed");
const opened = await store.getWorkspace("ws1");
assert.equal(opened?.resendApiKey, "re_live_plain");
assert.equal(opened?.smtpPass, "smtp-secret");
assert.match(opened?.profileSendSettingsJson ?? "", /re_profile/);
console.log("PASS secrets encrypted at rest, decrypted on read");

sql.prepare(
  `INSERT INTO workspaces (id, name, plan_id, leads_used_this_month, sends_used_this_month, created_at, updated_at, resend_api_key)
   VALUES ('ws_legacy', 'L', 'free', 0, 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', 'legacy-plain')`,
).run();
const legacyStore = new D1Store(d1(sql) as never, "ws_legacy");
assert.equal((await legacyStore.getWorkspace("ws_legacy"))?.resendApiKey, "legacy-plain");
console.log("PASS legacy plaintext secrets still readable");

const outreach: Outreach = {
  id: "out1",
  workspaceId: "ws1",
  leadId: "lead1",
  runId: "run1",
  toEmail: "a@example.com",
  subject: "Hi",
  body: "Body",
  status: "uncertain",
  deliveryStatus: "unknown",
  sentAt: null,
  error: "maybe delivered",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};
await store.upsertOutreach(outreach);
assert.equal(await store.claimOutreachForSend("out1"), null);
console.log("PASS claimOutreachForSend refuses uncertain rows");

await store.upsertOutreach({ ...outreach, id: "out2", status: "failed" });
const claimed = await store.claimOutreachForSend("out2");
assert.equal(claimed?.status, "sending");
console.log("PASS failed rows remain retryable");

const lockA = {
  boardId: "b1",
  userId: "u1",
  userName: "A",
  kind: "search" as const,
  lockedAt: "2026-01-01T00:00:00.000Z",
  expiresAt: "2099-01-01T00:00:00.000Z",
};
assert.equal(await store.tryAcquireBoardLock(lockA, "2026-01-01T00:00:00.000Z"), null);
const lockB = { ...lockA, userId: "u2", userName: "B" };
const holder = await store.tryAcquireBoardLock(lockB, "2026-01-01T00:00:01.000Z");
assert.equal(holder?.userId, "u1");
console.log("PASS second user cannot steal an active board lock");

sql.exec(`
  INSERT INTO smtp_mailboxes (
    id, workspace_id, profile_id, from_email, host, port, username, pass_enc,
    enabled, daily_cap, created_at, updated_at
  ) VALUES (
    'mb1', 'ws1', 'p1', 'a@x.com', 'smtp.test', 465, 'u', 'enc',
    1, 10, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'
  );
  INSERT INTO smtp_mailbox_daily (mailbox_id, day, count) VALUES ('mb1', '2026-01-01', 2);
  INSERT INTO idempotency_keys (workspace_id, key, scope, created_at)
  VALUES ('ws1', 'k1', 'send', '2026-01-01T00:00:00.000Z');
`);
await store.clearWorkspaceData();
assert.equal(
  (sql.prepare("SELECT COUNT(*) AS n FROM smtp_mailboxes WHERE workspace_id = ?").get("ws1") as { n: number }).n,
  0,
);
assert.equal(
  (sql.prepare("SELECT COUNT(*) AS n FROM smtp_mailbox_daily WHERE mailbox_id = ?").get("mb1") as { n: number }).n,
  0,
);
assert.equal(
  (sql.prepare("SELECT COUNT(*) AS n FROM idempotency_keys WHERE workspace_id = ?").get("ws1") as { n: number }).n,
  0,
);
console.log("PASS wipe removes mailboxes, daily slots, idempotency keys");

const ids = Array.from({ length: 60 }, (_, i) => `m${i}`);
const counts = await store.mailboxSendCounts("2026-01-01", ids);
assert.equal(Object.keys(counts).length, 0);
console.log("PASS mailboxSendCounts accepts >50 ids via chunking");

console.log("wave1-store.test.ts ok");
