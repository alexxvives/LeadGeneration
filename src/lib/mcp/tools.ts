/**
 * Hermes MCP tools. Every mutation goes through service helpers; every
 * query is scoped to the API key workspace. Send tools require the
 * explicit opt-in `email:send` scope and reuse the studio send pipeline.
 */
import { z } from "zod";
import {
  keyHasScope,
  keyHasScopeOrLegacy,
  type ApiKeyScope,
  type WorkspaceApiKey,
} from "@/lib/api-keys";
import { MAX_LEAD_EMAILS, sanitizeEmailList } from "@/lib/email/address";
import { madridDay, effectiveCap, mailboxKind } from "@/lib/email/mailbox-pool";
import { mailboxIsPaused } from "@/lib/email/circuit-breaker";
import {
  resolveProfileSendSettings,
  toPublicProfileSendSettings,
} from "@/lib/email/profile-send-settings";
import { crawlForEmails } from "@/lib/email-finder/crawl";
import {
  DEFAULT_BATCH,
  runFindEmailsBatch,
} from "@/lib/email-finder/batch";
import { newId, nowIso } from "@/lib/id";
import {
  boardDeliverabilityStats,
  boardEngagementStats,
  createBoard,
  createTask,
  deleteLead,
  draftOutreach,
  editOutreach,
  findDuplicateLeads,
  getLeadWithOutreach,
  importLeads,
  listDueFollowUps,
  listTasks,
  sendApprovedOutreach,
  sendTestEmail,
  updateBoard,
  updateLeadCrm,
  updateTask,
  updateWorkspaceEmailSettings,
  type Ctx,
} from "@/lib/service";
import { applyInterestFilter } from "@/lib/outreach/interest";
import {
  pitchForLang,
  profileFromWorkspaceJson,
  resolveSignature,
  subjectForLang,
  type OutreachProfile,
} from "@/lib/sender-profile";
import type {
  Lead,
  LeadStatus,
  Outreach,
  TaskStatus,
} from "@/lib/types";
import { normalizeCrmStage } from "@/lib/types";
import {
  applyTagDelta,
  assertSubstageForStage,
  leadSchemaCatalog,
  nextActionOf,
  parseContactMethodsStrict,
  parseLeadSubstageStrict,
  parseCountry,
  parseCrmStageStrict,
  parseHttpUrl,
  parseIsoDate,
  parseLeadOwner,
  parseLeadSource,
  parseTags,
} from "@/lib/lead-fields";
import { rankLeadSearch } from "@/lib/lead-search";
import { stripSecrets } from "./sanitize";
import type { McpToolContext, McpToolDefinition, McpToolResult } from "./types";

const CRM_STAGES = [
  "new",
  "contacted",
  "in_conversation",
  "closed",
  "not_interested",
] as const;

const LEAD_STATUSES = [
  "new",
  "queued",
  "approved",
  "sent",
  "rejected",
  "failed",
] as const;

const TASK_STATUSES = ["todo", "in_progress", "ongoing", "completed"] as const;

const LANGS = ["en", "es", "fr", "it", "de", "pt", "pl"] as const;

const FIND_EMAILS_CAP = 25;

export class McpToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "McpToolError";
  }
}

type ToolHandler = (
  args: Record<string, unknown>,
  tc: McpToolContext,
) => Promise<unknown>;

interface RegisteredTool extends McpToolDefinition {
  handler: ToolHandler;
}

function schema(
  properties: Record<string, unknown>,
  required: string[] = [],
): Record<string, unknown> {
  return {
    type: "object",
    properties,
    required,
    additionalProperties: false,
  };
}

const str = (description: string) => ({ type: "string", description });
const bool = (description: string) => ({ type: "boolean", description });
const num = (description: string) => ({ type: "number", description });
const strArr = (description: string) => ({
  type: "array",
  items: { type: "string" },
  description,
});

function textResult(data: unknown, isError = false): McpToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(stripSecrets(data)) }],
    ...(isError ? { isError: true } : {}),
  };
}

function parseArgs<T>(schemaZod: z.ZodType<T>, args: unknown): T {
  const parsed = schemaZod.safeParse(args ?? {});
  if (!parsed.success) {
    throw new McpToolError(parsed.error.issues[0]?.message ?? "Invalid arguments");
  }
  return parsed.data;
}

async function ownedBoard(ctx: Ctx, boardId: string) {
  const board = await ctx.db.getBoard(boardId);
  if (!board || board.workspaceId !== ctx.workspaceId) {
    throw new McpToolError("Board not found");
  }
  return board;
}

async function ownedLead(ctx: Ctx, leadId: string): Promise<Lead> {
  const lead = await ctx.db.getLead(leadId);
  if (!lead || (lead.workspaceId && lead.workspaceId !== ctx.workspaceId)) {
    throw new McpToolError("Lead not found");
  }
  return lead;
}

function emailsWithPrimary(lead: Lead) {
  return lead.emails.map((email, i) => ({
    email,
    primary: i === 0,
  }));
}

function publicLead(lead: Lead, outreach: Outreach | null) {
  return {
    id: lead.id,
    boardId: lead.boardId,
    runId: lead.runId,
    company: lead.company,
    website: lead.website,
    contactName: lead.contactName,
    emails: emailsWithPrimary(lead),
    phones: lead.phones,
    location: lead.location,
    aboutBlurb: lead.aboutBlurb,
    companyType: lead.companyType,
    country: lead.country ?? null,
    leadSource: lead.leadSource ?? null,
    ownerName: lead.ownerName ?? null,
    tags: lead.tags,
    status: lead.status,
    crmStage: lead.crmStage,
    conversationStep: lead.conversationStep,
    contactedStep: lead.contactedStep ?? null,
    substage:
      lead.crmStage === "contacted"
        ? (lead.contactedStep ?? "sent")
        : lead.conversationStep,
    contactMethods: lead.contactMethods,
    notes: lead.notes,
    followUps: lead.followUps,
    nextAction: nextActionOf(lead.followUps)?.note ?? null,
    nextActionDue: nextActionOf(lead.followUps)?.due ?? null,
    emailThreadUrl: lead.emailThreadUrl ?? null,
    lastEmailAt: lead.lastEmailAt ?? null,
    lastEmailSummary: lead.lastEmailSummary ?? null,
    waitingOnUs: lead.waitingOnUs,
    contactedByName: lead.contactedByName,
    createdAt: lead.createdAt,
    firstOpenedAt: outreach?.firstOpenedAt ?? null,
    openCount: outreach?.openCount ?? 0,
    open_count: outreach?.openCount ?? 0,
    real_open_count: outreach?.realOpenCount ?? 0,
    lastOpenedAt: outreach?.lastOpenedAt ?? outreach?.firstOpenedAt ?? null,
    firstClickedAt: outreach?.firstClickedAt ?? null,
    clickCount: outreach?.clickCount ?? 0,
    bounceReason: outreach?.bounceReason ?? null,
    draft: outreach
      ? {
          id: outreach.id,
          toEmail: outreach.toEmail,
          subject: outreach.subject,
          body: outreach.body,
          status: outreach.status,
          deliveryStatus: outreach.deliveryStatus,
          sentAt: outreach.sentAt,
          firstOpenedAt: outreach.firstOpenedAt ?? null,
          openCount: outreach.openCount ?? 0,
          open_count: outreach.openCount ?? 0,
          real_open_count: outreach.realOpenCount ?? 0,
          lastOpenedAt: outreach.lastOpenedAt ?? outreach.firstOpenedAt ?? null,
          firstClickedAt: outreach.firstClickedAt ?? null,
          clickCount: outreach.clickCount ?? 0,
          bounceReason: outreach.bounceReason ?? null,
        }
      : null,
  };
}

function profileSummary(
  profile: OutreachProfile | null,
  send: ReturnType<typeof toPublicProfileSendSettings> | null,
) {
  if (!profile) {
    return {
      profileId: null,
      name: null,
      language: null,
      aiPersonalize: false,
      subject: null,
      body: null,
      signOff: null,
      senderDisplayName: send?.fromName ?? null,
      senderEmail: send?.fromEmail ?? null,
      senderProvider: send?.easyEmailProvider ?? null,
    };
  }
  const lang = profile.templateLang ?? "es";
  return {
    profileId: profile.id,
    name: profile.name,
    language: lang,
    aiPersonalize: Boolean(profile.aiPersonalize),
    subject: subjectForLang(profile, lang) || profile.subjectTemplate || null,
    body: pitchForLang(profile, lang) || null,
    signOff: resolveSignature(profile),
    senderDisplayName: send?.fromName ?? profile.displayName ?? null,
    senderEmail: send?.fromEmail ?? null,
    senderProvider: send?.easyEmailProvider ?? null,
  };
}

