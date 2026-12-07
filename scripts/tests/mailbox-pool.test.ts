/**
 * SMTP mailbox pool: ramp/caps, rotation, atomic daily reservation (D1),
 * sticky follow-ups, and the SMTP client against a scripted fake server.
 * Run: npx esbuild scripts/tests/mailbox-pool.test.ts --bundle --platform=node --format=esm \
 *   --tsconfig=tsconfig.json --external:node:* --external:cloudflare:* --external:nodemailer --outfile=./.mp.test.mjs && node --experimental-sqlite ./.mp.test.mjs
 */
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { D1Store } from "@/lib/db/d1-store";
import {
  DEFAULT_RAMP_STEPS,
  DEFAULT_RESEND_CAP,
  DEFAULT_SMTP_HOST,
  DEFAULT_SMTP_PORT,
  effectiveCap,
  mailboxKind,
  madridDay,
  pickMailboxCandidates,
  rampCapFor,
  skipMonthlySendMeter,
  type SmtpMailbox,
} from "@/lib/email/mailbox-pool";
import { SmtpError, dotStuff, smtpSend, type SmtpConnect } from "@/lib/email/smtp-client";
import { sendViaMailbox } from "@/lib/email/sender";
import {
  MailboxInputSchema,
  createMailbox,
  listPool,
  reserveMailboxForSend,
  updateMailbox,
} from "@/lib/mailbox-service";
import type { Ctx } from "@/lib/service";

process.env.AUTH_SECRET = "test-secret-for-mailbox-crypto";

// ── ramp + caps ────────────────────────────────────────────────────────
assert.deepEqual(DEFAULT_RAMP_STEPS, [5, 10, 20, 30]);
assert.equal(rampCapFor("2026-12-01", null, "2026-11-30"), 0, "before start");
assert.equal(rampCapFor("2026-12-01", null, "2026-12-01"), 5);
assert.equal(rampCapFor("2026-12-01", null, "2026-12-07"), 5, "day 7 = week 1");
assert.equal(rampCapFor("2026-12-01", null, "2026-12-08"), 10);
assert.equal(rampCapFor("2026-12-01", null, "2026-12-15"), 20);
assert.equal(rampCapFor("2026-12-01", null, "2026-12-22"), 30);
assert.equal(rampCapFor("2026-12-01", null, "2027-03-01"), 30, "last step holds");
assert.equal(rampCapFor("2026-12-01", [2, 4], "2026-12-20"), 4, "custom steps");
// Madrid day boundaries (CET = UTC+1 in winter, CEST = UTC+2 in summer)
assert.equal(madridDay(new Date("2026-12-06T23:30:00Z")), "2026-12-07");
assert.equal(madridDay(new Date("2026-12-07T22:59:00Z")), "2026-12-07");
assert.equal(madridDay(new Date("2026-07-06T22:30:00Z")), "2026-07-07");
const base = { dailyCap: 30, rampStart: null, rampSteps: null, capOverride: null };
assert.deepEqual(effectiveCap(base, "2026-12-07"), { cap: 30, source: "fixed" });
assert.deepEqual(
  effectiveCap({ ...base, rampStart: "2026-12-01" }, "2026-12-09"),
  { cap: 10, source: "ramp" },
);
assert.deepEqual(
  effectiveCap({ ...base, rampStart: "2026-12-01", capOverride: 3 }, "2026-12-09"),
  { cap: 3, source: "override" },
);
assert.deepEqual(
  effectiveCap({ ...base, capOverride: 0 }, "2026-12-09"),
  { cap: 0, source: "override" },
  "override 0 pauses",
);
console.log("PASS ramp + caps + Madrid day");

