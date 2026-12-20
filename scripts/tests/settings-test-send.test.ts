/**
 * Settings Test Send must use the requested board's profile, provider, and
 * TEST placeholders — never another brand or a real lead name.
 *
 * Also covers Settings board ↔ profile binding helpers.
 */
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { D1Store } from "@/lib/db/d1-store";
import { prepareTestSend, type Ctx } from "@/lib/service";
import {
  pickSettingsBoard,
  resolveBoardProfileBinding,
} from "@/lib/settings-board";
import {
  renderTestPitchForProfile,
  resolveTestSendTarget,
  TEST_SEND_COMPANY,
  TEST_SEND_FALLBACK,
} from "@/lib/outreach/test-send";
import type { OutreachProfile } from "@/lib/sender-profile";

process.env.AUTH_SECRET = process.env.AUTH_SECRET || "test-secret-for-settings";

const AKADEMO_PITCH =
  "Buenas {company}!<br><br>Me pongo en contacto porque muchas academias online. En AKADEMO trabajamos con centros.";
const RELIFY_PITCH =
  "Hola {lead_name}, Relify ayuda a {company} en {city} ({website_domain}).";

const storeJson = JSON.stringify({
  activeId: "op_akademo",
  profiles: [
    {
      id: "op_akademo",
      name: "AKADEMO",
      displayName: "akademo",
      company: "AKADEMO",
      title: "",
      website: "",
      signature: "Alexandre Vives<br>CEO de AKADEMO",
      subjectTemplate: "Propuesta para {company}",
      subjects: { es: "Propuesta para {company}" },
      pitches: { es: AKADEMO_PITCH },
      aiPersonalize: false,
    },
    {
      id: "op_relify",
      name: "Relify",
      displayName: "Relify",
      company: "Relify",
      title: "",
      website: "",
      signature: "Relify team",
      subjectTemplate: "Relify for {company}",
      subjects: { es: "Relify for {company}" },
      pitches: { es: RELIFY_PITCH },
      aiPersonalize: false,
    },
    {
      id: "op_empty",
      name: "Empty",
      displayName: "",
      company: "",
      title: "",
      website: "",
      signature: "",
      subjectTemplate: "",
      subjects: {},
      pitches: {},
      aiPersonalize: false,
    },
  ],
});

const sendMap = JSON.stringify({
  op_akademo: {
    fromName: "AKADEMO",
    fromEmail: "ceo@akademo-edu.com",
    replyTo: "ceo@akademo-edu.com",
    easyEmailProvider: "resend",
    preferredSendPath: "easy",
    resendApiKey: "re_akademo_test",
  },
  op_relify: {
    fromName: "Relify",
    fromEmail: "hello@relify.test",
    replyTo: "hello@relify.test",
    easyEmailProvider: "smtp",
    preferredSendPath: "easy",
    smtpHost: "smtp.relify.test",
    smtpPort: 465,
    smtpUser: "hello@relify.test",
    smtpPass: "relify-pass",
  },
});

assert.deepEqual(
  pickSettingsBoard(
    [
      { id: "board_akademo", name: "AKADEMO" },
      { id: "board_relify", name: "Relify" },
    ],
    "board_relify",
  )?.id,
  "board_relify",
);
assert.equal(
  pickSettingsBoard([{ id: "board_akademo", name: "AKADEMO" }], "missing")?.id,
  "board_akademo",
);
console.log("PASS pickSettingsBoard follows the requested sidebar board");

