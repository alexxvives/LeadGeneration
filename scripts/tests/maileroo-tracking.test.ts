/**
 * Maileroo webhook mapping, HMAC verification, idempotent opens, metrics math.
 */
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { D1Store } from "@/lib/db/d1-store";
import {
  hmacSha256Hex,
  mailerooEventId,
  mapMailerooEvent,
  verifyMailerooWebhookAuth,
} from "@/lib/email/maileroo-webhook";
import {
  computeEngagementStats,
  formatRate,
  outreachTracksOpens,
} from "@/lib/outreach/engagement";
import { applyMailerooOutreachEvent, type Ctx } from "@/lib/service";
import type { Outreach } from "@/lib/types";

function d1(sql: DatabaseSync) {
  const stmt = (q: string, args: unknown[] = []) => ({
    bind: (...a: unknown[]) => stmt(q, a),
    first: async <T>() =>
      (sql.prepare(q).get(...(args as never[])) ?? null) as T | null,
    all: async <T>() => ({
      results: sql.prepare(q).all(...(args as never[])) as T[],
    }),
    run: async () => {
      const r = sql.prepare(q).run(...(args as never[]));
      return { success: true, meta: { changes: Number(r.changes) } };
    },
  });
  return {
    prepare: (q: string) => stmt(q),
    batch: async (
      stmts: { all?: () => Promise<unknown>; run?: () => Promise<unknown> }[],
    ) => {
      const out = [];
      for (const s of stmts) {
        if (s.all) out.push(await s.all());
        else if (s.run) out.push(await s.run());
      }
      return out;
    },
  };
}

assert.deepEqual(mapMailerooEvent("opened"), { kind: "open" });
assert.deepEqual(mapMailerooEvent("clicked"), { kind: "click" });
assert.deepEqual(mapMailerooEvent("delivered"), {
  kind: "delivery",
  delivery: "delivered",
});
assert.deepEqual(mapMailerooEvent("failed"), {
  kind: "delivery",
  delivery: "bounced",
});
assert.deepEqual(mapMailerooEvent("bounced"), {
  kind: "delivery",
  delivery: "bounced",
});
assert.deepEqual(mapMailerooEvent("complained"), {
  kind: "complaint",
});
assert.deepEqual(mapMailerooEvent("deferred"), {
  kind: "delivery",
  delivery: "deferred",
});
assert.deepEqual(mapMailerooEvent("rejected"), {
  kind: "delivery",
  delivery: "bounced",
});
assert.deepEqual(mapMailerooEvent("replied"), {
  kind: "delivery",
  delivery: "replied",
});
assert.equal(mapMailerooEvent("accepted")?.kind, "delivery");

const secret = "maileroo-shared-secret";
const raw = '{"event_type":"opened","event_id":"evt_1"}';
const hex = await hmacSha256Hex(secret, raw);
const hmacHeaders = new Headers({ "x-maileroo-signature": hex });
assert.equal(
  await verifyMailerooWebhookAuth({ secret, rawBody: raw, headers: hmacHeaders }),
  true,
);
assert.equal(
  await verifyMailerooWebhookAuth({
    secret,
    rawBody: raw,
    headers: new Headers({ "x-maileroo-signature": "00".repeat(32) }),
  }),
  false,
);
assert.equal(
  await verifyMailerooWebhookAuth({
    secret,
    rawBody: raw,
    headers: new Headers({ "x-maileroo-secret": secret }),
  }),
  true,
);

assert.equal(
  mailerooEventId({
    eventId: "evt_abc",
    eventType: "opened",
  }),
  "evt_abc",
);

function row( partial: Partial<Outreach> & Pick<Outreach, "id">): Outreach {
  return {
    workspaceId: "ws",
    leadId: partial.id,
    runId: "run",
    toEmail: "a@example.com",
    subject: "Hi",
    body: "Body",
    status: "sent",
    deliveryStatus: "sent",
    sentAt: "2026-12-21T00:00:00.000Z",
    error: null,
    createdAt: "2026-12-21T00:00:00.000Z",
    updatedAt: "2026-12-21T00:00:00.000Z",
    openCount: 0,
    clickCount: 0,
    ...partial,
  };
}

const untracked = computeEngagementStats(
  [row({ id: "1", openCount: 2 })],
  false,
);
assert.equal(untracked.trackingAvailable, false);
assert.equal(untracked.opened, null);
assert.equal(untracked.openRate, null);
assert.equal(formatRate(untracked.openRate), "—");
assert.equal(outreachTracksOpens("resend"), false);
assert.equal(outreachTracksOpens("smtp"), false);
assert.equal(outreachTracksOpens("maileroo"), true);

const noDelivery = computeEngagementStats(
  [
    row({ id: "a", openCount: 1, firstOpenedAt: "2026-12-22T00:00:00.000Z" }),
    row({ id: "b", openCount: 0 }),
    row({ id: "c", deliveryStatus: "bounced" }),
  ],
  true,
);
assert.equal(noDelivery.openRateBasis, "sent");
assert.equal(noDelivery.opened, 1);
assert.equal(noDelivery.openRate, 0.5);
assert.equal(noDelivery.clicked, 0);

const withDelivery = computeEngagementStats(
  [
    row({
      id: "d1",
      deliveryStatus: "delivered",
      openCount: 3,
      firstOpenedAt: "2026-12-22T00:00:00.000Z",
      clickCount: 1,
      firstClickedAt: "2026-12-22T01:00:00.000Z",
    }),
    row({ id: "d2", deliveryStatus: "delivered", openCount: 0 }),
    row({ id: "d3", deliveryStatus: "sent", openCount: 1 }),
    row({ id: "d4", deliveryStatus: "replied", openCount: 1 }),
  ],
  true,
);
assert.equal(withDelivery.openRateBasis, "delivered");
assert.equal(withDelivery.delivered, 3);
assert.equal(withDelivery.opened, 3);
assert.equal(withDelivery.openRate, 1);
assert.equal(withDelivery.clicked, 1);
assert.equal(withDelivery.clickRate, 1 / 3);

