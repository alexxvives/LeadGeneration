/**
 * Wave 3 product upgrades: segment templates, placeholders, finder paths + MX,
 * import dedupe keys, bulk-update, circuit breaker, follow-up cancel, API keys.
 */
import assert from "node:assert/strict";
import { applyPlaceholders, cityFromLocation, websiteDomainOf } from "@/lib/outreach/placeholders";
import {
  draftCopyForLead,
  pitchForLang,
  subjectForLang,
  type OutreachProfile,
} from "@/lib/sender-profile";
import { CONTACT_PATHS, LEGAL_PATHS } from "@/lib/email-finder/crawl";
import { domainHasNoMx, lookupMx } from "@/lib/email-finder/mx";
import { parseSitemapLocs, sitemapContactLinks } from "@/lib/email-finder/sitemap";
import {
  companyKey,
  domainKey,
  keysFromImportRow,
  primaryEmailKey,
} from "@/lib/import-dedupe";
import {
  CIRCUIT_FAILURE_THRESHOLD,
  mailboxIsPaused,
  nextCircuitState,
} from "@/lib/email/circuit-breaker";
import { pickMailboxCandidates, type SmtpMailbox } from "@/lib/email/mailbox-pool";
import {
  followUpDueAt,
  sequenceForSegment,
  shouldCancelSequence,
  threadHeaders,
} from "@/lib/outreach/follow-up-sequence";
import {
  mintApiKey,
  parseScopes,
  scopeForApiPath,
} from "@/lib/api-keys";
import { nextScheduledSendAt, isMadridBusinessHours } from "@/lib/email/send-window";
import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { D1Store } from "@/lib/db/d1-store";
import { LOCAL_WORKSPACE_ID } from "@/lib/db";
import {
  bulkUpdateLeads,
  cancelFollowUpSequence,
  importLeads,
  type Ctx,
} from "@/lib/service";
import type { Lead, Outreach } from "@/lib/types";

const lead = {
  id: "lead_1",
  workspaceId: LOCAL_WORKSPACE_ID,
  boardId: "board_1",
  runId: "run_1",
  company: "Clínica Sol",
  website: "https://www.clinicasol.es/contacto",
  contactName: "María",
  emails: ["hola@clinicasol.es"],
  phones: [],
  location: "Carrer Major 1, Barcelona",
  aboutBlurb: null,
  companyType: "dentistas",
  country: null,
  leadSource: null,
  ownerName: null,
  emailThreadUrl: null,
  lastEmailAt: null,
  lastEmailSummary: null,
  tags: ["vip"],
  fitScore: 80,
  fitReasons: [],
  sourceUrl: "https://clinicasol.es",
  contactMethods: [],
  status: "new",
  crmStage: "new",
  lastContactedAt: null,
  contactedByUserId: null,
  contactedByName: null,
  notes: null,
  followUps: [],
  customFields: {},
  waitingOnUs: false,
  demoDone: false,
  conversationStep: null,
  conversationStepAt: null,
  contactedStep: null,
  createdAt: new Date(0).toISOString(),
} as Lead;

// ── Placeholders + segment templates ──
assert.equal(cityFromLocation("Carrer Major 1, Barcelona"), "Barcelona");
assert.equal(websiteDomainOf("https://www.clinicasol.es/contacto"), "clinicasol.es");
assert.equal(
  applyPlaceholders(
    "Hola {lead_name} de {company} en {city} ({segment}) — {website_domain} / {location}",
    lead,
  ),
  "Hola María de Clínica Sol en Barcelona (dentistas) — clinicasol.es / Carrer Major 1, Barcelona",
);

const profile: OutreachProfile = {
  id: "p1",
  name: "Profile 1",
  displayName: "Alex",
  company: "HERMES",
  title: "",
  website: "",
  signature: "",
  pitches: { es: "Pitch default {company}" },
  subjects: { es: "Default {company}" },
  subjectTemplate: "Default {company}",
  segmentTemplates: {
    dentistas: {
      subjectTemplate: "Seguimiento {segment} {city}",
      pitches: { es: "Pitch dentistas {website_domain}" },
    },
  },
};
assert.equal(pitchForLang(profile, "es", "dentistas"), "Pitch dentistas {website_domain}");
assert.equal(subjectForLang(profile, "es", "dentistas"), "Seguimiento {segment} {city}");
assert.equal(pitchForLang(profile, "es", "abogados"), "Pitch default {company}");
const copy = draftCopyForLead(profile, { ...lead, location: "Barcelona" });
assert.match(copy.offerNotes, /dentistas/);