assert.deepEqual(
  resolveBoardProfileBinding(
    { id: "board_relify", name: "Relify", outreachProfileId: "op_relify" },
    [
      { id: "op_akademo", name: "AKADEMO" },
      { id: "op_relify", name: "Relify" },
    ],
    [
      { id: "board_akademo", name: "AKADEMO", outreachProfileId: "op_akademo" },
      { id: "board_relify", name: "Relify", outreachProfileId: "op_relify" },
    ],
  ),
  { kind: "linked", profileId: "op_relify" },
);
assert.deepEqual(
  resolveBoardProfileBinding(
    { id: "board_relify", name: "Relify", outreachProfileId: null },
    [
      { id: "op_akademo", name: "AKADEMO" },
      { id: "op_relify", name: "Relify" },
    ],
    [
      { id: "board_akademo", name: "AKADEMO", outreachProfileId: "op_akademo" },
      { id: "board_relify", name: "Relify", outreachProfileId: null },
    ],
  ),
  { kind: "reuse", profileId: "op_relify" },
);
assert.deepEqual(
  resolveBoardProfileBinding(
    { id: "board_new", name: "New Brand", outreachProfileId: null },
    [{ id: "op_akademo", name: "AKADEMO" }],
    [{ id: "board_new", name: "New Brand", outreachProfileId: null }],
  ),
  { kind: "create" },
);
console.log("PASS Settings board-sync binds the linked or matching profile");

const boards = [
  { id: "board_akademo", outreachProfileId: "op_akademo" },
  { id: "board_relify", outreachProfileId: "op_relify" },
  { id: "board_orphan", outreachProfileId: null },
];
const known = ["op_akademo", "op_relify", "op_empty"];

assert.deepEqual(
  resolveTestSendTarget({
    boards,
    knownProfileIds: known,
    boardId: "board_relify",
    profileId: "op_relify",
  }),
  { ok: true, boardId: "board_relify", profileId: "op_relify" },
);
assert.equal(
  resolveTestSendTarget({
    boards,
    knownProfileIds: known,
    boardId: "board_relify",
    profileId: "op_akademo",
  }).ok,
  false,
  "must not send AKADEMO when Relify is the board",
);
assert.equal(
  resolveTestSendTarget({
    boards,
    knownProfileIds: known,
    boardId: "board_orphan",
  }).ok,
  false,
);
assert.equal(
  resolveTestSendTarget({
    boards,
    knownProfileIds: known,
  }).ok,
  false,
  "missing board/profile must not fall back to activeId",
);
console.log("PASS resolveTestSendTarget stays on the requested board");

const relifyProfile = {
  id: "op_relify",
  name: "Relify",
  displayName: "Relify",
  company: "Relify",
  title: "",
  website: "",
  signature: "Relify team",
  subjectTemplate: "Relify for {company}",
  subjects: { es: "Relify for {company}" },
  pitches: { es: RELIFY_PITCH },
} as OutreachProfile;

const rendered = renderTestPitchForProfile(relifyProfile, "ws");
assert.ok(rendered.body.includes(TEST_SEND_COMPANY), rendered.body);
assert.equal(rendered.body.includes("CEU Sevilla"), false);
assert.ok(rendered.subject.includes(TEST_SEND_COMPANY), rendered.subject);
assert.ok(rendered.body.includes("Sample City"), rendered.body);
assert.ok(rendered.body.includes("example.test"), rendered.body);
assert.equal(rendered.body.includes("AKADEMO"), false);
console.log("PASS TEST placeholders replace company/lead_name without a real lead");