const sql = new DatabaseSync(":memory:");
for (const f of readdirSync("migrations").filter((x) => x.endsWith(".sql")).sort()) {
  try {
    sql.exec(readFileSync(`migrations/${f}`, "utf8"));
  } catch {
    /* D1-only */
  }
}
sql.exec(
  `INSERT INTO workspaces (id, name, created_at, updated_at, plan_id, leads_used_this_month, resets_at)
   VALUES ('ws_t','Track','2026-07-21','2026-07-21','agency',0,'2099-01-01T00:00:00.000Z')`,
);
sql.exec(
  `INSERT INTO boards (id, workspace_id, name, created_at, updated_at)
   VALUES ('board_t','ws_t','Relify','2026-01-01','2026-01-01')`,
);
sql.exec(
  `INSERT INTO runs (id, workspace_id, board_id, niche, status, mode, provider, lead_count, created_at)
   VALUES ('run_t','ws_t','board_t','gestorias','complete','demo','demo',1,'2026-01-01')`,
);
sql.exec(
  `INSERT INTO leads (id, workspace_id, board_id, run_id, company, website, emails, phones, location, about_blurb, fit_score, fit_reasons, source_url, status, created_at)
   VALUES ('lead_t','ws_t','board_t','run_t','Acme','https://acme.example','["a@example.com"]','[]','Madrid','About',80,'[]','https://acme.example','sent','2026-01-01')`,
);
sql.exec(
  `INSERT INTO outreach (id, workspace_id, lead_id, run_id, to_email, subject, body, status, delivery_status, sent_at, created_at, updated_at, message_id)
   VALUES ('out_t','ws_t','lead_t','run_t','a@example.com','Hi','Body','sent','sent','2026-12-21T08:00:00.000Z','2026-12-21','2026-12-21','2f3e3cc6efd6b0312bccbb47')`,
);

const store = new D1Store(d1(sql) as never, "ws_t");
const ctx: Ctx = {
  db: store,
  workspaceId: "ws_t",
  metered: false,
  userId: null,
  userEmail: null,
  userName: null,
  scopeToWorkspace: () => store,
};

const delivered = mapMailerooEvent("delivered");
assert.ok(delivered);
const firstDelivered = await applyMailerooOutreachEvent(ctx, "out_t", delivered, {
  eventId: "evt_delivered",
  eventType: "delivered",
  at: "2026-12-21T08:01:00.000Z",
});
assert.equal(firstDelivered.duplicate, false);
assert.equal(firstDelivered.outreach?.deliveryStatus, "delivered");

const opened = mapMailerooEvent("opened");
assert.ok(opened);
const firstOpen = await applyMailerooOutreachEvent(ctx, "out_t", opened, {
  eventId: "evt_open_1",
  eventType: "opened",
  at: "2026-12-21T09:00:00.000Z",
});
assert.equal(firstOpen.duplicate, false);
assert.equal(firstOpen.outreach?.openCount, 1);
assert.equal(firstOpen.outreach?.realOpenCount, 1);
assert.equal(firstOpen.outreach?.firstOpenedAt, "2026-12-21T09:00:00.000Z");
assert.equal(firstOpen.outreach?.lastOpenedAt, "2026-12-21T09:00:00.000Z");

const dupOpen = await applyMailerooOutreachEvent(ctx, "out_t", opened, {
  eventId: "evt_open_1",
  eventType: "opened",
  at: "2026-12-21T09:00:00.000Z",
});
assert.equal(dupOpen.duplicate, true);
assert.equal(dupOpen.outreach?.openCount, 1);

const secondOpen = await applyMailerooOutreachEvent(ctx, "out_t", opened, {
  eventId: "evt_open_2",
  eventType: "opened",
  at: "2026-12-21T10:00:00.000Z",
});
assert.equal(secondOpen.outreach?.openCount, 2);
assert.equal(secondOpen.outreach?.firstOpenedAt, "2026-12-21T09:00:00.000Z");

const clicked = mapMailerooEvent("clicked");
assert.ok(clicked);
const firstClick = await applyMailerooOutreachEvent(ctx, "out_t", clicked, {
  eventId: "evt_click_1",
  eventType: "clicked",
  at: "2026-12-21T10:05:00.000Z",
});
assert.equal(firstClick.outreach?.clickCount, 1);

const bounced = mapMailerooEvent("failed");
assert.ok(bounced);
await applyMailerooOutreachEvent(ctx, "out_t", bounced, {
  eventId: "evt_bounce",
  eventType: "failed",
  at: "2026-12-21T11:00:00.000Z",
  reason: "550 5.1.1 user unknown",
});
const afterBounce = await store.getOutreach("out_t");
assert.equal(afterBounce?.deliveryStatus, "bounced");
assert.equal(afterBounce?.bounceReason, "550 5.1.1 user unknown");

const lateDelivered = await applyMailerooOutreachEvent(ctx, "out_t", delivered, {
  eventId: "evt_delivered_late",
  eventType: "delivered",
  at: "2026-12-21T11:05:00.000Z",
});
assert.equal(lateDelivered.outreach?.deliveryStatus, "bounced");

const byRef = await store.findOutreachByMessageId("2f3e3cc6efd6b0312bccbb47");
assert.equal(byRef?.id, "out_t");

console.log("maileroo-tracking tests passed");
