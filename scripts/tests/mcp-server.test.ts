/**
 * Stateless Hermes MCP: auth, protocol, tools, workspace isolation, opt-in send.
 */
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { mintApiKey } from "@/lib/api-keys";
import { D1Store } from "@/lib/db/d1-store";
import { handleMcpHttp } from "@/lib/mcp/protocol";
import { collectKeys } from "@/lib/mcp/sanitize";
import { mcpToolNames } from "@/lib/mcp/tools";
import type { McpRuntime } from "@/lib/mcp/types";
import type { Lead } from "@/lib/types";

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

const sql = new DatabaseSync(":memory:");
for (const f of readdirSync("migrations").filter((x) => x.endsWith(".sql")).sort()) {
  try {
    sql.exec(readFileSync(`migrations/${f}`, "utf8"));
  } catch {
    /* D1-only */
  }
}

function insertWorkspace(id: string, name: string) {
  sql.exec(
    `INSERT INTO workspaces (id, name, created_at, updated_at, plan_id, leads_used_this_month, resets_at)
     VALUES ('${id}','${name}','2026-07-21','2026-07-21','agency',0,'2099-01-01T00:00:00.000Z')`,
  );
}

insertWorkspace("ws_a", "Alpha");
insertWorkspace("ws_b", "Beta");
sql.exec(
  "INSERT INTO boards (id, workspace_id, name, created_at, updated_at) VALUES ('board_a','ws_a','Alpha Board','2026-01-01','2026-01-01')",
);
sql.exec(
  "INSERT INTO boards (id, workspace_id, name, created_at, updated_at) VALUES ('board_b','ws_b','Secret Board','2026-01-01','2026-01-01')",
);
sql.exec(
  "INSERT INTO boards (id, workspace_id, name, created_at, updated_at) VALUES ('board_send','ws_a','Send Board','2026-01-01','2026-01-01')",
);
sql.exec(
  "INSERT INTO runs (id, workspace_id, board_id, niche, status, mode, provider, lead_count, created_at) VALUES ('run_a','ws_a','board_a','dentistas','complete','demo','demo',1,'2026-01-01')",
);
sql.exec(
  "INSERT INTO runs (id, workspace_id, board_id, niche, status, mode, provider, lead_count, created_at) VALUES ('run_b','ws_b','board_b','secret','complete','demo','demo',1,'2026-01-01')",
);
sql.exec(
  "INSERT INTO runs (id, workspace_id, board_id, niche, status, mode, provider, lead_count, created_at) VALUES ('run_send','ws_a','board_send','dentistas','complete','demo','demo',1,'2026-01-01')",
);

const binding = d1(sql);
const dbA = new D1Store(binding as never, "ws_a");
const dbB = new D1Store(binding as never, "ws_b");

const runtime: McpRuntime = {
  lookupDb: dbA,
  dbForWorkspace: (id) => new D1Store(binding as never, id),
  metered: false,
};

const leadA = {
  id: "lead_a",
  workspaceId: "ws_a",
  boardId: "board_a",
  runId: "run_a",
  company: "Clínica Sol",
  website: "https://clinicasol.es",
  contactName: "María",
  emails: ["hola@clinicasol.es", "info@clinicasol.es"],
  phones: ["600000000"],
  location: "Barcelona",
  aboutBlurb: null,
  companyType: "dentistas",
  tags: [],
  fitScore: 80,
  fitReasons: [],
  sourceUrl: "https://clinicasol.es",
  contactMethods: [],
  status: "new",
  crmStage: "new",
  lastContactedAt: null,
  contactedByUserId: null,
  contactedByName: null,
  notes: "call Friday",
  followUps: [],
  customFields: {},
  waitingOnUs: false,
  demoDone: false,
  conversationStep: null,
  conversationStepAt: null,
  createdAt: new Date(0).toISOString(),
} as Lead;

await dbA.createLeads([
  leadA,
  {
    ...leadA,
    id: "lead_send",
    boardId: "board_send",
    runId: "run_send",
    company: "Demo Clinic",
    emails: ["demo@clinicasol.es"],
  },
]);
await dbB.createLeads([
  {
    ...leadA,
    id: "lead_b",
    workspaceId: "ws_b",
    boardId: "board_b",
    runId: "run_b",
    company: "Other Tenant SL",
  },
]);