// ── rotation ───────────────────────────────────────────────────────────
function mb(id: string, over: Partial<SmtpMailbox> = {}): SmtpMailbox {
  return {
    id,
    workspaceId: "ws",
    profileId: "p1",
    kind: "smtp",
    fromName: null,
    fromEmail: `${id}@x.com`,
    host: DEFAULT_SMTP_HOST,
    port: DEFAULT_SMTP_PORT,
    username: `${id}@x.com`,
    passEnc: "enc",
    enabled: true,
    dailyCap: 2,
    rampStart: null,
    rampSteps: null,
    capOverride: null,
    lastSentAt: null,
    createdAt: "2026-12-01",
    updatedAt: "2026-12-01",
    ...over,
  };
}
const T = "2026-12-07";
let r = pickMailboxCandidates({
  mailboxes: [mb("a"), mb("b"), mb("c")],
  usedToday: { a: 1, b: 0, c: 1 },
  today: T,
});
assert.ok(r.ok);
assert.equal(r.ok && r.candidates[0]!.id, "b", "least used first");
r = pickMailboxCandidates({
  mailboxes: [
    mb("a", { lastSentAt: "2026-12-07T10:00:00Z" }),
    mb("b", { lastSentAt: "2026-12-07T09:00:00Z" }),
    mb("c", { lastSentAt: null }),
  ],
  usedToday: {},
  today: T,
});
assert.deepEqual(r.ok && r.candidates.map((m) => m.id), ["c", "b", "a"], "round-robin tiebreak");
r = pickMailboxCandidates({
  mailboxes: [mb("a"), mb("b", { enabled: false }), mb("c")],
  usedToday: { a: 2 },
  today: T,
});
assert.deepEqual(r.ok && r.candidates.map((m) => m.id), ["c"], "skips disabled + capped");
r = pickMailboxCandidates({ mailboxes: [mb("a"), mb("b")], usedToday: { a: 2, b: 2 }, today: T });
assert.ok(!r.ok && r.reason === "all_at_cap");
r = pickMailboxCandidates({ mailboxes: [mb("a", { enabled: false })], usedToday: {}, today: T });
assert.ok(!r.ok && r.reason === "no_enabled");
r = pickMailboxCandidates({
  mailboxes: [mb("a", { rampStart: "2026-12-20" })],
  usedToday: {},
  today: T,
});
assert.ok(!r.ok && r.reason === "all_at_cap", "ramp not started = 0 cap");
// sticky follow-up
r = pickMailboxCandidates({ mailboxes: [mb("a"), mb("b")], usedToday: { b: 1 }, today: T, stickyId: "b" });
assert.deepEqual(r.ok && r.candidates.map((m) => m.id), ["b"], "sticky preferred");
r = pickMailboxCandidates({ mailboxes: [mb("a"), mb("b")], usedToday: { b: 2 }, today: T, stickyId: "b" });
assert.ok(!r.ok && r.reason === "sticky_at_cap", "sticky at cap refuses, no identity switch");
r = pickMailboxCandidates({
  mailboxes: [mb("a"), mb("b", { enabled: false })],
  usedToday: {},
  today: T,
  stickyId: "b",
});
assert.deepEqual(r.ok && r.candidates.map((m) => m.id), ["a"], "disabled sticky falls back");
console.log("PASS rotation + sticky");

assert.equal(skipMonthlySendMeter(null), false, "no pool still meters");
assert.equal(skipMonthlySendMeter(mb("r", { kind: "resend" })), false, "resend member still meters");
assert.equal(skipMonthlySendMeter(mb("s")), true, "smtp skips monthly meter");
r = pickMailboxCandidates({
  mailboxes: [mb("res", { kind: "resend", dailyCap: 25 }), mb("s", { dailyCap: 5 })],
  usedToday: { res: 3, s: 0 },
  today: T,
});
assert.equal(r.ok && r.candidates[0]!.id, "s", "least-used SMTP before heavier Resend");
r = pickMailboxCandidates({
  mailboxes: [mb("res", { kind: "resend", dailyCap: 25 }), mb("s")],
  usedToday: { res: 10 },
  today: T,
  stickyId: "res",
});
assert.deepEqual(r.ok && r.candidates.map((m) => m.id), ["res"], "Resend follow-up stays on Resend");
console.log("PASS resend rotation + monthly meter flag");