async function boardProfileView(ctx: Ctx, boardId: string) {
  const board = await ownedBoard(ctx, boardId);
  const ws = await ctx.db.getWorkspace(ctx.workspaceId);
  const profile = profileFromWorkspaceJson(
    ws?.outreachProfilesJson,
    board.outreachProfileId,
  );
  const resolved = ws
    ? resolveProfileSendSettings(ws, board.outreachProfileId)
    : null;
  const send = resolved
    ? toPublicProfileSendSettings(resolved.settings)
    : null;
  return { board, profile, send, summary: profileSummary(profile, send) };
}

const leadWriteZod = z.object({
  company: z.string().min(1).max(200).optional(),
  website: z.string().max(500).nullable().optional(),
  location: z.string().max(400).nullable().optional(),
  stage: z.string().optional(),
  substage: z.string().nullable().optional(),
  conversation_step: z.string().nullable().optional(),
  status: z.enum(LEAD_STATUSES).optional(),
  notes: z.string().nullable().optional(),
  emails: z.array(z.string()).max(MAX_LEAD_EMAILS).optional(),
  phones: z.array(z.string().max(40)).max(5).optional(),
  contact_name: z.string().max(120).nullable().optional(),
  company_type: z.string().max(120).nullable().optional(),
  about_blurb: z.string().max(2000).nullable().optional(),
  about: z.string().max(2000).nullable().optional(),
  contact_methods: z.array(z.string()).optional(),
  tags: z.array(z.string()).optional(),
  add_tags: z.array(z.string()).optional(),
  remove_tags: z.array(z.string()).optional(),
  country: z.string().max(80).nullable().optional(),
  source: z.string().nullable().optional(),
  owner: z.string().nullable().optional(),
  next_action: z.string().max(500).nullable().optional(),
  next_action_due: z.string().max(10).nullable().optional(),
  email_thread_url: z.string().max(2000).nullable().optional(),
  last_email_at: z.string().max(32).nullable().optional(),
  last_email_summary: z.string().max(280).nullable().optional(),
});

type LeadWriteInput = z.infer<typeof leadWriteZod>;

function crmPatchFromMcp(
  input: LeadWriteInput,
  current: Lead,
): Parameters<typeof updateLeadCrm>[2] {
  const stage = input.stage !== undefined ? parseCrmStageStrict(input.stage) : undefined;
  const subRaw =
    input.substage !== undefined ? input.substage : input.conversation_step;
  const stageAfter = stage ?? current.crmStage;
  const parsedSubstage =
    subRaw !== undefined ? parseLeadSubstageStrict(subRaw, stageAfter) : undefined;
  const stepAfter =
    parsedSubstage !== undefined
      ? parsedSubstage
      : stageAfter === "contacted"
        ? current.contactedStep
        : current.conversationStep;
  if (parsedSubstage !== undefined || stage !== undefined) {
    assertSubstageForStage(stageAfter, stepAfter);
  }
  const about =
    input.about_blurb !== undefined ? input.about_blurb : input.about;
  const tags =
    input.tags !== undefined || input.add_tags || input.remove_tags
      ? applyTagDelta(current.tags ?? [], {
          tags: input.tags !== undefined ? parseTags(input.tags) : undefined,
          addTags: input.add_tags,
          removeTags: input.remove_tags,
        })
      : undefined;
  const patch: Parameters<typeof updateLeadCrm>[2] = {};
  if (input.company !== undefined) patch.company = input.company;
  if (input.website !== undefined) patch.website = input.website;
  if (input.location !== undefined) patch.location = input.location;
  if (stage !== undefined) patch.crmStage = stage;
  if (parsedSubstage !== undefined) {
    if (stageAfter === "contacted") {
      patch.contactedStep = parsedSubstage as "sent" | "opened" | "clicked" | null;
    } else {
      patch.conversationStep = parsedSubstage as typeof current.conversationStep;
    }
  }
  if (input.notes !== undefined) patch.notes = input.notes;
  if (input.emails !== undefined) patch.emails = input.emails;
  if (input.phones !== undefined) patch.phones = input.phones;
  if (input.contact_name !== undefined) patch.contactName = input.contact_name;
  if (input.company_type !== undefined) patch.companyType = input.company_type;
  if (about !== undefined) patch.aboutBlurb = about;
  if (input.contact_methods !== undefined) {
    patch.contactMethods = parseContactMethodsStrict(input.contact_methods);
  }
  if (tags !== undefined) patch.tags = tags;
  if (input.country !== undefined) patch.country = parseCountry(input.country);
  if (input.source !== undefined) patch.leadSource = parseLeadSource(input.source);
  if (input.owner !== undefined) patch.ownerName = parseLeadOwner(input.owner);
  if (input.next_action !== undefined) patch.nextAction = input.next_action;
  if (input.next_action_due !== undefined) {
    patch.nextActionDue = parseIsoDate(input.next_action_due, "next_action_due");
  }
  if (input.email_thread_url !== undefined) {
    patch.emailThreadUrl = parseHttpUrl(
      input.email_thread_url,
      "email_thread_url",
    );
  }
  if (input.last_email_at !== undefined) {
    patch.lastEmailAt = parseIsoDate(input.last_email_at, "last_email_at");
  }
  if (input.last_email_summary !== undefined) {
    patch.lastEmailSummary = input.last_email_summary;
  }
  return patch;
}

async function findBoardLead(
  ctx: Ctx,
  boardId: string,
  company: string,
  emails?: string[],
): Promise<Lead | null> {
  const leads = await ctx.db.listLeads({ boardId });
  const key = company.trim().toLowerCase();
  const byName = leads.find((l) => l.company.trim().toLowerCase() === key);
  if (byName) return byName;
  const primary = emails?.find((e) => e.trim())?.trim().toLowerCase();
  if (!primary) return null;
  return (
    leads.find((l) => l.emails.some((e) => e.trim().toLowerCase() === primary)) ??
    null
  );
}

function reorderPrimary(emails: string[], primary: string): string[] {
  const clean = sanitizeEmailList(emails);
  const target = primary.trim().toLowerCase();
  const idx = clean.findIndex((e) => e === target);
  if (idx <= 0) {
    if (idx === 0) return clean;
    const parsed = sanitizeEmailList([primary, ...clean]);
    return parsed;
  }
  return [clean[idx]!, ...clean.filter((_, i) => i !== idx)];
}

async function upsertProfileStore(
  ctx: Ctx,
  boardId: string,
  patch: {
    subject?: string;
    body?: string;
    signOff?: string;
    language?: (typeof LANGS)[number];
    aiPersonalize?: boolean;
  },
) {
  const { board, profile } = await boardProfileView(ctx, boardId);
  const ws = await ctx.db.getWorkspace(ctx.workspaceId);
  let store: { profiles: OutreachProfile[]; activeId: string | null } = {
    profiles: [],
    activeId: null,
  };
  if (ws?.outreachProfilesJson?.trim()) {
    try {
      const parsed = JSON.parse(ws.outreachProfilesJson) as {
        profiles?: OutreachProfile[];
        activeId?: string | null;
      };
      store = {
        profiles: Array.isArray(parsed.profiles) ? parsed.profiles : [],
        activeId: parsed.activeId ?? null,
      };
    } catch {
      store = { profiles: [], activeId: null };
    }
  }

  const lang = patch.language ?? profile?.templateLang ?? "es";
  let current =
    (board.outreachProfileId
      ? store.profiles.find((p) => p.id === board.outreachProfileId)
      : null) ??
    profile ??
    null;

  if (!current) {
    current = {
      id: newId("op"),
      name: board.name,
      displayName: "",
      company: "",
      title: "",
      website: "",
      signature: "",
      subjectTemplate: "",
      subjects: {},
      pitches: {},
    };
    store.profiles.push(current);
    store.activeId = store.activeId ?? current.id;
    await updateBoard(ctx, board.id, { outreachProfileId: current.id });
  }

  const next: OutreachProfile = {
    ...current,
    templateLang: lang,
    signature: patch.signOff !== undefined ? patch.signOff : current.signature,
    aiPersonalize:
      patch.aiPersonalize !== undefined
        ? patch.aiPersonalize
        : current.aiPersonalize,
    subjectTemplate:
      patch.subject !== undefined ? patch.subject : current.subjectTemplate,
    subjects: {
      ...current.subjects,
      ...(patch.subject !== undefined ? { [lang]: patch.subject } : {}),
    },
    pitches: {
      ...current.pitches,
      ...(patch.body !== undefined ? { [lang]: patch.body } : {}),
    },
  };

  store.profiles = store.profiles.some((p) => p.id === next.id)
    ? store.profiles.map((p) => (p.id === next.id ? next : p))
    : [...store.profiles, next];

  await updateWorkspaceEmailSettings(ctx, {
    outreachProfilesJson: JSON.stringify(store),
  });
  return boardProfileView(ctx, boardId);
}