sql.exec(
  `UPDATE workspaces SET outreach_profiles_json = '${JSON.stringify({
    activeId: "op_a",
    profiles: [
      {
        id: "op_a",
        name: "Alpha pitch",
        displayName: "Alex",
        company: "HERMES",
        title: "",
        website: "",
        signature: "Alex",
        subjectTemplate: "Hola {company}",
        subjects: { es: "Hola {company}" },
        pitches: { es: "Pitch secreto" },
        templateLang: "es",
        aiPersonalize: false,
      },
      {
        id: "op_send",
        name: "Send pitch",
        displayName: "Alex",
        company: "HERMES",
        title: "",
        website: "",
        signature: "Alex",
        subjectTemplate: "Hola {company}",
        subjects: { es: "Hola {company}" },
        pitches: { es: "Pitch de prueba" },
        templateLang: "es",
        aiPersonalize: false,
      },
    ],
  }).replace(/'/g, "''")}',
  profile_send_settings_json = '${JSON.stringify({
    op_a: {
      fromName: "Alex",
      fromEmail: "alex@example.com",
      easyEmailProvider: "smtp",
      resendApiKey: "re_secret_should_never_leak",
      mailerooApiKey: "maileroo_secret",
      smtpPass: "smtp-password-secret",
      smtpHost: "smtp.zoho.eu",
      smtpUser: "alex@example.com",
    },
    op_send: {
      fromName: "Alex",
      fromEmail: "alex@example.com",
      easyEmailProvider: "resend",
    },
  }).replace(/'/g, "''")}'
  WHERE id = 'ws_a'`,
);
sql.exec(
  "UPDATE boards SET outreach_profile_id = 'op_a' WHERE id = 'board_a'",
);
sql.exec(
  "UPDATE boards SET outreach_profile_id = 'op_send', email_verify_enabled = 0 WHERE id = 'board_send'",
);
sql.exec(
  `INSERT INTO smtp_mailboxes
    (id, workspace_id, profile_id, from_name, from_email, host, port, username, pass_enc, enabled, daily_cap, created_at, updated_at)
   VALUES ('mbx_a','ws_a','op_a','Alex','alex@example.com','smtp.zoho.eu',465,'alex@example.com','enc:super-secret-pass',1,20,'2026-01-01','2026-01-01')`,
);

const fullKey = await mintApiKey({
  workspaceId: "ws_a",
  name: "full",
  scopes: [
    "leads:read",
    "leads:write",
    "boards:read",
    "boards:write",
    "enrich:run",
    "metrics:read",
    "outreach:write",
    "tasks:write",
  ],
});
await dbA.saveApiKey(fullKey.record);

const readKey = await mintApiKey({
  workspaceId: "ws_a",
  name: "reader",
  scopes: ["leads:read", "boards:read", "metrics:read"],
});
await dbA.saveApiKey(readKey.record);

const revoked = await mintApiKey({
  workspaceId: "ws_a",
  name: "revoked",
  scopes: ["leads:read"],
});
await dbA.saveApiKey(revoked.record);
await dbA.revokeApiKey(revoked.record.id);

const sendKey = await mintApiKey({
  workspaceId: "ws_a",
  name: "sender",
  scopes: ["leads:read", "boards:read", "email:send"],
});
await dbA.saveApiKey(sendKey.record);

async function mcp(
  body: unknown,
  opts?: { key?: string | null; method?: string },
): Promise<{ status: number; json: unknown; text: string }> {
  const headers = new Headers({
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  });
  if (opts?.key) headers.set("Authorization", `Bearer ${opts.key}`);
  const res = await handleMcpHttp(
    new Request("https://leadgeneration.alexxvives.workers.dev/api/mcp", {
      method: opts?.method ?? "POST",
      headers,
      body: opts?.method && opts.method !== "POST" ? undefined : JSON.stringify(body),
    }),
    runtime,
  );
  const text = await res.text();
  let json: unknown = null;
  if (text) {
    try {
      json = JSON.parse(text) as unknown;
    } catch {
      json = text;
    }
  }
  return { status: res.status, json, text };
}