// ── D1: reservation atomicity + service ───────────────────────────────
function d1(sql: DatabaseSync) {
  const stmt = (q: string, args: unknown[] = []) => ({
    bind: (...a: unknown[]) => stmt(q, a),
    first: async <T>() => (sql.prepare(q).get(...(args as never[])) ?? null) as T | null,
    all: async <T>() => ({ results: sql.prepare(q).all(...(args as never[])) as T[] }),
    run: async () => {
      const r = sql.prepare(q).run(...(args as never[]));
      return { meta: { changes: Number(r.changes) } };
    },
  });
  return {
    prepare: (q: string) => stmt(q),
    batch: async (ss: { run: () => Promise<unknown> }[]) => Promise.all(ss.map((s) => s.run())),
  } as never;
}
const sql = new DatabaseSync(":memory:");
for (const f of readdirSync("migrations").filter((f) => f.endsWith(".sql")).sort()) {
  try {
    sql.exec(readFileSync(`migrations/${f}`, "utf8"));
  } catch {
    /* D1-only */
  }
}
sql.exec(
  `INSERT INTO workspaces (id, name, created_at, updated_at, outreach_profiles_json)
   VALUES ('ws','T','2026-01-01','2026-01-01','{"profiles":[{"id":"p1"},{"id":"p2"}],"activeId":"p1"}')`,
);
sql.exec(
  `INSERT INTO workspaces (id, name, created_at, updated_at) VALUES ('ws2','Other','2026-01-01','2026-01-01')`,
);
const store = new D1Store(d1(sql), "ws");
const other = new D1Store(d1(sql), "ws2");
const ctx = {
  db: store,
  workspaceId: "ws",
  metered: false,
  userId: "u",
  userEmail: null,
  userName: "Alex",
  scopeToWorkspace: () => store,
} as unknown as Ctx;

assert.equal(await store.workspaceHasMailboxes(), false);
const day = "2026-12-07";
assert.equal(await store.reserveMailboxSend("m1", day, 0), false, "cap 0 never reserves");
assert.equal(await store.reserveMailboxSend("m1", day, 2), true);
assert.equal(await store.reserveMailboxSend("m1", day, 2), true);
assert.equal(await store.reserveMailboxSend("m1", day, 2), false, "stops at cap");
assert.equal((await store.mailboxSendCounts(day, ["m1"])).m1, 2);
await store.releaseMailboxSend("m1", day);
assert.equal(await store.reserveMailboxSend("m1", day, 2), true, "release frees a slot");
assert.equal(await store.reserveMailboxSend("m1", "2026-12-08", 2), true, "new day resets");
// parallel reservations never exceed the cap
const par = await Promise.all(Array.from({ length: 10 }, () => store.reserveMailboxSend("m2", day, 3)));
assert.equal(par.filter(Boolean).length, 3);

const m1 = await createMailbox(ctx, MailboxInputSchema.parse({
  profileId: "p1", fromName: "Alex Vives", fromEmail: "Alex@LumiaScanner.com", password: "s3cret-pass",
  dailyCap: 2,
}));
assert.equal(m1.fromEmail, "alex@lumiascanner.com");
assert.equal(m1.host, DEFAULT_SMTP_HOST);
assert.equal(m1.port, DEFAULT_SMTP_PORT);
assert.equal(m1.hasPass, true);
assert.equal(m1.username, "alex@lumiascanner.com", "username follows From");
await assert.rejects(
  () =>
    createMailbox(
      ctx,
      MailboxInputSchema.parse({
        profileId: "p1",
        fromEmail: "mismatch@lumiascanner.com",
        username: "other@lumiascanner.com",
        password: "x",
      }),
    ),
  /must be the same/i,
);
assert.ok(!JSON.stringify(m1).includes("s3cret"), "public view has no password");
const stored = sql.prepare("SELECT pass_enc FROM smtp_mailboxes WHERE id = ?").get(m1.id) as { pass_enc: string };
assert.ok(stored.pass_enc && !stored.pass_enc.includes("s3cret"), "password encrypted at rest");
const m2 = await createMailbox(ctx, MailboxInputSchema.parse({
  profileId: "p1", fromEmail: "b@startlumia.com", password: "pw2", dailyCap: 2,
}));
await assert.rejects(() => createMailbox(ctx, MailboxInputSchema.parse({ profileId: "nope", fromEmail: "c@x.com", password: "x" })));
assert.throws(() => MailboxInputSchema.parse({ profileId: "p1", fromEmail: "c@x.com", host: "localhost" }));
assert.throws(() => MailboxInputSchema.parse({ profileId: "p1", fromEmail: "c@x.com", host: "10.0.0.1" }));
assert.throws(() => MailboxInputSchema.parse({ profileId: "p1", fromEmail: "c@x.com", port: 25 }));
assert.equal(await other.getMailbox(m1.id), null, "workspace isolation");
assert.equal(await other.deleteMailbox(m1.id), false);