// ── Finder Catalan/Spanish paths + sitemap + MX ──
for (const p of [
  "/aviso-legal",
  "/avis-legal",
  "/contacto",
  "/contacte",
  "/equipo",
  "/equip",
  "/sobre-nosotros",
  "/qui-som",
  "/politica-de-privacidad",
  "/privacitat",
  "/quienes-somos",
]) {
  assert.ok(
    CONTACT_PATHS.includes(p) || LEGAL_PATHS.includes(p),
    `missing finder path ${p}`,
  );
}
assert.deepEqual(parseSitemapLocs("<urlset><loc>https://clinicasol.es/contacto</loc></urlset>"), [
  "https://clinicasol.es/contacto",
]);
assert.equal(
  sitemapContactLinks(
    "<urlset><loc>https://clinicasol.es/aviso-legal</loc><loc>https://other.com/x</loc></urlset>",
    "https://clinicasol.es",
  )[0]?.kind,
  "legal",
);

const mxFetch: typeof fetch = async (input) => {
  const url = String(input);
  if (url.includes("dead.example")) {
    return new Response(JSON.stringify({ Status: 3, Answer: [] }), { status: 200 });
  }
  return new Response(
    JSON.stringify({
      Status: 0,
      Answer: [{ type: 15, data: "10 mx.clinicasol.es." }],
    }),
    { status: 200 },
  );
};
assert.equal((await lookupMx("clinicasol.es", { fetchImpl: mxFetch })).ok, true);
assert.equal(await domainHasNoMx("https://dead.example", { fetchImpl: mxFetch }), true);
assert.equal(await domainHasNoMx("https://clinicasol.es", { fetchImpl: mxFetch }), false);

// ── Import dedupe keys ──
assert.equal(companyKey("Clínica Sol"), companyKey("clinica sol"));
assert.equal(domainKey("https://www.clinicasol.es"), "clinicasol.es");
assert.equal(domainKey("https://instagram.com/foo"), null);
assert.equal(primaryEmailKey(["Hola@ClinicaSol.es"]), "hola@clinicasol.es");
assert.deepEqual(
  keysFromImportRow({
    company: "Clínica Sol",
    website: "https://clinicasol.es",
    emails: ["hola@clinicasol.es"],
  }),
  { company: companyKey("Clínica Sol"), domain: "clinicasol.es", email: "hola@clinicasol.es" },
);

// ── Circuit breaker ──
assert.equal(CIRCUIT_FAILURE_THRESHOLD, 3);
let state = nextCircuitState({ consecutiveErrors: 0, ok: false, error: "boom" });
assert.equal(state.consecutiveErrors, 1);
assert.equal(state.pausedUntil, null);
state = nextCircuitState({ consecutiveErrors: 2, ok: false, error: "boom" });
assert.equal(state.consecutiveErrors, 3);
assert.ok(state.pausedUntil);
assert.equal(mailboxIsPaused({ pausedUntil: state.pausedUntil }), true);
const pausedMb: SmtpMailbox = {
  id: "mbx_1",
  workspaceId: LOCAL_WORKSPACE_ID,
  profileId: "p1",
  kind: "smtp",
  fromName: null,
  fromEmail: "a@example.com",
  host: "smtp.zoho.eu",
  port: 465,
  username: "a@example.com",
  passEnc: "x",
  enabled: true,
  dailyCap: 10,
  rampStart: null,
  rampSteps: null,
  capOverride: null,
  lastSentAt: null,
  createdAt: new Date(0).toISOString(),
  updatedAt: new Date(0).toISOString(),
  consecutiveErrors: 3,
  pausedUntil: state.pausedUntil,
  lastError: "boom",
};
const pick = pickMailboxCandidates({
  mailboxes: [pausedMb],
  usedToday: {},
  today: "2026-12-19",
});
assert.equal(pick.ok, false);

// ── Send window ──
const fridayNoon = new Date("2026-12-18T12:00:00+01:00");
assert.equal(isMadridBusinessHours(fridayNoon), true);
const scheduled = nextScheduledSendAt(fridayNoon, () => 0);
assert.ok(scheduled.getTime() >= fridayNoon.getTime());

// ── Follow-up auto-stop ──
assert.equal(shouldCancelSequence({ deliveryStatus: "replied" }), true);
assert.equal(shouldCancelSequence({ deliveryStatus: "bounced" }), true);
assert.equal(shouldCancelSequence({ crmStage: "in_conversation" }), true);
assert.equal(shouldCancelSequence({ crmStage: "contacted" }), false);
assert.deepEqual(threadHeaders({ parentMessageId: "<a@x>" }), {
  inReplyTo: "<a@x>",
  references: "<a@x>",
});
assert.ok(followUpDueAt("2026-12-01T00:00:00.000Z", 3).startsWith("2026-12-04"));
assert.equal(
  sequenceForSegment(
    {
      followUpSequence: [{ delayDays: 3, subject: "A", body: "B" }],
      segmentSequences: {
        dentistas: [{ delayDays: 7, subject: "S", body: "T" }],
      },
    },
    "Dentistas",
  )[0]?.delayDays,
  7,
);