async function saveDraft(
  ctx: Ctx,
  leadId: string,
  subject: string,
  body: string,
): Promise<Outreach> {
  const lead = await ownedLead(ctx, leadId);
  const existing = await ctx.db.getOutreachByLead(lead.id);
  if (
    existing &&
    existing.status !== "sent" &&
    existing.status !== "sending" &&
    existing.status !== "uncertain"
  ) {
    const edited = await editOutreach(ctx, existing.id, { subject, body });
    if (!edited) throw new McpToolError("Could not save draft");
    if (lead.status === "new") {
      await ctx.db.updateLead(lead.id, { status: "queued" });
    }
    return edited;
  }
  if (existing?.status === "sending" || existing?.status === "uncertain") {
    throw new McpToolError("Lead has an in-flight send; draft is locked");
  }
  const now = nowIso();
  const outreach: Outreach = {
    id: newId("out"),
    workspaceId: ctx.workspaceId,
    leadId: lead.id,
    runId: lead.runId,
    toEmail: lead.emails.find((e) => e.trim())?.trim() || null,
    subject,
    body,
    status: "draft",
    deliveryStatus: "unknown",
    sentAt: null,
    error: null,
    createdAt: now,
    updatedAt: now,
  };
  await ctx.db.upsertOutreach(outreach);
  await ctx.db.updateLead(lead.id, { status: "queued" });
  return outreach;
}

async function resolveFromAddress(
  ctx: Ctx,
  lead: Lead,
  outreach: Outreach,
): Promise<string | null> {
  if (outreach.mailboxEmail?.trim()) return outreach.mailboxEmail.trim();
  const ws = await ctx.db.getWorkspace(ctx.workspaceId);
  const board = lead.boardId ? await ctx.db.getBoard(lead.boardId) : null;
  const resolved = ws
    ? resolveProfileSendSettings(ws, board?.outreachProfileId)
    : null;
  return resolved?.settings.fromEmail?.trim() || null;
}

async function prepareLeadOutreachForSend(
  ctx: Ctx,
  lead: Lead,
  input: {
    subject?: string;
    body?: string;
    to_email?: string;
    force?: boolean;
  },
): Promise<Outreach> {
  let outreach = await ctx.db.getOutreachByLead(lead.id);
  if (outreach?.status === "sending" || outreach?.status === "uncertain") {
    throw new McpToolError("Lead has an in-flight or uncertain send");
  }
  if (outreach?.status === "sent" && !input.force) {
    throw new McpToolError("Already sent");
  }

  const subject = input.subject?.trim();
  const body = input.body?.trim();
  if (subject || body) {
    const nextSubject = subject || outreach?.subject;
    const nextBody = body || outreach?.body;
    if (!nextSubject || !nextBody) {
      throw new McpToolError("subject and body are required when no draft exists");
    }
    outreach = await saveDraft(ctx, lead.id, nextSubject, nextBody);
  } else if (!outreach || outreach.status === "sent") {
    const drafted = await draftOutreach(ctx, lead.id);
    if (!drafted || drafted.status === "sent") {
      throw new McpToolError("No draft to send");
    }
    outreach = drafted;
  }

  const toEmail =
    input.to_email?.trim() ||
    outreach.toEmail?.trim() ||
    lead.emails.find((e) => e.trim())?.trim() ||
    "";
  if (toEmail && toEmail !== outreach.toEmail) {
    const edited = await editOutreach(ctx, outreach.id, { toEmail });
    if (!edited) throw new McpToolError("Could not set recipient");
    outreach = edited;
  }
  return outreach;
}