// pool profile → reservation rotates and respects caps; p2 has no pool.
const none = await reserveMailboxForSend(ctx, "p2", "L1");
assert.deepEqual(none, { pool: false }, "profile without pool keeps its normal transport");
const resOnly = await createMailbox(
  ctx,
  MailboxInputSchema.parse({
    profileId: "p2",
    kind: "resend",
    fromEmail: "info@itslumia.com",
    fromName: "LUMIA",
  }),
);
assert.equal(resOnly.kind, "resend");
assert.equal(resOnly.fromEmail, "info@itslumia.com");
assert.equal(resOnly.hasPass, false);
assert.equal(resOnly.dailyCap, DEFAULT_RESEND_CAP);
assert.ok(!JSON.stringify(resOnly).includes("passEnc"));
const onlyRes = await reserveMailboxForSend(ctx, "p2", "lead-resend-only");
assert.ok(onlyRes.pool && onlyRes.ok, "only-Resend pool still reserves");
assert.equal(onlyRes.ok && onlyRes.mailbox.kind, "resend");
assert.equal(onlyRes.ok && onlyRes.creds, null, "Resend member has no SMTP creds");
assert.equal(skipMonthlySendMeter(onlyRes.ok ? onlyRes.mailbox : null), false);
assert.equal(mailboxKind(onlyRes.ok && onlyRes.mailbox.kind), "resend");
await assert.rejects(
  () =>
    createMailbox(
      ctx,
      MailboxInputSchema.parse({
        profileId: "p2",
        kind: "resend",
        fromEmail: "info@itslumia.com",
      }),
    ),
  /already has a Resend/,
);
const seen: string[] = [];
for (let i = 0; i < 4; i++) {
  const res = await reserveMailboxForSend(ctx, "p1", `lead${i}`);
  assert.ok(res.pool && res.ok);
  if (res.pool && res.ok) {
    seen.push(res.mailbox.id);
    assert.ok(res.creds && ["s3cret-pass", "pw2"].includes(res.creds.pass), "creds decrypt");
  }
}
assert.equal(new Set(seen).size, 2, "both mailboxes used");
assert.equal(seen.filter((x) => x === m1.id).length, 2, "2 each (cap 2)");
const full = await reserveMailboxForSend(ctx, "p1", "lead9");
assert.ok(full.pool && !full.ok && /cap/i.test(full.error), "all at cap → clear error");
const pool = await listPool(ctx, "p1");
assert.equal(pool.capacity.remaining, 0);
assert.equal(pool.capacity.cap, 4);
// raising a cap re-opens capacity
await updateMailbox(ctx, m1.id, { capOverride: 5 });
const again = await reserveMailboxForSend(ctx, "p1", "lead10");
assert.ok(again.pool && again.ok && again.mailbox.id === m1.id);
// password kept on edit without password; replaced with one
const before = (sql.prepare("SELECT pass_enc FROM smtp_mailboxes WHERE id = ?").get(m1.id) as { pass_enc: string }).pass_enc;
await updateMailbox(ctx, m1.id, { fromName: "Alex" });
assert.equal((sql.prepare("SELECT pass_enc FROM smtp_mailboxes WHERE id = ?").get(m1.id) as { pass_enc: string }).pass_enc, before);
await updateMailbox(ctx, m1.id, { password: "newpass" });
assert.notEqual((sql.prepare("SELECT pass_enc FROM smtp_mailboxes WHERE id = ?").get(m1.id) as { pass_enc: string }).pass_enc, before);
// disabled → never picked; all disabled → clear error
await updateMailbox(ctx, m1.id, { enabled: false });
await updateMailbox(ctx, m2.id, { enabled: false });
const dis = await reserveMailboxForSend(ctx, "p1", "lead11");
assert.ok(dis.pool && !dis.ok && /disabled/i.test(dis.error));

sql.exec("PRAGMA foreign_keys = OFF");
// sticky: a lead previously sent from m2 stays on m2
await updateMailbox(ctx, m1.id, { enabled: true, capOverride: 50 });
await updateMailbox(ctx, m2.id, { enabled: true, capOverride: 50 });
sql.exec(`INSERT INTO leads (id, run_id, company, emails, source_url, status, created_at, workspace_id)
  VALUES ('LS','r1','C','[]','x','sent','2026-12-01','ws')`);