assert.deepEqual(
  renderTestPitchForProfile(
    {
      ...relifyProfile,
      pitches: {},
      subjectTemplate: "",
      subjects: {},
    },
    "ws",
  ),
  TEST_SEND_FALLBACK,
);
console.log("PASS empty pitch falls back to the generic test message");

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
      return { meta: { changes: Number(r.changes) } };
    },
  });
  return {
    prepare: (q: string) => stmt(q),
    batch: async (ss: { run: () => Promise<unknown> }[]) =>
      Promise.all(ss.map((s) => s.run())),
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

const escapedJson = storeJson.replace(/'/g, "''");
const escapedSend = sendMap.replace(/'/g, "''");
sql.exec(
  `INSERT INTO workspaces (id, name, created_at, updated_at, outreach_profiles_json, profile_send_settings_json) VALUES ('ws','T','2026-01-01','2026-01-01','${escapedJson}','${escapedSend}')`,
);
sql.exec(
  "INSERT INTO boards (id, workspace_id, name, outreach_profile_id, created_at, updated_at) VALUES ('board_akademo','ws','AKADEMO','op_akademo','2026-01-01','2026-01-01')",
);
sql.exec(
  "INSERT INTO boards (id, workspace_id, name, outreach_profile_id, created_at, updated_at) VALUES ('board_relify','ws','Relify','op_relify','2026-01-01','2026-01-01')",
);
sql.exec(
  "INSERT INTO boards (id, workspace_id, name, outreach_profile_id, created_at, updated_at) VALUES ('board_empty','ws','Empty','op_empty','2026-01-01','2026-01-01')",
);

const runCols = (
  sql.prepare("PRAGMA table_info(runs)").all() as {
    name: string;
    notnull: number;
    dflt_value: unknown;
  }[]
);
const req = [
  "id",
  ...runCols
    .filter((c) => c.name !== "id" && c.notnull && c.dflt_value == null)
    .map((c) => c.name),
];
const vals = req.map((c) =>
  c === "id"
    ? "'r1'"
    : c === "workspace_id"
      ? "'ws'"
      : c === "board_id"
        ? "'board_relify'"
        : c.endsWith("_count") || c === "count"
          ? "0"
          : "'x'",
);
sql.exec(
  `INSERT INTO runs (${req.join(",")}${req.includes("board_id") ? "" : ",board_id"}) VALUES (${vals.join(",")}${req.includes("board_id") ? "" : ",'board_relify'"})`,
);
sql.exec(
  `INSERT INTO leads (id, run_id, company, emails, source_url, status, created_at, workspace_id, board_id, location)
  VALUES ('L1','r1','CEU Sevilla','["info@ceu.es"]','x','new','2026-11-11','ws','board_relify','Sevilla')`,
);

const store = new D1Store(d1(sql), "ws");
const ctx: Ctx = {
  db: store,
  workspaceId: "ws",
  metered: false,
  userId: "u_alex",
  userEmail: null,
  userName: "Alex",
  scopeToWorkspace: () => store,
};

const relify = await prepareTestSend(ctx, "alexxvives@gmail.com", {
  boardId: "board_relify",
  profileId: "op_relify",
});
assert.equal(relify.ok, true, relify.ok ? "" : relify.error);
if (relify.ok) {
  assert.equal(relify.profileId, "op_relify");
  assert.equal(relify.provider, "smtp");
  assert.equal(relify.fromEmail, "hello@relify.test");
  assert.equal(relify.fromName, "Relify");
  assert.ok(relify.body.includes("Relify"), relify.body);
  assert.ok(relify.body.includes("TEST"), relify.body);
  assert.equal(relify.body.includes("CEU Sevilla"), false, relify.body);
  assert.equal(relify.body.includes("AKADEMO"), false, relify.body);
  assert.equal(relify.subject.includes("CEU Sevilla"), false);
}
console.log("PASS prepareTestSend uses Relify pitch + SMTP, not AKADEMO/CEU Sevilla");

const akademo = await prepareTestSend(ctx, "alexxvives@gmail.com", {
  boardId: "board_akademo",
});
assert.equal(akademo.ok, true, akademo.ok ? "" : akademo.error);
if (akademo.ok) {
  assert.equal(akademo.profileId, "op_akademo");
  assert.equal(akademo.provider, "resend");
  assert.ok(akademo.body.includes("AKADEMO"), akademo.body);
  assert.ok(akademo.body.includes("Buenas TEST"), akademo.body);
  assert.equal(akademo.body.includes("Relify"), false);
}
console.log("PASS prepareTestSend uses AKADEMO pitch + Resend on the AKADEMO board");

const mismatch = await prepareTestSend(ctx, "alexxvives@gmail.com", {
  boardId: "board_relify",
  profileId: "op_akademo",
});
assert.equal(mismatch.ok, false);

const empty = await prepareTestSend(ctx, "alexxvives@gmail.com", {
  boardId: "board_empty",
});
assert.equal(empty.ok, true, empty.ok ? "" : empty.error);
if (empty.ok) {
  assert.equal(empty.subject, TEST_SEND_FALLBACK.subject);
}
console.log("PASS prepareTestSend rejects cross-board profile and falls back when pitch is empty");