const TOOLS: RegisteredTool[] = [
  {
    name: "list_boards",
    description:
      "List boards in this workspace with lead counts and a non-secret outreach profile summary.",
    inputSchema: schema({}),
    handler: async (_args, { ctx, requireScope }) => {
      requireScope("boards:read");
      const [boards, counts] = await Promise.all([
        ctx.db.listBoards(),
        ctx.db.countLeadsByBoard(),
      ]);
      const ws = await ctx.db.getWorkspace(ctx.workspaceId);
      return {
        boards: boards.map((b) => {
          const profile = profileFromWorkspaceJson(
            ws?.outreachProfilesJson,
            b.outreachProfileId,
          );
          const c = counts[b.id] ?? {
            total: 0,
            contacted: 0,
            sent: 0,
            closed: 0,
          };
          return {
            id: b.id,
            name: b.name,
            outreachProfileId: b.outreachProfileId,
            emailVerifyEnabled: b.emailVerifyEnabled,
            openTrackingEnabled: b.openTrackingEnabled,
            signatureWebsiteUrl: b.signatureWebsiteUrl,
            signatureUtmEnabled: b.signatureUtmEnabled,
            followupEnabled: b.followupEnabled,
            followupDelayDays: b.followupDelayDays,
            followupTemplate: b.followupTemplate,
            dailySendCap: b.dailySendCap,
            leadCount: c.total,
            contactedCount: c.contacted,
            sentCount: c.sent,
            closedCount: c.closed,
            createdAt: b.createdAt,
            updatedAt: b.updatedAt,
            outreachProfile: profile
              ? {
                  id: profile.id,
                  name: profile.name,
                  language: profile.templateLang ?? null,
                  aiPersonalize: Boolean(profile.aiPersonalize),
                }
              : null,
          };
        }),
      };
    },
  },
  {
    name: "get_board",
    description:
      "Get one board plus a non-secret outreach profile summary (no provider keys) and the lead field catalog (stages, substages, sources, owners, date format YYYY-MM-DD).",
    inputSchema: schema({ board_id: str("Board id") }, ["board_id"]),
    handler: async (args, { ctx, requireScope }) => {
      requireScope("boards:read");
      const { board_id } = parseArgs(
        z.object({ board_id: z.string().min(1) }),
        args,
      );
      const view = await boardProfileView(ctx, board_id);
      const counts = await ctx.db.countLeadsByBoard();
      const c = counts[view.board.id] ?? {
        total: 0,
        contacted: 0,
        sent: 0,
        closed: 0,
      };
      return {
        board: {
          id: view.board.id,
          name: view.board.name,
          outreachProfileId: view.board.outreachProfileId,
          emailVerifyEnabled: view.board.emailVerifyEnabled,
          openTrackingEnabled: view.board.openTrackingEnabled,
          signatureWebsiteUrl: view.board.signatureWebsiteUrl,
          signatureUtmEnabled: view.board.signatureUtmEnabled,
          followupEnabled: view.board.followupEnabled,
          followupDelayDays: view.board.followupDelayDays,
          followupTemplate: view.board.followupTemplate,
          dailySendCap: view.board.dailySendCap,
          leadCount: c.total,
          contactedCount: c.contacted,
          sentCount: c.sent,
          closedCount: c.closed,
          createdAt: view.board.createdAt,
          updatedAt: view.board.updatedAt,
        },
        outreachProfile: view.summary,
        leadSchema: leadSchemaCatalog(),
      };
    },
  },
  {
    name: "get_lead_schema",
    description:
      "Discover writable lead fields and allowed values: stages (new | contacted | in_conversation | closed | not_interested), substages (evaluating_pre_demo | waiting_on_demo | evaluating_post_demo | onboarding | unresponsive when stage is in_conversation; sent | opened | clicked when stage is contacted), contact methods, sources (web | becon | outreach | direct_email), owners (Alex | Ona), and date format YYYY-MM-DD.",
    inputSchema: schema({}),
    handler: async (_args, { requireScope }) => {
      requireScope("leads:read");
      return leadSchemaCatalog();
    },
  },
  {
    name: "create_board",
    description: "Create a board in this workspace.",
    inputSchema: schema(
      {
        name: str("Board name"),
        outreach_profile_id: str("Optional outreach profile id"),
      },
      ["name"],
    ),
    handler: async (args, { ctx, requireScope }) => {
      requireScope("boards:write", "leads:write");
      const input = parseArgs(
        z.object({
          name: z.string().min(1).max(80),
          outreach_profile_id: z.string().min(1).max(80).optional(),
        }),
        args,
      );
      const board = await createBoard(ctx, input.name, {
        outreachProfileId: input.outreach_profile_id,
      });
      return { board };
    },
  },
  {
    name: "update_board",
    description: "Rename a board or update its outreach profile / verify flag.",
    inputSchema: schema(
      {
        board_id: str("Board id"),
        name: str("New board name"),
        outreach_profile_id: str("Outreach profile id, or empty to clear"),
        email_verify_enabled: bool("Verify recipient emails before send"),
        open_tracking_enabled: bool(
          "Maileroo open/click tracking. Default on. Tracking pixels can hurt cold-email deliverability.",
        ),
        signature_website_url: str(
          "Signature website URL used for per-lead UTM links",
        ),
        signature_utm_enabled: bool(
          "Wrap the signature website host with per-lead UTMs on HTML sends",
        ),
        followup_enabled: bool(
          "One follow-up per lead after the first send. Off by default. Refuses to turn on without working reply detection.",
        ),
        followup_delay_days: num("Days after the first send (5–7, default 6)"),
        followup_template: str(
          "2–3 line follow-up body. {{company}} and {{contact}} allowed. No links.",
        ),
        daily_send_cap: num(
          "Hard daily send cap when the board has no mailbox pool. Follow-ups share this cap.",
        ),
      },
      ["board_id"],
    ),
    handler: async (args, { ctx, requireScope }) => {
      requireScope("boards:write", "leads:write");
      const input = parseArgs(
        z.object({
          board_id: z.string().min(1),
          name: z.string().min(1).max(80).optional(),
          outreach_profile_id: z.string().max(80).nullable().optional(),
          email_verify_enabled: z.boolean().optional(),
          open_tracking_enabled: z.boolean().optional(),
          signature_website_url: z.string().max(300).nullable().optional(),
          signature_utm_enabled: z.boolean().optional(),
          followup_enabled: z.boolean().optional(),
          followup_delay_days: z.number().int().min(5).max(7).optional(),
          followup_template: z.string().max(800).optional(),
          daily_send_cap: z.number().int().min(1).max(500).optional(),
        }),
        args,
      );
      await ownedBoard(ctx, input.board_id);
      const board = await updateBoard(ctx, input.board_id, {
        name: input.name,
        outreachProfileId: input.outreach_profile_id,
        emailVerifyEnabled: input.email_verify_enabled,
        openTrackingEnabled: input.open_tracking_enabled,
        signatureWebsiteUrl: input.signature_website_url,
        signatureUtmEnabled: input.signature_utm_enabled,
        followupEnabled: input.followup_enabled,
        followupDelayDays: input.followup_delay_days,
        followupTemplate: input.followup_template,
        dailySendCap: input.daily_send_cap,
      });
      return { board };
    },
  },
  {
    name: "list_leads",
    description:
      "List leads with optional board, CRM stage, status, email, text, and interest filters. Search matches company, contact name, email, phone, and website; ignores accents and case; tolerates small typos; ranks stronger matches first. Each row includes stage, substage, About, contact methods, tags, country, source, owner, next action, email-thread fields, phones, firstOpenedAt, openCount, open_count, real_open_count, lastOpenedAt, firstClickedAt, clickCount, and bounceReason. Opens/clicks are Maileroo-only. min_opens / min_clicks / real_opens_only / sort=opens|clicks|last_opened filter the call list.",
    inputSchema: schema({
      board_id: str("Filter by board id"),
      stage: str("CRM stage: new | contacted | in_conversation | closed | not_interested"),
      status: str("Email workflow status"),
      has_email: bool("When true, only leads with at least one email"),
      search: str(
        "Ranked search across company, contact name, email, phone, and website. Accent-insensitive.",
      ),
      min_opens: num("Minimum open count"),
      min_clicks: num("Minimum click count"),
      real_opens_only: bool("Only leads with at least one non-automatic open"),
      sort: str("opens | clicks | last_opened"),
      limit: num("Page size (default 50, max 200)"),
      offset: num("Rows to skip"),
    }),
    handler: async (args, { ctx, requireScope }) => {
      requireScope("leads:read");
      const input = parseArgs(
        z.object({
          board_id: z.string().min(1).optional(),
          stage: z.enum(CRM_STAGES).optional(),
          status: z.enum(LEAD_STATUSES).optional(),
          has_email: z.boolean().optional(),
          search: z.string().max(200).optional(),
          min_opens: z.number().int().min(0).optional(),
          min_clicks: z.number().int().min(0).optional(),
          real_opens_only: z.boolean().optional(),
          sort: z.enum(["opens", "clicks", "last_opened"]).optional(),
          limit: z.number().int().min(1).max(200).optional(),
          offset: z.number().int().min(0).optional(),
        }),
        args,
      );
      if (input.board_id) await ownedBoard(ctx, input.board_id);
      const limit = input.limit ?? 50;
      const offset = input.offset ?? 0;
      let leads = await ctx.db.listLeads(
        input.board_id ? { boardId: input.board_id } : undefined,
      );
      if (input.stage) {
        leads = leads.filter((l) => normalizeCrmStage(l.crmStage) === input.stage);
      }
      if (input.status) {
        leads = leads.filter((l) => l.status === input.status);
      }
      if (input.has_email === true) {
        leads = leads.filter((l) => l.emails.some((e) => e.trim()));
      } else if (input.has_email === false) {
        leads = leads.filter((l) => !l.emails.some((e) => e.trim()));
      }
      const q = input.search?.trim();
      if (q) {
        const rankedSearch = rankLeadSearch(leads, q, leads.length);
        leads = rankedSearch.map((hit) => hit.lead);
      }
      const outreachRows = await ctx.db.listOutreachByLeadIds(
        leads.map((l) => l.id),
      );
      const outreachByLead = new Map<string, Outreach>();
      for (const o of outreachRows) {
        if (!outreachByLead.has(o.leadId)) outreachByLead.set(o.leadId, o);
      }
      const interest = {
        minOpens: input.min_opens,
        minClicks: input.min_clicks,
        realOpensOnly: input.real_opens_only,
        sort: input.sort ?? null,
      };
      let ranked = leads.map((l) => ({
        ...l,
        outreach: outreachByLead.get(l.id) ?? null,
      }));
      ranked = applyInterestFilter(ranked, interest);
      const total = ranked.length;
      const page = ranked.slice(offset, offset + limit);
      return {
        total,
        limit,
        offset,
        leads: page.map((l) => publicLead(l, l.outreach)),
      };
    },
  },
  {
    name: "find_duplicate_leads",
    description:
      "Find possible duplicate leads in this workspace (optionally one board) by email, normalized phone, website/domain, or a similar accent-insensitive company name. Read-only: never merges or deletes.",
    inputSchema: schema({
      board_id: str("Limit to one board"),
      exclude_lead_id: str("Ignore this lead id (when editing)"),
      company: str("Company name"),
      emails: strArr("Email addresses"),
      phones: strArr("Phone numbers"),
      website: str("Website or domain"),
    }),
    handler: async (args, { ctx, requireScope }) => {
      requireScope("leads:read");
      const input = parseArgs(
        z.object({
          board_id: z.string().min(1).optional(),
          exclude_lead_id: z.string().min(1).optional(),
          company: z.string().max(200).optional(),
          emails: z.array(z.string().max(200)).max(20).optional(),
          phones: z.array(z.string().max(40)).max(10).optional(),
          website: z.string().max(500).optional(),
        }),
        args,
      );
      if (input.board_id) await ownedBoard(ctx, input.board_id);
      const matches = await findDuplicateLeads(
        ctx,
        {
          company: input.company,
          emails: input.emails,
          phones: input.phones,
          website: input.website,
        },
        { boardId: input.board_id, excludeId: input.exclude_lead_id },
      );
      return { matches };
    },
  },
  {
    name: "get_lead",
    description:
      "Full lead record: company, emails with primary flag, phones, stage, substage, About, contact methods, tags, country, source, owner, next action + due date (YYYY-MM-DD), email-thread URL / last email date / summary, notes, draft, recent activity, firstOpenedAt, openCount, open_count, real_open_count, lastOpenedAt, firstClickedAt, clickCount, bounceReason. Opens/clicks are Maileroo-only.",
    inputSchema: schema({ lead_id: str("Lead id") }, ["lead_id"]),
    handler: async (args, { ctx, requireScope }) => {
      requireScope("leads:read");
      const { lead_id } = parseArgs(
        z.object({ lead_id: z.string().min(1) }),
        args,
      );
      await ownedLead(ctx, lead_id);
      const row = await getLeadWithOutreach(ctx, lead_id);
      if (!row) throw new McpToolError("Lead not found");
      return {
        lead: publicLead(row, row.outreach),
        activity: (row.followUps ?? []).slice(0, 20),
      };
    },
  },
  {
    name: "create_lead",
    description:
      "Add a lead to a board. Skips duplicates by company name, website domain, or primary email. Writable fields match the studio drawer: stage, substage, About, contact_methods, tags, country, source (web|becon|outreach|direct_email), owner (Alex|Ona), next_action + next_action_due (YYYY-MM-DD), email_thread_url (http/https), last_email_at (YYYY-MM-DD), last_email_summary. Call get_lead_schema for allowed values.",
    inputSchema: schema(
      {
        board_id: str("Board id"),
        company: str("Company name"),
        website: str("Website URL"),
        emails: strArr("Email addresses; first is primary"),
        phones: strArr("Phone numbers"),
        contact_name: str("Contact person"),
        location: str("Address or city"),
        company_type: str("Business category"),
        about_blurb: str("About / company blurb"),
        about: str("Alias of about_blurb"),
        stage: str("CRM stage: new | contacted | in_conversation | closed | not_interested"),
        substage: str("in_conversation step, or sent | opened | clicked when stage is contacted"),
        conversation_step: str("Alias of substage"),
        contact_methods: strArr("email | phone | contact_form | instagram | whatsapp | organic"),
        tags: strArr("Replace tags"),
        country: str("ISO country code or country name"),
        source: str("web | becon | outreach | direct_email"),
        owner: str("Alex | Ona"),
        next_action: str("Next action / follow-up note"),
        next_action_due: str("YYYY-MM-DD due date for the next action"),
        email_thread_url: str("http(s) URL of the email thread"),
        last_email_at: str("YYYY-MM-DD of the last email"),
        last_email_summary: str("Short last-email summary"),
        notes: str("Notes. MCP stores them with an AI: prefix."),
      },
      ["board_id", "company"],
    ),
    handler: async (args, { ctx, requireScope }) => {
      requireScope("leads:write");
      const input = parseArgs(
        leadWriteZod.extend({
          board_id: z.string().min(1),
          company: z.string().min(1).max(200),
        }),
        args,
      );
      await ownedBoard(ctx, input.board_id);
      crmPatchFromMcp(input, {
        crmStage: "new",
        conversationStep: null,
        tags: [],
        followUps: [],
      } as unknown as Lead);
      const result = await importLeads(
        ctx,
        [
          {
            company: input.company,
            website: input.website,
            emails: input.emails,
            phones: input.phones,
            contactName: input.contact_name,
            location: input.location,
            companyType: input.company_type,
          },
        ],
        { boardId: input.board_id },
      );
      const lead = await findBoardLead(
        ctx,
        input.board_id,
        input.company,
        input.emails,
      );
      if (lead) {
        const patch = crmPatchFromMcp(input, lead);
        await updateLeadCrm(ctx, lead.id, patch);
      }
      const fresh = lead ? await getLeadWithOutreach(ctx, lead.id) : null;
      const duplicateWarnings = await findDuplicateLeads(
        ctx,
        {
          company: input.company,
          emails: input.emails,
          phones: input.phones,
          website: input.website,
        },
        { boardId: input.board_id, excludeId: lead?.id },
      );
      return {
        imported: result.imported,
        merged: result.merged,
        skipped: result.skipped,
        boardId: result.boardId,
        duplicate: result.imported === 0,
        duplicateWarnings,
        lead: fresh ? publicLead(fresh, fresh.outreach) : null,
      };
    },
  },
  {
    name: "bulk_create_leads",
    description:
      "Import multiple leads into a board with the same dedupe rules as the studio importer. Each row accepts the same writable fields as create_lead (stage, substage, About, contact_methods, tags, country, source, owner, next action, email-thread fields).",
    inputSchema: schema(
      {
        board_id: str("Board id"),
        leads: {
          type: "array",
          description: "Lead rows (max 100)",
          items: {
            type: "object",
            properties: {
              company: { type: "string" },
              website: { type: "string" },
              emails: { type: "array", items: { type: "string" } },
              phones: { type: "array", items: { type: "string" } },
              contact_name: { type: "string" },
              location: { type: "string" },
              company_type: { type: "string" },
              about_blurb: { type: "string" },
              stage: { type: "string" },
              substage: { type: "string" },
              contact_methods: { type: "array", items: { type: "string" } },
              tags: { type: "array", items: { type: "string" } },
              country: { type: "string" },
              source: { type: "string" },
              owner: { type: "string" },
              next_action: { type: "string" },
              next_action_due: { type: "string" },
              email_thread_url: { type: "string" },
              last_email_at: { type: "string" },
              last_email_summary: { type: "string" },
            },
          },
        },
      },
      ["board_id", "leads"],
    ),
    handler: async (args, { ctx, requireScope }) => {
      requireScope("leads:write");
      const input = parseArgs(
        z.object({
          board_id: z.string().min(1),
          leads: z
            .array(
              leadWriteZod.extend({
                company: z.string().max(200).optional().default(""),
              }),
            )
            .min(1)
            .max(100),
        }),
        args,
      );
      await ownedBoard(ctx, input.board_id);
      for (const row of input.leads) {
        crmPatchFromMcp(row, {
          crmStage: "new",
          conversationStep: null,
          tags: [],
          followUps: [],
        } as unknown as Lead);
      }
      const result = await importLeads(
        ctx,
        input.leads.map((r) => ({
          company: r.company ?? "",
          website: r.website,
          emails: r.emails,
          phones: r.phones,
          contactName: r.contact_name,
          location: r.location,
          companyType: r.company_type,
        })),
        { boardId: input.board_id },
      );
      const duplicateWarnings: Array<{
        company: string;
        matches: Awaited<ReturnType<typeof findDuplicateLeads>>;
      }> = [];
      for (const row of input.leads) {
        const lead = await findBoardLead(
          ctx,
          input.board_id,
          row.company ?? "",
          row.emails,
        );
        if (!lead) continue;
        await updateLeadCrm(ctx, lead.id, crmPatchFromMcp(row, lead));
        const matches = await findDuplicateLeads(
          ctx,
          {
            company: row.company,
            emails: row.emails,
            phones: row.phones,
            website: row.website,
          },
          { boardId: input.board_id, excludeId: lead.id },
        );
        if (matches.length > 0) {
          duplicateWarnings.push({ company: row.company ?? "", matches });
        }
      }
      return {
        imported: result.imported,
        merged: result.merged,
        skipped: result.skipped,
        processed: result.processed,
        boardId: result.boardId,
        duplicateWarnings,
      };
    },
  },
  {
    name: "update_lead",
    description:
      "Update lead fields the studio drawer can edit. `primary_email` reorders emails so Outreach To stays in sync. Stage/substage are validated against the board pipeline. Tags: `tags` replaces, `add_tags` / `remove_tags` adjust. Next action uses the soonest pending follow-up; dates are YYYY-MM-DD. email_thread_url must be http(s).",
    inputSchema: schema(
      {
        lead_id: str("Lead id"),
        company: str("Company name"),
        website: str("Website"),
        location: str("Location"),
        stage: str("CRM stage: new | contacted | in_conversation | closed | not_interested"),
        substage: str("in_conversation step, or sent | opened | clicked when stage is contacted"),
        conversation_step: str("Alias of substage"),
        status: str("Email workflow status"),
        notes: str("Notes. MCP stores them with an AI: prefix."),
        emails: strArr("Replace the email list"),
        primary_email: str("Move this address to the primary (first) slot"),
        phones: strArr("Replace phone list"),
        contact_name: str("Contact name"),
        company_type: str("Business category"),
        about_blurb: str("About / company blurb"),
        about: str("Alias of about_blurb"),
        contact_methods: strArr("email | phone | contact_form | instagram | whatsapp | organic"),
        tags: strArr("Replace tags"),
        add_tags: strArr("Tags to add"),
        remove_tags: strArr("Tags to remove"),
        country: str("ISO country code or country name"),
        source: str("web | becon | outreach | direct_email"),
        owner: str("Alex | Ona"),
        next_action: str("Next action / follow-up note; null marks the current one done"),
        next_action_due: str("YYYY-MM-DD due date"),
        email_thread_url: str("http(s) conversation URL. Hermes fills this after a send; an explicit value wins until the next email event"),
        last_email_at: str("YYYY-MM-DD of the last email. Hermes fills this after a send; an explicit value wins until the next email event"),
        last_email_summary: str("Short last-email summary. Hermes fills this after a send; an explicit value wins until the next email event"),
      },
      ["lead_id"],
    ),
    handler: async (args, { ctx, requireScope }) => {
      requireScope("leads:write");
      const input = parseArgs(
        leadWriteZod.extend({
          lead_id: z.string().min(1),
          primary_email: z.string().min(3).max(200).optional(),
        }),
        args,
      );
      const lead = await ownedLead(ctx, input.lead_id);
      let emails = input.emails ?? lead.emails;
      if (input.primary_email) {
        emails = reorderPrimary(emails, input.primary_email);
      }
      const patch = crmPatchFromMcp(input, lead);
      if (input.emails !== undefined || input.primary_email) {
        patch.emails = emails;
      }
      const updated = await updateLeadCrm(ctx, lead.id, patch);
      if (!updated) throw new McpToolError("Lead not found");
      if (input.status && input.status !== updated.status) {
        await ctx.db.updateLead(lead.id, { status: input.status as LeadStatus });
      }
      const fresh = await getLeadWithOutreach(ctx, lead.id);
      if (!fresh) throw new McpToolError("Lead not found");
      const duplicateWarnings = await findDuplicateLeads(
        ctx,
        {
          company: fresh.company,
          emails: fresh.emails,
          phones: fresh.phones,
          website: fresh.website,
        },
        { boardId: fresh.boardId, excludeId: fresh.id },
      );
      return { lead: publicLead(fresh, fresh.outreach), duplicateWarnings };
    },
  },
  {
    name: "bulk_update_leads",
    description:
      "Batch-update many leads with the same writable fields as update_lead (stage, substage, About, contact_methods, tags, next action, email-thread fields, source, owner, country).",
    inputSchema: schema(
      {
        lead_ids: strArr("Lead ids (max 200)"),
        stage: str("CRM stage"),
        substage: str("in_conversation step, or sent | opened | clicked when stage is contacted"),
        conversation_step: str("Alias of substage"),
        status: str("Email workflow status"),
        notes: str("Notes to set on each lead. MCP stores them with an AI: prefix."),
        company_type: str("Business category"),
        about_blurb: str("About"),
        contact_methods: strArr("Contact methods"),
        tags: strArr("Replace tags"),
        add_tags: strArr("Tags to add"),
        remove_tags: strArr("Tags to remove"),
        country: str("Country"),
        source: str("web | becon | outreach | direct_email"),
        owner: str("Alex | Ona"),
        next_action: str("Next action"),
        next_action_due: str("YYYY-MM-DD"),
        email_thread_url: str("http(s) email thread URL"),
        last_email_at: str("YYYY-MM-DD"),
        last_email_summary: str("Last email summary"),
      },
      ["lead_ids"],
    ),
    handler: async (args, { ctx, requireScope }) => {
      requireScope("leads:write");
      const input = parseArgs(
        leadWriteZod.extend({
          lead_ids: z.array(z.string().min(1)).min(1).max(200),
        }),
        args,
      );
      let updated = 0;
      let matched = 0;
      for (const id of input.lead_ids) {
        const lead = await ctx.db.getLead(id);
        if (!lead || (lead.workspaceId && lead.workspaceId !== ctx.workspaceId)) {
          continue;
        }
        matched++;
        await updateLeadCrm(ctx, id, crmPatchFromMcp(input, lead));
        if (input.status) {
          await ctx.db.updateLead(id, { status: input.status });
        }
        updated++;
      }
      return { updated, requested: input.lead_ids.length, matched };
    },
  },
  {
    name: "delete_lead",
    description: "Delete a lead in this workspace.",
    inputSchema: schema({ lead_id: str("Lead id") }, ["lead_id"]),
    handler: async (args, { ctx, requireScope }) => {
      requireScope("leads:write");
      const { lead_id } = parseArgs(
        z.object({ lead_id: z.string().min(1) }),
        args,
      );
      await ownedLead(ctx, lead_id);
      const ok = await deleteLead(ctx, lead_id);
      if (!ok) throw new McpToolError("Lead not found");
      return { ok: true, lead_id };
    },
  },
  {
    name: "get_outreach_profile",
    description:
      "Read a board pitch template and sender display identity. Never returns provider secrets.",
    inputSchema: schema({ board_id: str("Board id") }, ["board_id"]),
    handler: async (args, { ctx, requireScope }) => {
      requireScope("boards:read");
      const { board_id } = parseArgs(
        z.object({ board_id: z.string().min(1) }),
        args,
      );
      const view = await boardProfileView(ctx, board_id);
      return { boardId: board_id, profile: view.summary };
    },
  },
  {
    name: "update_outreach_profile",
    description:
      "Update a board pitch template (subject, body, sign-off, language, AI personalize). Does not send.",
    inputSchema: schema(
      {
        board_id: str("Board id"),
        subject: str("Subject template"),
        body: str("Body / pitch template"),
        sign_off: str("Sign-off / signature"),
        language: str("Template language: en es fr it de pt pl"),
        ai_personalize: bool("Rewrite drafts per lead with AI"),
      },
      ["board_id"],
    ),
    handler: async (args, { ctx, requireScope }) => {
      requireScope("outreach:write", "leads:write");
      const input = parseArgs(
        z.object({
          board_id: z.string().min(1),
          subject: z.string().max(300).optional(),
          body: z.string().max(12000).optional(),
          sign_off: z.string().max(2000).optional(),
          language: z.enum(LANGS).optional(),
          ai_personalize: z.boolean().optional(),
        }),
        args,
      );
      const view = await upsertProfileStore(ctx, input.board_id, {
        subject: input.subject,
        body: input.body,
        signOff: input.sign_off,
        language: input.language,
        aiPersonalize: input.ai_personalize,
      });
      return { boardId: input.board_id, profile: view.summary };
    },
  },
  {
    name: "list_outreach_queue",
    description:
      "List leads ready for a first email on a board (crmStage new or status queued). Filter all / email / phone. Does not include due follow-ups — use list_due_followups. Does not send.",
    inputSchema: schema(
      {
        board_id: str("Board id"),
        filter: str("all | email | phone"),
        drafted_only: bool("Only leads that already have a draft"),
        limit: num("Max rows (default 50, max 200)"),
      },
      ["board_id"],
    ),
    handler: async (args, { ctx, requireScope }) => {
      requireScope("leads:read");
      const input = parseArgs(
        z.object({
          board_id: z.string().min(1),
          filter: z.enum(["all", "email", "phone"]).optional(),
          drafted_only: z.boolean().optional(),
          limit: z.number().int().min(1).max(200).optional(),
        }),
        args,
      );
      await ownedBoard(ctx, input.board_id);
      const leads = await ctx.db.listLeads({ boardId: input.board_id });
      const outreachRows = await ctx.db.listOutreachByLeadIds(leads.map((l) => l.id));
      const byLead = new Map(outreachRows.map((o) => [o.leadId, o]));
      const filter = input.filter ?? "all";
      const limit = input.limit ?? 50;
      const queue = [];
      for (const lead of leads) {
        if (lead.crmStage !== "new" && lead.status !== "queued") continue;
        const outreach = byLead.get(lead.id) ?? null;
        if (input.drafted_only && !outreach) continue;
        const hasEmail = lead.emails.some((e) => e.trim());
        const hasPhone = lead.phones.some((p) => p.trim());
        if (filter === "email" && !hasEmail) continue;
        if (filter === "phone" && !hasPhone) continue;
        queue.push({
          leadId: lead.id,
          company: lead.company,
          emails: emailsWithPrimary(lead),
          phones: lead.phones,
          status: lead.status,
          crmStage: lead.crmStage,
          draft: outreach
            ? {
                id: outreach.id,
                subject: outreach.subject,
                status: outreach.status,
                toEmail: outreach.toEmail,
              }
            : null,
        });
        if (queue.length >= limit) break;
      }
      return { boardId: input.board_id, filter, leads: queue };
    },
  },
  {
    name: "list_due_followups",
    description:
      "List follow-ups due today on a board. Does not send. Sending still needs send_lead_email with email:send.",
    inputSchema: schema({ board_id: str("Board id") }, ["board_id"]),
    handler: async (args, { ctx, requireScope }) => {
      requireScope("leads:read");
      const { board_id } = parseArgs(
        z.object({ board_id: z.string().min(1) }),
        args,
      );
      await ownedBoard(ctx, board_id);
      const followUps = await listDueFollowUps(ctx, board_id);
      return { boardId: board_id, followUps };
    },
  },
  {
    name: "save_lead_draft",
    description:
      "Create or edit a lead outreach draft (subject + body). Never sends email.",
    inputSchema: schema(
      {
        lead_id: str("Lead id"),
        subject: str("Draft subject"),
        body: str("Draft body"),
      },
      ["lead_id", "subject", "body"],
    ),
    handler: async (args, { ctx, requireScope }) => {
      requireScope("outreach:write", "leads:write");
      const input = parseArgs(
        z.object({
          lead_id: z.string().min(1),
          subject: z.string().min(1).max(300),
          body: z.string().min(1).max(10000),
        }),
        args,
      );
      const outreach = await saveDraft(
        ctx,
        input.lead_id,
        input.subject,
        input.body,
      );
      return {
        outreach: {
          id: outreach.id,
          leadId: outreach.leadId,
          toEmail: outreach.toEmail,
          subject: outreach.subject,
          body: outreach.body,
          status: outreach.status,
        },
      };
    },
  },
  {
    name: "draft_lead_outreach",
    description:
      "Generate a draft from the board pitch template for one lead. Does not send.",
    inputSchema: schema({ lead_id: str("Lead id") }, ["lead_id"]),
    handler: async (args, { ctx, requireScope }) => {
      requireScope("outreach:write", "leads:write");
      const { lead_id } = parseArgs(
        z.object({ lead_id: z.string().min(1) }),
        args,
      );
      await ownedLead(ctx, lead_id);
      const outreach = await draftOutreach(ctx, lead_id);
      if (!outreach) throw new McpToolError("Lead not found");
      return {
        outreach: {
          id: outreach.id,
          leadId: outreach.leadId,
          subject: outreach.subject,
          body: outreach.body,
          status: outreach.status,
          toEmail: outreach.toEmail,
        },
      };
    },
  },
  {
    name: "find_emails",
    description:
      "Run the Hermes email finder for a board or specific leads (max 25). Never sends.",
    inputSchema: schema(
      {
        board_id: str("Board id"),
        lead_ids: strArr("Optional specific lead ids (max 25)"),
        limit: num("Board batch size (default 25, max 25)"),
      },
      ["board_id"],
    ),
    handler: async (args, { ctx, requireScope }) => {
      requireScope("enrich:run");
      const input = parseArgs(
        z.object({
          board_id: z.string().min(1),
          lead_ids: z.array(z.string().min(1)).max(FIND_EMAILS_CAP).optional(),
          limit: z.number().int().min(1).max(FIND_EMAILS_CAP).optional(),
        }),
        args,
      );
      await ownedBoard(ctx, input.board_id);
      if (input.lead_ids?.length) {
        const results = [];
        for (const id of input.lead_ids.slice(0, FIND_EMAILS_CAP)) {
          const lead = await ctx.db.getLead(id);
          if (!lead || lead.boardId !== input.board_id) {
            results.push({ leadId: id, status: "not_found" });
            continue;
          }
          if (lead.emails.some((e) => e.trim())) {
            results.push({ leadId: id, status: "already_has_email" });
            continue;
          }
          if (!lead.website?.trim()) {
            results.push({ leadId: id, status: "no_website" });
            continue;
          }
          try {
            const crawl = await crawlForEmails(lead.website);
            if (crawl.status !== "found") {
              results.push({ leadId: id, status: crawl.status });
              continue;
            }
            const emails = crawl.ranked.slice(0, 3).map((r) => r.email);
            await updateLeadCrm(ctx, lead.id, { emails });
            results.push({ leadId: id, status: "found", emails });
          } catch {
            results.push({ leadId: id, status: "unreachable" });
          }
        }
        return { boardId: input.board_id, results };
      }
      const counts = await runFindEmailsBatch(
        ctx,
        ctx.db,
        input.board_id,
        input.limit ?? DEFAULT_BATCH,
      );
      return { boardId: input.board_id, ...counts };
    },
  },
  {
    name: "list_runs",
    description: "List recent search / import / enrichment runs for a board.",
    inputSchema: schema({
      board_id: str("Optional board id"),
      limit: num("Max runs (default 20, max 100)"),
    }),
    handler: async (args, { ctx, requireScope }) => {
      requireScope("boards:read");
      const input = parseArgs(
        z.object({
          board_id: z.string().min(1).optional(),
          limit: z.number().int().min(1).max(100).optional(),
        }),
        args,
      );
      if (input.board_id) await ownedBoard(ctx, input.board_id);
      const runs = (await ctx.db.listRuns())
        .filter((r) => !input.board_id || r.boardId === input.board_id)
        .slice(0, input.limit ?? 20)
        .map((r) => ({
          id: r.id,
          boardId: r.boardId,
          niche: r.niche,
          location: r.location,
          status: r.status,
          mode: r.mode,
          provider: r.provider,
          leadCount: r.leadCount,
          error: r.error,
          createdAt: r.createdAt,
          completedAt: r.completedAt,
        }));
      return { runs };
    },
  },
  {
    name: "list_tasks",
    description: "List CRM follow-up tasks, optionally for one board.",
    inputSchema: schema({ board_id: str("Optional board id") }),
    handler: async (args, { ctx, requireScope }) => {
      requireScope("leads:read");
      const input = parseArgs(
        z.object({ board_id: z.string().min(1).optional() }),
        args,
      );
      if (input.board_id) await ownedBoard(ctx, input.board_id);
      const tasks = await listTasks(ctx, input.board_id ?? null);
      return {
        tasks: tasks.filter(
          (t) => !t.workspaceId || t.workspaceId === ctx.workspaceId,
        ),
      };
    },
  },
  {
    name: "create_task",
    description: "Create a CRM follow-up task on a board or lead.",
    inputSchema: schema(
      {
        title: str("Task title"),
        board_id: str("Board id"),
        lead_id: str("Optional lead id"),
        deadline: str("YYYY-MM-DD deadline"),
        status: str("todo | in_progress | ongoing | completed"),
      },
      ["title"],
    ),
    handler: async (args, { ctx, requireScope }) => {
      requireScope("tasks:write", "leads:write");
      const input = parseArgs(
        z.object({
          title: z.string().min(1).max(300),
          board_id: z.string().min(1).nullable().optional(),
          lead_id: z.string().min(1).nullable().optional(),
          deadline: z.string().max(20).nullable().optional(),
          status: z.enum(TASK_STATUSES).optional(),
        }),
        args,
      );
      if (input.board_id) await ownedBoard(ctx, input.board_id);
      if (input.lead_id) await ownedLead(ctx, input.lead_id);
      const task = await createTask(ctx, {
        boardId: input.board_id ?? null,
        title: input.title,
        deadline: input.deadline,
        status: input.status as TaskStatus | undefined,
        leadId: input.lead_id,
      });
      return { task };
    },
  },
  {
    name: "update_task",
    description: "Update a task title, status, deadline, or linked lead.",
    inputSchema: schema(
      {
        task_id: str("Task id"),
        title: str("Task title"),
        status: str("todo | in_progress | ongoing | completed"),
        deadline: str("YYYY-MM-DD deadline"),
        lead_id: str("Lead id"),
      },
      ["task_id"],
    ),
    handler: async (args, { ctx, requireScope }) => {
      requireScope("tasks:write", "leads:write");
      const input = parseArgs(
        z.object({
          task_id: z.string().min(1),
          title: z.string().min(1).max(300).optional(),
          status: z.enum(TASK_STATUSES).optional(),
          deadline: z.string().max(20).nullable().optional(),
          lead_id: z.string().min(1).nullable().optional(),
        }),
        args,
      );
      const existing = await ctx.db.getTask(input.task_id);
      if (!existing || existing.workspaceId !== ctx.workspaceId) {
        throw new McpToolError("Task not found");
      }
      const task = await updateTask(ctx, input.task_id, {
        title: input.title,
        status: input.status,
        deadline: input.deadline,
        leadId: input.lead_id,
      });
      if (!task) throw new McpToolError("Task not found");
      return { task };
    },
  },
  {
    name: "list_conversations",
    description:
      "Read-only list of in-conversation leads and replied outreach threads.",
    inputSchema: schema({
      board_id: str("Optional board id"),
      limit: num("Max rows (default 50, max 200)"),
    }),
    handler: async (args, { ctx, requireScope }) => {
      requireScope("leads:read");
      const input = parseArgs(
        z.object({
          board_id: z.string().min(1).optional(),
          limit: z.number().int().min(1).max(200).optional(),
        }),
        args,
      );
      if (input.board_id) await ownedBoard(ctx, input.board_id);
      const leads = await ctx.db.listLeads(
        input.board_id ? { boardId: input.board_id } : undefined,
      );
      const outreachRows = await ctx.db.listOutreachByLeadIds(leads.map((l) => l.id));
      const byLead = new Map<string, Outreach[]>();
      for (const o of outreachRows) {
        const list = byLead.get(o.leadId) ?? [];
        list.push(o);
        byLead.set(o.leadId, list);
      }
      const conversations = [];
      for (const lead of leads) {
        const rows = byLead.get(lead.id) ?? [];
        const replied = rows.some((o) => o.deliveryStatus === "replied");
        if (lead.crmStage !== "in_conversation" && !replied) continue;
        conversations.push({
          leadId: lead.id,
          boardId: lead.boardId,
          company: lead.company,
          crmStage: lead.crmStage,
          conversationStep: lead.conversationStep,
          lastDelivery: rows[0]?.deliveryStatus ?? null,
          emails: emailsWithPrimary(lead),
        });
        if (conversations.length >= (input.limit ?? 50)) break;
      }
      return { conversations };
    },
  },
  {
    name: "get_conversation",
    description:
      "Read-only conversation detail: lead, outreach thread, and journal activity.",
    inputSchema: schema({ lead_id: str("Lead id") }, ["lead_id"]),
    handler: async (args, { ctx, requireScope }) => {
      requireScope("leads:read");
      const { lead_id } = parseArgs(
        z.object({ lead_id: z.string().min(1) }),
        args,
      );
      await ownedLead(ctx, lead_id);
      const row = await getLeadWithOutreach(ctx, lead_id);
      if (!row) throw new McpToolError("Lead not found");
      const thread = await ctx.db.listOutreachByLeadIds([lead_id]);
      return {
        lead: publicLead(row, row.outreach),
        thread: thread.map((o) => ({
          id: o.id,
          subject: o.subject,
          body: o.body,
          status: o.status,
          deliveryStatus: o.deliveryStatus,
          toEmail: o.toEmail,
          sentAt: o.sentAt,
          sequenceStep: o.sequenceStep ?? 0,
        })),
        activity: row.followUps ?? [],
      };
    },
  },
  {
    name: "list_mailboxes",
    description:
      "Read-only mailbox pool health for a board. Never returns passwords or API keys.",
    inputSchema: schema({ board_id: str("Board id") }, ["board_id"]),
    handler: async (args, { ctx, requireScope }) => {
      requireScope("boards:read");
      const { board_id } = parseArgs(
        z.object({ board_id: z.string().min(1) }),
        args,
      );
      const board = await ownedBoard(ctx, board_id);
      const profileId = board.outreachProfileId;
      const rows = profileId
        ? await ctx.db.listMailboxes(profileId)
        : await ctx.db.listWorkspaceMailboxes();
      const day = madridDay();
      const counts = await ctx.db.mailboxSendCounts(
        day,
        rows.map((m) => m.id),
      );
      return {
        boardId: board_id,
        mailboxes: rows.map((m) => ({
          id: m.id,
          email: m.fromEmail,
          provider: mailboxKind(m.kind),
          dailyCap: effectiveCap(m, day).cap,
          sentToday: counts[m.id] ?? 0,
          enabled: m.enabled,
          paused: mailboxIsPaused(m),
          pausedUntil: m.pausedUntil ?? null,
        })),
      };
    },
  },
  {
    name: "get_board_metrics",
    description:
      "Board pipeline funnel and daily stats: leads, email, drafted, sent, delivered, replied, bounced, deferred, complained, deliveryRate, opened, openRate, clicked, clickRate, CRM stages. deliveryRate is delivered divided by sent. openRate is unique opens divided by delivered when any delivery webhook exists, otherwise unique opens divided by sent (non-bounced). Same denominator for clickRate. trackingAvailable is false for Resend/SMTP — opened/openRate/clicked/clickRate are null (not tracked), never 0%. sentToday and dailyCap are workspace mailbox-pool totals, not the board daily_send_cap counter.",
    inputSchema: schema({ board_id: str("Board id") }, ["board_id"]),
    handler: async (args, { ctx, requireScope }) => {
      requireScope("metrics:read");
      const { board_id } = parseArgs(
        z.object({ board_id: z.string().min(1) }),
        args,
      );
      await ownedBoard(ctx, board_id);
      const [leadSummary, outreachSummary, funnel, mailboxes] = await Promise.all([
        ctx.db.summarizeLeads({ boardId: board_id }),
        ctx.db.summarizeOutreach(board_id),
        ctx.db.summarizeFunnel(board_id),
        ctx.db.listWorkspaceMailboxes(),
      ]);
      const day = madridDay();
      const counts = await ctx.db.mailboxSendCounts(
        day,
        mailboxes.map((m) => m.id),
      );
      const sentToday = Object.values(counts).reduce((a, b) => a + b, 0);
      const dailyCap = mailboxes
        .filter((m) => m.enabled)
        .reduce((sum, m) => sum + effectiveCap(m, day).cap, 0);
      const byCrmStage: Record<string, number> = {
        new: 0,
        contacted: 0,
        in_conversation: 0,
        closed: 0,
        not_interested: 0,
      };
      for (const [k, n] of Object.entries(leadSummary.byCrmStage)) {
        byCrmStage[normalizeCrmStage(k)] =
          (byCrmStage[normalizeCrmStage(k)] ?? 0) + n;
      }
      const outreach = await ctx.db.listOutreach();
      const leadIds = new Set(
        (await ctx.db.listLeads({ boardId: board_id })).map((l) => l.id),
      );
      let replied = 0;
      for (const o of outreach) {
        if (!leadIds.has(o.leadId)) continue;
        if (o.deliveryStatus === "replied") replied++;
      }
      const engagement = await boardEngagementStats(ctx, board_id);
      const deliverability = await boardDeliverabilityStats(ctx, board_id);
      return {
        boardId: board_id,
        totalLeads: leadSummary.total,
        withEmail: funnel.withEmail,
        drafted: outreachSummary.draftedCount,
        sent: outreachSummary.sentCount,
        delivered: deliverability.delivered,
        replied,
        bounced: deliverability.bounced,
        deferred: deliverability.deferred,
        complained: deliverability.complained,
        deliveryRate: deliverability.deliveryRate,
        opened: engagement.opened,
        openRate: engagement.openRate,
        clicked: engagement.clicked,
        clickRate: engagement.clickRate,
        trackingAvailable: engagement.trackingAvailable,
        openRateBasis: engagement.openRateBasis,
        sentToday,
        dailyCap,
        byCrmStage,
        funnel,
      };
    },
  },
  {
    name: "send_lead_email",
    description:
      "Send one lead email through the Hermes send pipeline. Requires the opt-in email:send scope. Uses the saved draft unless subject/body are provided. Refuses a current sent row unless force is true (force opens a new draft; it does not skip verify). No client idempotency key. Uncertain sends are never auto-retried.",
    inputSchema: schema(
      {
        lead_id: str("Lead id"),
        subject: str("Optional subject; defaults to the saved draft"),
        body: str("Optional body; defaults to the saved draft"),
        to_email: str("Optional recipient; defaults to the lead primary email"),
        force: bool(
          "If the current outreach is sent, insert a new draft and send it. Does not skip verify, daily cap, or rate limit.",
        ),
      },
      ["lead_id"],
    ),
    handler: async (args, { ctx, requireScope }) => {
      requireScope("email:send");
      const input = parseArgs(
        z.object({
          lead_id: z.string().min(1),
          subject: z.string().min(1).max(300).optional(),
          body: z.string().min(1).max(10000).optional(),
          to_email: z.string().min(3).max(254).optional(),
          force: z.boolean().optional(),
        }),
        args,
      );
      const lead = await ownedLead(ctx, input.lead_id);
      const outreach = await prepareLeadOutreachForSend(ctx, lead, input);
      const result = await sendApprovedOutreach(ctx, outreach.id);
      if (!result.ok) {
        throw new McpToolError(result.error ?? "Send failed");
      }
      const sent = result.outreach ?? (await ctx.db.getOutreach(outreach.id));
      if (!sent) throw new McpToolError("Send finished without an outreach row");
      const queued = Boolean(sent.scheduledFor) && sent.status !== "sent";
      return {
        sent: sent.status === "sent",
        queued,
        messageId: sent.messageId ?? null,
        from: await resolveFromAddress(ctx, lead, sent),
        to: sent.toEmail,
        mailboxId: sent.mailboxId ?? null,
        leadId: lead.id,
        subject: sent.subject,
      };
    },
  },
  {
    name: "send_test_email",
    description:
      "Send the board pitch as a TEST message to one address. Requires the opt-in email:send scope. Falls back to a connectivity check when no pitch is saved.",
    inputSchema: schema(
      {
        board_id: str("Board id"),
        to_email: str("Recipient for the test message"),
      },
      ["board_id", "to_email"],
    ),
    handler: async (args, { ctx, requireScope }) => {
      requireScope("email:send");
      const input = parseArgs(
        z.object({
          board_id: z.string().min(1),
          to_email: z.string().min(3).max(254),
        }),
        args,
      );
      await ownedBoard(ctx, input.board_id);
      const result = await sendTestEmail(ctx, input.to_email, {
        boardId: input.board_id,
      });
      if (!result.ok) {
        throw new McpToolError(result.error ?? "Test send failed");
      }
      const view = await boardProfileView(ctx, input.board_id);
      return {
        sent: true,
        boardId: input.board_id,
        to: input.to_email,
        from: view.send?.fromEmail ?? null,
        subject: view.summary.subject,
        provider: result.provider ?? null,
        demo: result.demo === true,
      };
    },
  },
];