sql.exec(`INSERT INTO outreach (id, lead_id, run_id, to_email, subject, body, status, sent_at, created_at, updated_at, workspace_id, mailbox_id, mailbox_email)
  VALUES ('OS','LS','r1','a@b.co','s','b','sent','2026-12-01T10:00:00Z','2026-12-01','2026-12-01','ws','${m2.id}','b@startlumia.com')`);
assert.equal(await store.lastMailboxForLead("LS"), m2.id);
for (let i = 0; i < 3; i++) {
  const res = await reserveMailboxForSend(ctx, "p1", "LS");
  assert.ok(res.pool && res.ok && res.mailbox.id === m2.id, "follow-up stays on same mailbox");
}
assert.equal(await store.workspaceHasMailboxes(), true);
assert.equal(await other.workspaceHasMailboxes(), false);
console.log("PASS D1 reservation + service");

// ── SMTP client against a scripted fake server ─────────────────────────
type Fake = { connect: SmtpConnect; log: string[]; data: () => string; tlsUpgraded: () => boolean };
function fakeServer(o: { authCode?: number; starttls?: boolean; rcptCode?: number } = {}): Fake {
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const log: string[] = [];
  let dataText = "";
  let upgraded = false;
  const make = () => {
    let ctrl!: ReadableStreamDefaultController<Uint8Array>;
    let buf = "";
    let inData = false;
    const send = (t: string) => ctrl.enqueue(enc.encode(t + "\r\n"));
    const readable = new ReadableStream<Uint8Array>({
      start(c) {
        ctrl = c;
      },
    });
    const handle = () => {
      for (;;) {
        if (inData) {
          const i = buf.indexOf("\r\n.\r\n");
          if (i === -1) return;
          dataText = buf.slice(0, i + 2);
          buf = buf.slice(i + 5);
          inData = false;
          send("250 2.0.0 queued");
          continue;
        }
        const nl = buf.indexOf("\r\n");
        if (nl === -1) return;
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 2);
        log.push(line.startsWith("AUTH PLAIN") ? "AUTH PLAIN <redacted>" : line);
        if (line.startsWith("EHLO")) {
          const ext = ["250-fake", ...(o.starttls && !upgraded ? ["250-STARTTLS"] : []), "250 AUTH PLAIN LOGIN"];
          ext.forEach(send);
        } else if (line === "STARTTLS") send("220 go ahead");
        else if (line.startsWith("AUTH PLAIN")) {
          const [, user, pass] = Buffer.from(line.slice(11), "base64").toString().split("\0");
          if (o.authCode && o.authCode !== 235) send(`${o.authCode} 5.7.8 authentication failed for ${user}`);
          else if (pass !== "hunter2") send("535 5.7.8 bad credentials");
          else send("235 ok");
        } else if (line.startsWith("MAIL FROM")) send("250 ok");
        else if (line.startsWith("RCPT TO")) send(`${o.rcptCode ?? 250} rcpt`);
        else if (line === "DATA") {
          send("354 go");
          inData = true;
        } else if (line === "QUIT") send("221 bye");
      }
    };
    const writable = new WritableStream<Uint8Array>({
      write(chunk) {
        buf += dec.decode(chunk);
        handle();
      },
    });
    return { send, readable, writable, close: async () => undefined, startTls: undefined as unknown };
  };
  const connect: SmtpConnect = async (_h, _p, secure) => {
    const s = make();
    const sock = { readable: s.readable, writable: s.writable, close: s.close } as never as ReturnType<typeof make> & {
      startTls?: () => unknown;
    };
    if (secure === "starttls") {
      (sock as { startTls?: () => unknown }).startTls = () => {
        upgraded = true;
        const n = make();
        return { readable: n.readable, writable: n.writable, close: n.close };
      };
    }
    queueMicrotask(() => s.send("220 fake ESMTP"));
    return sock as never;
  };
  return { connect, log, data: () => dataText, tlsUpgraded: () => upgraded };
}

assert.equal(
  new TextDecoder().decode(dotStuff(new TextEncoder().encode(".hi\r\n.\r\nbye"))),
  "..hi\r\n..\r\nbye\r\n.\r\n",
);