function rpc(method: string, params?: unknown, id: number | string = 1) {
  return { jsonrpc: "2.0", id, method, params };
}

function toolPayload(json: unknown): unknown {
  const result = (json as { result?: { content?: Array<{ text?: string }> } }).result;
  const text = result?.content?.[0]?.text;
  assert.ok(text, "tool result text");
  return JSON.parse(text) as unknown;
}

// Auth
assert.equal((await mcp(rpc("ping"), { key: null })).status, 401);
assert.equal((await mcp(rpc("ping"), { key: "hm_not_a_real_key" })).status, 401);
assert.equal((await mcp(rpc("ping"), { key: revoked.secret })).status, 401);

const ping = await mcp(rpc("ping"), { key: fullKey.secret });
assert.equal(ping.status, 200);
assert.deepEqual((ping.json as { result: unknown }).result, {});

const init = await mcp(
  rpc("initialize", {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: { name: "test", version: "0" },
  }),
  { key: fullKey.secret },
);
assert.equal(init.status, 200);
const initResult = (init.json as { result: { protocolVersion: string; serverInfo: { name: string }; capabilities: { tools: unknown } } }).result;
assert.equal(initResult.protocolVersion, "2025-03-26");
assert.equal(initResult.serverInfo.name, "hermes-mcp");
assert.deepEqual(initResult.capabilities.tools, {});