const TOOL_MAP = new Map(TOOLS.map((t) => [t.name, t]));

export function listMcpTools(): McpToolDefinition[] {
  return TOOLS.map(({ name, description, inputSchema }) => ({
    name,
    description,
    inputSchema,
  }));
}

export function mcpToolNames(): string[] {
  return TOOLS.map((t) => t.name);
}

export function requireToolScope(
  key: WorkspaceApiKey,
  scope: ApiKeyScope,
  legacy?: ApiKeyScope,
): void {
  if (scope === "email:send") {
    if (!keyHasScope(key, "email:send")) {
      throw new McpToolError("API key missing required scope: email:send");
    }
    return;
  }
  if (!keyHasScopeOrLegacy(key, scope, legacy)) {
    throw new McpToolError(`API key missing required scope: ${scope}`);
  }
}

export async function callMcpTool(
  name: string,
  args: unknown,
  tc: Omit<McpToolContext, "requireScope">,
): Promise<McpToolResult> {
  if (name.includes("drain")) {
    return textResult({ error: "Scheduled drain is not available over MCP" }, true);
  }
  const tool = TOOL_MAP.get(name);
  if (!tool) {
    return textResult({ error: `Unknown tool: ${name}` }, true);
  }
  const full: McpToolContext = {
    ...tc,
    requireScope: (scope, legacy) => requireToolScope(tc.key, scope, legacy),
  };
  try {
    const data = await tool.handler(
      args && typeof args === "object" && !Array.isArray(args)
        ? (args as Record<string, unknown>)
        : {},
      full,
    );
    return textResult(data);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Tool failed";
    return textResult({ error: message }, true);
  }
}