// ── API keys: email:send is opt-in; alias send scopes and REST send stay denied ──
assert.deepEqual(parseScopes(["leads:read", "email:send"]), [
  "leads:read",
  "email:send",
]);
assert.throws(() => parseScopes(["leads:read", "send"]));
assert.throws(() => parseScopes(["outreach:send"]));
const sendMint = await mintApiKey({
  workspaceId: "ws",
  name: "bot",
  scopes: ["email:send"],
});
assert.equal(sendMint.record.scopes.includes("email:send"), true);
assert.equal(
  sendMint.record.scopes.includes("leads:write"),
  false,
  "email:send is never implied by another scope",
);
assert.equal(scopeForApiPath("/api/send", "POST"), "deny-send");
assert.equal(scopeForApiPath("/api/send/test", "POST"), "deny-send");
assert.equal(scopeForApiPath("/api/outreach/drain-scheduled", "POST"), "deny-send");
assert.equal(scopeForApiPath("/api/leads", "GET"), "leads:read");
assert.equal(scopeForApiPath("/api/leads/bulk-update", "POST"), "leads:write");
assert.equal(scopeForApiPath("/api/dashboard", "GET"), "metrics:read");
assert.equal(scopeForApiPath("/api/boards/b1/find-emails", "POST"), "enrich:run");
const minted = await mintApiKey({
  workspaceId: LOCAL_WORKSPACE_ID,
  name: "agent",
  scopes: ["leads:read", "metrics:read"],
});
assert.ok(minted.secret.startsWith("hm_"));
assert.equal(minted.record.scopes.includes("leads:read"), true);

// ── Bulk update + sequence cancel + import dedupe against D1 ──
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
sql.exec(
  "INSERT INTO workspaces (id, name, created_at, updated_at, plan_id, leads_used_this_month, resets_at) VALUES ('ws','Wave3','2026-07-21','2026-07-21','agency',0,'2099-01-01T00:00:00.000Z')",
);
sql.exec(
  "INSERT INTO boards (id, workspace_id, name, created_at, updated_at) VALUES ('board_1','ws','LUMIA','2026-01-01','2026-01-01')",
);
sql.exec(
  "INSERT INTO runs (id, workspace_id, board_id, niche, status, mode, provider, lead_count, created_at) VALUES ('run_1','ws','board_1','dentistas','complete','demo','demo',1,'2026-01-01')",
);
const db = new D1Store(d1(sql) as never, "ws");
const ctx: Ctx = {
  db,
  workspaceId: "ws",
  metered: false,
  userId: "local",
  userEmail: "local@demo.hermes",
  userName: "Local",
  scopeToWorkspace: () => db,
};
await db.createLeads([{ ...lead, workspaceId: "ws", id: "lead_bulk", tags: ["old"] }]);
const bulk = await bulkUpdateLeads(ctx, {
  ids: ["lead_bulk"],
  crmStage: "contacted",
  addTags: ["wave3"],
  removeTags: ["old"],
  companyType: "fisios",
});
assert.equal(bulk.updated, 1);
const updated = await db.getLead("lead_bulk");
assert.equal(updated?.crmStage, "contacted");
assert.equal(updated?.companyType, "fisios");
assert.deepEqual(updated?.tags, ["wave3"]);

const seqDraft: Outreach = {
  id: "out_seq",
  workspaceId: "ws",
  leadId: "lead_bulk",
  runId: "run_1",
  toEmail: "hola@clinicasol.es",
  subject: "Follow",
  body: "Hi",
  status: "draft",
  deliveryStatus: "unknown",
  sentAt: null,
  error: null,
  sequenceStep: 1,
  mailboxId: "mbx_1",
  inReplyTo: "<parent@hermes>",
  referencesHeader: "<parent@hermes>",
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};
await db.upsertOutreach(seqDraft);
const stored = await db.getOutreach("out_seq");
assert.equal(stored?.sequenceStep, 1);
assert.equal(stored?.inReplyTo, "<parent@hermes>");
assert.equal((await db.listOpenSequenceDrafts("lead_bulk")).length, 1);
assert.equal(await cancelFollowUpSequence(ctx, "lead_bulk"), 1);
assert.equal((await db.listOpenSequenceDrafts("lead_bulk")).length, 0);

const first = await importLeads(
  ctx,
  [
    {
      company: "Clinica Nova",
      website: "https://clinicanova.es",
      emails: ["info@clinicanova.es"],
      phones: [],
      location: "Girona",
    },
  ],
  { boardId: "board_1" },
);
assert.equal(first.imported, 1);
const again = await importLeads(
  ctx,
  [
    {
      company: "Different Name SL",
      website: "https://www.clinicanova.es/contacto",
      emails: ["other@clinicanova.es"],
      phones: [],
      location: "Girona",
    },
  ],
  { boardId: "board_1" },
);
assert.equal(again.imported, 0, "same website domain must merge/skip");

const byEmail = await importLeads(
  ctx,
  [
    {
      company: "Another Brand",
      website: "https://another-brand.es",
      emails: ["info@clinicanova.es"],
      phones: [],
      location: "Girona",
    },
  ],
  { boardId: "board_1" },
);
assert.equal(byEmail.imported, 0, "same primary email must merge/skip");

console.log("wave3-product tests passed");