const initOld = await mcp(
  rpc("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "t", version: "0" } }),
  { key: fullKey.secret },
);
assert.equal(
  (initOld.json as { result: { protocolVersion: string } }).result.protocolVersion,
  "2024-11-05",
);

const note = await mcp(
  { jsonrpc: "2.0", method: "notifications/initialized" },
  { key: fullKey.secret },
);
assert.equal(note.status, 202);

const listed = await mcp(rpc("tools/list"), { key: fullKey.secret });
assert.equal(listed.status, 200);
const tools = (listed.json as { result: { tools: Array<{ name: string; inputSchema: { type: string } }> } }).result.tools;
assert.ok(tools.length >= 20);
for (const t of tools) {
  assert.equal(t.inputSchema.type, "object");
}
assert.ok(tools.some((t) => t.name === "save_lead_draft"));
assert.ok(tools.some((t) => t.name === "list_mailboxes"));
assert.ok(tools.some((t) => t.name === "send_lead_email"));
assert.ok(tools.some((t) => t.name === "send_test_email"));
assert.ok(mcpToolNames().includes("send_lead_email"));
assert.ok(mcpToolNames().includes("send_test_email"));

const boards = await mcp(
  rpc("tools/call", { name: "list_boards", arguments: {} }),
  { key: fullKey.secret },
);
const boardData = toolPayload(boards.json) as { boards: Array<{ id: string; name: string }> };
assert.equal(boardData.boards.some((b) => b.id === "board_a"), true);
assert.equal(boardData.boards.some((b) => b.id === "board_b"), false);

const isolated = await mcp(
  rpc("tools/call", { name: "get_board", arguments: { board_id: "board_b" } }),
  { key: fullKey.secret },
);
const isolatedBody = isolated.json as { result: { isError?: boolean } };
assert.equal(isolatedBody.result.isError, true);

const leadGet = await mcp(
  rpc("tools/call", { name: "get_lead", arguments: { lead_id: "lead_b" } }),
  { key: fullKey.secret },
);
assert.equal((leadGet.json as { result: { isError?: boolean } }).result.isError, true);

const denied = await mcp(
  rpc("tools/call", { name: "create_board", arguments: { name: "Nope" } }),
  { key: readKey.secret },
);
assert.equal((denied.json as { result: { isError?: boolean } }).result.isError, true);
assert.match(
  String((toolPayload(denied.json) as { error: string }).error),
  /scope/,
);

const created = await mcp(
  rpc("tools/call", { name: "create_board", arguments: { name: "MCP Board" } }),
  { key: fullKey.secret },
);
const createdBoard = toolPayload(created.json) as { board: { name: string } };
assert.equal(createdBoard.board.name, "MCP Board");

const updated = await mcp(
  rpc("tools/call", {
    name: "update_lead",
    arguments: { lead_id: "lead_a", primary_email: "info@clinicasol.es", notes: "mcp note" },
  }),
  { key: fullKey.secret },
);
const updatedLead = toolPayload(updated.json) as {
  lead: { emails: Array<{ email: string; primary: boolean }>; notes: string };
};
assert.equal(updatedLead.lead.emails[0]?.email, "info@clinicasol.es");
assert.equal(updatedLead.lead.emails[0]?.primary, true);
assert.equal(updatedLead.lead.notes, "mcp note");

const draft = await mcp(
  rpc("tools/call", {
    name: "save_lead_draft",
    arguments: { lead_id: "lead_a", subject: "Hello", body: "Body copy" },
  }),
  { key: fullKey.secret },
);
const draftBody = toolPayload(draft.json) as { outreach: { status: string; subject: string } };
assert.equal(draftBody.outreach.status, "draft");
assert.equal(draftBody.outreach.subject, "Hello");

const profile = await mcp(
  rpc("tools/call", { name: "get_outreach_profile", arguments: { board_id: "board_a" } }),
  { key: fullKey.secret },
);
const profileText = JSON.stringify(toolPayload(profile.json));
assert.equal(profileText.includes("re_secret_should_never_leak"), false);
assert.equal(profileText.includes("smtp-password-secret"), false);
assert.equal(profileText.includes("maileroo_secret"), false);
const profileKeys = collectKeys(toolPayload(profile.json));
for (const k of ["smtpPass", "resendApiKey", "mailerooApiKey", "passEnc", "keyHash"]) {
  assert.equal(profileKeys.has(k), false, `secret field leaked: ${k}`);
}

const boxes = await mcp(
  rpc("tools/call", { name: "list_mailboxes", arguments: { board_id: "board_a" } }),
  { key: fullKey.secret },
);
const boxData = toolPayload(boxes.json) as {
  mailboxes: Array<{ email: string; provider: string; dailyCap: number }>;
};
assert.equal(boxData.mailboxes[0]?.email, "alex@example.com");
const boxText = JSON.stringify(boxData);
assert.equal(boxText.includes("enc:super-secret-pass"), false);
assert.equal(boxText.includes("super-secret-pass"), false);
const boxKeys = collectKeys(boxData);
assert.equal(boxKeys.has("passEnc"), false);
assert.equal(boxKeys.has("username"), false);

const metrics = await mcp(
  rpc("tools/call", { name: "get_board_metrics", arguments: { board_id: "board_a" } }),
  { key: fullKey.secret },
);
const metricData = toolPayload(metrics.json) as { totalLeads: number };
assert.ok(metricData.totalLeads >= 1);

const sendDeniedLead = await mcp(
  rpc("tools/call", { name: "send_lead_email", arguments: { lead_id: "lead_a" } }),
  { key: fullKey.secret },
);
assert.equal((sendDeniedLead.json as { result: { isError?: boolean } }).result.isError, true);
assert.match(
  String((toolPayload(sendDeniedLead.json) as { error: string }).error),
  /email:send|scope/,
);

const sendDeniedTest = await mcp(
  rpc("tools/call", {
    name: "send_test_email",
    arguments: { board_id: "board_send", to_email: "alex@akademo-edu.com" },
  }),
  { key: fullKey.secret },
);
assert.equal((sendDeniedTest.json as { result: { isError?: boolean } }).result.isError, true);
assert.match(
  String((toolPayload(sendDeniedTest.json) as { error: string }).error),
  /email:send|scope/,
);

const isolatedSend = await mcp(
  rpc("tools/call", { name: "send_lead_email", arguments: { lead_id: "lead_b" } }),
  { key: sendKey.secret },
);
assert.equal((isolatedSend.json as { result: { isError?: boolean } }).result.isError, true);
assert.match(
  String((toolPayload(isolatedSend.json) as { error: string }).error),
  /not found/i,
);

const isolatedTest = await mcp(
  rpc("tools/call", {
    name: "send_test_email",
    arguments: { board_id: "board_b", to_email: "alex@example.com" },
  }),
  { key: sendKey.secret },
);
assert.equal((isolatedTest.json as { result: { isError?: boolean } }).result.isError, true);
assert.match(
  String((toolPayload(isolatedTest.json) as { error: string }).error),
  /not found/i,
);

const draftSend = await mcp(
  rpc("tools/call", {
    name: "save_lead_draft",
    arguments: {
      lead_id: "lead_send",
      subject: "Hola Demo Clinic",
      body: "Buenas Demo Clinic, pitch de prueba.",
    },
  }),
  { key: fullKey.secret },
);
assert.equal((toolPayload(draftSend.json) as { outreach: { status: string } }).outreach.status, "draft");

const sentLead = await mcp(
  rpc("tools/call", {
    name: "send_lead_email",
    arguments: { lead_id: "lead_send" },
  }),
  { key: sendKey.secret },
);
const sentLeadBody = toolPayload(sentLead.json) as {
  sent?: boolean;
  leadId?: string;
  to?: string;
  subject?: string;
  error?: string;
};
assert.equal(
  (sentLead.json as { result: { isError?: boolean } }).result.isError ?? false,
  false,
  sentLeadBody.error ?? "send_lead_email should pass scope checks",
);
assert.equal(sentLeadBody.sent, true);
assert.equal(sentLeadBody.leadId, "lead_send");
assert.equal(sentLeadBody.to, "demo@clinicasol.es");
assert.equal(sentLeadBody.subject, "Hola Demo Clinic");
const sentLeadText = JSON.stringify(sentLeadBody);
assert.equal(sentLeadText.includes("re_secret_should_never_leak"), false);
assert.equal(sentLeadText.includes("smtp-password-secret"), false);
assert.equal(sentLeadText.includes("maileroo_secret"), false);
const sentLeadKeys = collectKeys(sentLeadBody);
for (const k of ["smtpPass", "resendApiKey", "mailerooApiKey", "passEnc", "keyHash"]) {
  assert.equal(sentLeadKeys.has(k), false, `secret field leaked: ${k}`);
}

const resent = await mcp(
  rpc("tools/call", {
    name: "send_lead_email",
    arguments: { lead_id: "lead_send" },
  }),
  { key: sendKey.secret },
);
assert.equal((resent.json as { result: { isError?: boolean } }).result.isError, true);
assert.match(
  String((toolPayload(resent.json) as { error: string }).error),
  /Already sent/,
);

const testSend = await mcp(
  rpc("tools/call", {
    name: "send_test_email",
    arguments: { board_id: "board_send", to_email: "alex@akademo-edu.com" },
  }),
  { key: sendKey.secret },
);
const testSendBody = toolPayload(testSend.json) as {
  sent?: boolean;
  error?: string;
};
assert.equal(
  (testSend.json as { result: { isError?: boolean } }).result.isError ?? false,
  false,
  testSendBody.error ?? "send_test_email should pass scope checks",
);
assert.equal(testSendBody.sent, true);
const testSendText = JSON.stringify(testSendBody);
assert.equal(testSendText.includes("re_secret_should_never_leak"), false);
assert.equal(testSendText.includes("smtp-password-secret"), false);
const testSendKeys = collectKeys(testSendBody);
for (const k of ["smtpPass", "resendApiKey", "mailerooApiKey", "passEnc", "keyHash"]) {
  assert.equal(testSendKeys.has(k), false, `secret field leaked: ${k}`);
}

const get = await mcp({}, { key: fullKey.secret, method: "GET" });
assert.equal(get.status, 405);

const del = await mcp({}, { key: fullKey.secret, method: "DELETE" });
assert.equal(del.status, 405);

const opt = await handleMcpHttp(
  new Request("https://leadgeneration.alexxvives.workers.dev/api/mcp", {
    method: "OPTIONS",
  }),
  runtime,
);
assert.equal(opt.status, 204);
assert.equal(opt.headers.get("Access-Control-Allow-Origin"), "*");

const touched = await dbA.listApiKeys();
assert.ok(touched.find((k) => k.id === fullKey.record.id)?.lastUsedAt);

console.log("mcp-server tests passed");