const okSrv = fakeServer();
const msg = new TextEncoder().encode("Subject: x\r\n\r\n.dot line\r\nok\r\n");
await smtpSend({ host: "h.example.com", port: 465, user: "u@x.com", pass: "hunter2", mailFrom: "u@x.com", rcptTo: "to@y.es", message: msg, connect: okSrv.connect });
assert.ok(okSrv.log.includes("MAIL FROM:<u@x.com>") && okSrv.log.includes("RCPT TO:<to@y.es>"));
assert.ok(okSrv.data().includes("\r\n..dot line"), "dot-stuffed on the wire");
assert.ok(!okSrv.log.join("\n").includes("hunter2"));

const badSrv = fakeServer({ authCode: 535 });
await assert.rejects(
  () => smtpSend({ host: "h.example.com", port: 465, user: "u@x.com", pass: "hunter2", mailFrom: "u@x.com", rcptTo: "to@y.es", message: msg, connect: badSrv.connect }),
  (e: unknown) => e instanceof SmtpError && e.phase === "auth" && e.code === 535 && !e.message.includes("hunter2"),
);
const wrongPw = fakeServer();
await assert.rejects(
  () => smtpSend({ host: "h.example.com", port: 465, user: "u@x.com", pass: "WRONG-PW", mailFrom: "u@x.com", rcptTo: "to@y.es", message: msg, connect: wrongPw.connect }),
  (e: unknown) => e instanceof SmtpError && !e.message.includes("WRONG-PW"),
);
const rcptSrv = fakeServer({ rcptCode: 550 });
await assert.rejects(
  () => smtpSend({ host: "h", port: 465, user: "u@x.com", pass: "hunter2", mailFrom: "u@x.com", rcptTo: "to@y.es", message: msg, connect: rcptSrv.connect }),
  (e: unknown) => e instanceof SmtpError && e.phase === "envelope" && e.code === 550,
);
await assert.rejects(
  () => smtpSend({ host: "h", port: 465, user: "u@x.com", pass: "hunter2", mailFrom: "u@x.com", rcptTo: "a@b.c\r\nRCPT TO:<x@y.z>", message: msg, connect: okSrv.connect }),
  /Invalid email/,
  "no CRLF injection",
);
const tlsSrv = fakeServer({ starttls: true });
await smtpSend({ host: "h", port: 587, user: "u@x.com", pass: "hunter2", mailFrom: "u@x.com", rcptTo: "to@y.es", message: msg, connect: tlsSrv.connect });
assert.ok(tlsSrv.tlsUpgraded() && tlsSrv.log.includes("STARTTLS"), "587 uses STARTTLS");

// Full path: MIME (accents, Reply-To, List-Unsubscribe) through sendViaMailbox.
const mimeSrv = fakeServer();
const sent = await sendViaMailbox(
  { to: "cliente@clinica.es", subject: "Presentación — ¿hablamos?", body: "Hola María,\n\nNos gustaría mostrarte LUMIA.\n\nSi no te interesa: {{unsubscribe_url}}" },
  { fromName: "Alex Vives", fromEmail: "alex@lumiascanner.com", host: "smtp.hostinger.com", port: 465, user: "alex@lumiascanner.com", pass: "hunter2" },
  "info@itslumia.com",
  mimeSrv.connect,
);
assert.ok(sent.ok, sent.error);
const wire = mimeSrv.data();
assert.match(wire, /Reply-To: info@itslumia\.com/i);
assert.match(wire, /List-Unsubscribe: <mailto:info@itslumia\.com\?subject=unsubscribe>/i);
assert.match(wire, /From: "?Alex Vives"? <alex@lumiascanner\.com>/);
assert.match(wire, /Subject: =\?UTF-8\?/, "non-ASCII subject is encoded");
assert.ok(wire.includes("mailto:info@itslumia.com?subject=unsubscribe"));
assert.ok(!mimeSrv.log.join("").includes("hunter2"));
const failed = await sendViaMailbox(
  { to: "cliente@clinica.es", subject: "s", body: "b" },
  { fromName: null, fromEmail: "a@x.com", host: "h.example.com", port: 465, user: "a@x.com", pass: "nope" },
  null,
  mimeSrv.connect,
);
assert.ok(!failed.ok && !failed.maybeDelivered && !String(failed.error).includes("nope"));
console.log("PASS SMTP client + MIME");
