import { CURRENT_OUTREACH_ORDER_SQL, pickCurrentOutreach } from "@/lib/outreach-current";
import type {
  Board,
  BoardInvite,
  BoardLock,
  Deletion,
  BoardMember,
  BoardMemberRole,
  Lead,
  Outreach,
  Run,
  Workspace,
  PlanId,
  FollowUp,
  DeliveryStatus,
  Contact,
  LeadDocument,
  Task,
  TaskStatus,
} from "@/lib/types";
import { normalizeConversationStep, normalizeCrmStage, normalizeEasyEmailProvider } from "@/lib/types";
import { parseLeadOwner, parseLeadSource } from "@/lib/lead-fields";
import {
  parseContactMethods,
  serializeContactMethods,
} from "@/lib/contact-methods";
import { hydrateLaneSql } from "@/lib/lead-lanes";
import { canonicalizeFollowUp, hasPendingTask, parseStoredFollowUps } from "@/lib/follow-ups";
import {
  assigneesToJson,
  parseAssigneesJson,
  syncOwnerFromAssignees,
} from "@/lib/tasks";
import type { SmtpMailbox } from "@/lib/email/mailbox-pool";
import type { LeadListFilter, LeadRepository } from "./index";
import { LOCAL_WORKSPACE_ID } from "./index";
import { normalizeLookupEmail } from "@/lib/email/address";
import { openSecret, sealSecret } from "@/lib/email/secret-at-rest";

/**
 * Minimal D1 type stubs — keeps this file type-safe without adding
 * @cloudflare/workers-types globally (which conflicts with Next.js DOM libs).
 * The real bindings are injected by the Workers runtime at deploy time.
 */
interface D1Result<T> {
  results: T[];
  meta?: { changes?: number };
}
interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<D1Result<T>>;
  run(): Promise<{ meta: { changes: number } }>;
}
export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
}

/**
 * Cloudflare D1 (SQLite) implementation of LeadRepository.
 *
 * Selected by getDb() when a D1Database binding is passed in — which happens
 * in the Workers runtime via getRequestContext().env.DB (OpenNext). In local
 * dev / demo mode, getDb() receives no binding and falls back to JsonStore.
 *
 * SQLite differences from the Postgres/Supabase store:
 *  - Arrays (emails, phones, tags, fit_reasons) serialised as JSON strings in
 *    TEXT columns. The arr() / str() helpers handle this.
 *  - Timestamps stored as ISO text; no conversion needed.
 *  - UPDATE does not return the mutated row — we do a SELECT after each write.
 *  - Batch inserts use db.batch() for a single round-trip.
 *  - UPSERT uses SQLite's ON CONFLICT DO UPDATE syntax.
 *
 * Workspace isolation: the store is constructed with a `workspaceId` and every
 * runs/leads/outreach query is filtered by `workspace_id = ?`. Writes stamp the
 * same id. Workspace + auth tables are global (not scoped). SQLite has no RLS;
 * this service-layer scoping is the isolation mechanism (ADR 0006).
 */

type WorkspaceRow = {
  id: string;
  name: string;
  owner_user_id: string | null;
  plan_id: string;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  stripe_price_id: string | null;
  leads_used_this_month: number | null;
  sends_used_this_month: number | null;
  resets_at: string | null;
  created_at: string;
  updated_at: string;
  // Email settings (migration 0006)
  from_name: string | null;
  from_email: string | null;
  reply_to: string | null;
  physical_address: string | null;
  resend_api_key: string | null;
  resend_webhook_id: string | null;
  resend_webhook_secret: string | null;
  maileroo_api_key: string | null;
  smtp_host: string | null;
  smtp_port: number | null;
  smtp_user: string | null;
  smtp_pass: string | null;
  easy_email_provider: string | null;
  preferred_send_path: string | null;
  // Connected mailbox JSON (migration 0008)
  connected_mailbox_json: string | null;
  /** Migration 0014 — 0/1; null treated as enabled. */
  email_verify_enabled: number | null;
  /** Migration 0025 — 0/1; null treated as enabled. */
  find_leads_enabled: number | null;
  /** Migration 0015 — daily verify counters. */
  verifies_used_today: number | null;
  verifies_resets_at: string | null;
  /** Migration 0024 — JSON ProfileStore. */
  outreach_profiles_json: string | null;
  /** Migration 0027 — per-profile Easy send settings. */
  profile_send_settings_json: string | null;
};

type BoardRow = {
  id: string;
  workspace_id: string;
  name: string;
  is_default: number;
  outreach_profile_id: string | null;
  /** Migration 0030 — per-board verify-before-send. */
  email_verify_enabled: number | null;
  /** Migration 0053 — Maileroo open/click tracking. */
  open_tracking_enabled?: number | null;
  signature_website_url?: string | null;
  signature_utm_enabled?: number | null;
  followup_enabled?: number | null;
  followup_delay_days?: number | null;
  followup_template?: string | null;
  daily_send_cap?: number | null;
  reply_inbound_seen_at?: string | null;
  created_at: string;
  updated_at: string;
};

type BoardInviteRow = {
  id: string;
  board_id: string;
  email: string;
  role: string;
  invited_by_user_id: string;
  status: string;
  created_at: string;
};

type RunRow = {
  id: string;
  workspace_id: string;
  board_id: string | null;
  niche: string;
  location: string | null;
  offer_notes: string | null;
  sender_name: string | null;
  status: Run["status"];
  mode: Run["mode"];
  provider: string;
  lead_count: number;
  error: string | null;
  created_at: string;
  completed_at: string | null;
};

type LeadRow = {
  id: string;
  workspace_id: string;
  run_id: string;
  board_id: string | null;
  company: string;
  website: string | null;
  emails: string; // JSON-encoded string[]
  phones: string;
  contact_name: string | null;
  location: string | null;
  about_blurb?: string | null;
  company_type: string | null;
  country?: string | null;
  lead_source?: string | null;
  owner_name?: string | null;
  email_thread_url?: string | null;
  last_email_at?: string | null;
  last_email_summary?: string | null;
  tags?: string;
  fit_score?: number;
  fit_reasons?: string;
  source_url?: string;
  status: Lead["status"];
  crm_stage: string | null;
  contact_method: string | null;
  contacted_by_user_id: string | null;
  contacted_by_name: string | null;
  notes?: string | null;
  follow_ups: string | null; // JSON-encoded FollowUp[]
  custom_fields: string | null; // JSON-encoded Record<string, string>
  version?: number | null;
  updated_by_name?: string | null;
  lead_tree?: string | null;
  waiting_on_us: number | boolean | string | null;
  demo_done: number | boolean | string | null;
  conversation_step: string | null;
  conversation_step_at: string | null;
  contacted_step?: string | null;
  created_at: string;
};

type ContactRow = {
  id: string;
  workspace_id: string;
  board_id: string;
  name: string;
  organization: string | null;
  email: string | null;
  phone: string | null;
  location: string | null;
  follow_ups: string | null;
  created_at: string;
};

type LeadDocumentRow = {
  id: string;
  workspace_id: string;
  lead_id: string;
  name: string;
  mime_type: string;
  size: number;
  created_at: string;
};

type TaskRow = {
  id: string;
  workspace_id: string;
  board_id: string | null;
  title: string;
  owner_user_id: string | null;
  owner_name: string | null;
  assignees_json: string | null;
  deadline: string | null;
  status: string;
  lead_id: string | null;
  contact_id: string | null;
  journal_follow_up_id: string | null;
  highlight?: number | null;
  created_at: string;
  updated_at: string;
};

function parseTaskStatus(raw: string): TaskStatus {
  if (
    raw === "todo" ||
    raw === "in_progress" ||
    raw === "ongoing" ||
    raw === "completed"
  ) {
    return raw;
  }
  return "todo";
}

function rowToTask(r: TaskRow): Task {
  let assignees = parseAssigneesJson(r.assignees_json);
  if (!assignees.length && r.owner_name?.trim()) {
    assignees = [{ userId: r.owner_user_id, name: r.owner_name.trim() }];
  }
  const owner = syncOwnerFromAssignees(assignees);
  return {
    id: r.id,
    workspaceId: r.workspace_id ?? LOCAL_WORKSPACE_ID,
    boardId: r.board_id,
    title: r.title,
    ownerUserId: owner.ownerUserId ?? r.owner_user_id,
    ownerName: owner.ownerName ?? r.owner_name,
    assignees,
    deadline: r.deadline,
    status: parseTaskStatus(r.status),
    leadId: r.lead_id,
    contactId: r.contact_id,
    journalFollowUpId: r.journal_follow_up_id,
    highlight: !!r.highlight,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function rowToLeadDocument(r: LeadDocumentRow): LeadDocument {
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    leadId: r.lead_id,
    name: r.name,
    mimeType: r.mime_type,
    size: Number(r.size) || 0,
    createdAt: r.created_at,
  };
}

function bytesFromD1(raw: unknown): Uint8Array | null {
  if (!raw) return null;
  if (raw instanceof Uint8Array) return raw;
  if (raw instanceof ArrayBuffer) return new Uint8Array(raw);
  if (ArrayBuffer.isView(raw)) {
    const view = raw as ArrayBufferView;
    return new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  }
  if (Array.isArray(raw)) return Uint8Array.from(raw as number[]);
  return null;
}

/** Card/list hydrate — skip about/notes/tags/fit/source (drawer GET loads them). */
const CARD_LEAD_SELECT = `l.id, l.workspace_id, l.run_id, l.board_id, l.company, l.website,
         l.emails, l.phones, l.contact_name, l.location, l.company_type,
         l.country, l.lead_source, l.owner_name, l.last_email_at, l.tags,
         l.status, l.crm_stage, l.contact_method, l.contacted_by_user_id,
         l.contacted_by_name, l.created_at, l.custom_fields, l.follow_ups,
         l.waiting_on_us, l.demo_done, l.conversation_step, l.conversation_step_at,
         l.contacted_step,
         l.version, l.updated_by_name, l.lead_tree`;

type OutreachRow = {
  id: string;
  workspace_id: string;
  lead_id: string;
  run_id: string;
  to_email: string | null;
  subject: string;
  body: string;
  status: Outreach["status"];
  delivery_status: string | null;
  sent_at: string | null;
  error: string | null;
  mailbox_id?: string | null;
  mailbox_email?: string | null;
  scheduled_for?: string | null;
  sequence_step?: number | null;
  in_reply_to?: string | null;
  references_header?: string | null;
  message_id?: string | null;
  rfc_message_id?: string | null;
  first_opened_at?: string | null;
  open_count?: number | null;
  first_clicked_at?: string | null;
  click_count?: number | null;
  last_opened_at?: string | null;
  real_open_count?: number | null;
  last_open_ip?: string | null;
  last_open_user_agent?: string | null;
  last_open_automatic?: number | null;
  delivered_at?: string | null;
  bounce_reason?: string | null;
  deferred_at?: string | null;
  deferred_reason?: string | null;
  complained_at?: string | null;
  created_at: string;
  updated_at: string;
};

type MailboxRow = {
  id: string;
  workspace_id: string;
  profile_id: string;
  from_name: string | null;
  from_email: string;
  host: string;
  port: number;
  username: string;
  pass_enc: string;
  enabled: number;
  daily_cap: number;
  ramp_start: string | null;
  ramp_steps: string | null;
  cap_override: number | null;
  last_sent_at: string | null;
  created_at: string;
  updated_at: string;
  kind?: string | null;
  consecutive_errors?: number | null;
  paused_until?: string | null;
  last_error?: string | null;
};

function parseRampSteps(raw: string | null): number[] | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as unknown;
    if (!Array.isArray(v)) return null;
    const out = v.filter((n): n is number => typeof n === "number" && n >= 0);
    return out.length ? out : null;
  } catch {
    return null;
  }
}

function rowToMailbox(r: MailboxRow): SmtpMailbox {
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    profileId: r.profile_id,
    kind: r.kind === "resend" ? "resend" : "smtp",
    fromName: r.from_name,
    fromEmail: r.from_email,
    host: r.host,
    port: r.port,
    username: r.username,
    passEnc: r.pass_enc,
    enabled: isSqliteOn(r.enabled),
    dailyCap: r.daily_cap,
    rampStart: r.ramp_start,
    rampSteps: parseRampSteps(r.ramp_steps),
    capOverride: r.cap_override,
    lastSentAt: r.last_sent_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    consecutiveErrors: Number(r.consecutive_errors ?? 0) || 0,
    pausedUntil: r.paused_until ?? null,
    lastError: r.last_error ?? null,
  };
}

/** Leftover NOT NULL column from the old 14-day TTL; unused (ADR 0028). */
const BOARD_INVITE_EXPIRES_AT_UNUSED = "9999-12-31T23:59:59.000Z";

const str = (arr: string[]): string => JSON.stringify(arr);
const arr = (s: string | null | undefined): string[] => {
  try {
    return JSON.parse(s ?? "[]");
  } catch {
    return [];
  }
};

function parseConnectedMailbox(
  raw: string | null | undefined,
): Workspace["connectedMailbox"] {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Workspace["connectedMailbox"];
  } catch {
    return null;
  }
}

function rowToWorkspace(r: WorkspaceRow): Workspace {
  return {
    id: r.id,
    name: r.name,
    ownerUserId: r.owner_user_id,
    planId: (r.plan_id as PlanId) ?? "free",
    stripeCustomerId: r.stripe_customer_id,
    stripeSubscriptionId: r.stripe_subscription_id,
    stripePriceId: r.stripe_price_id,
    leadsUsedThisMonth: r.leads_used_this_month ?? 0,
    sendsUsedThisMonth: r.sends_used_this_month ?? 0,
    resetsAt: r.resets_at,
    verifiesUsedToday: r.verifies_used_today ?? 0,
    verifiesResetsAt: r.verifies_resets_at ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    fromName: r.from_name ?? null,
    fromEmail: r.from_email ?? null,
    replyTo: r.reply_to ?? null,
    physicalAddress: r.physical_address ?? null,
    resendApiKey: openSecret(r.resend_api_key ?? null),
    resendWebhookId: r.resend_webhook_id ?? null,
    resendWebhookSecret: openSecret(r.resend_webhook_secret ?? null),
    mailerooApiKey: openSecret(r.maileroo_api_key ?? null),
    smtpHost: r.smtp_host ?? null,
    smtpPort:
      typeof r.smtp_port === "number" && r.smtp_port > 0 ? r.smtp_port : null,
    smtpUser: r.smtp_user ?? null,
    smtpPass: openSecret(r.smtp_pass ?? null),
    easyEmailProvider: normalizeEasyEmailProvider(r.easy_email_provider),
    preferredSendPath:
      r.preferred_send_path === "easy" || r.preferred_send_path === "pro"
        ? "easy"
        : null,
    // D1 may return INTEGER 0/1 or boolean — treat only explicit off as false.
    emailVerifyEnabled: !isSqliteOff(r.email_verify_enabled),
    findLeadsEnabled: !isSqliteOff(r.find_leads_enabled),
    connectedMailbox: parseConnectedMailbox(r.connected_mailbox_json),
    outreachProfilesJson: r.outreach_profiles_json ?? null,
    profileSendSettingsJson: openSecret(r.profile_send_settings_json ?? null),
  };
}

function rowToBoard(r: BoardRow): Board {
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    name: r.name,
    isDefault: !!r.is_default,
    outreachProfileId: r.outreach_profile_id ?? null,
    emailVerifyEnabled: !isSqliteOff(r.email_verify_enabled),
    openTrackingEnabled: !isSqliteOff(r.open_tracking_enabled),
    signatureWebsiteUrl: r.signature_website_url?.trim() || null,
    signatureUtmEnabled: isSqliteOn(r.signature_utm_enabled),
    followupEnabled: isSqliteOn(r.followup_enabled),
    followupDelayDays: clampBoardDelay(r.followup_delay_days),
    followupTemplate:
      r.followup_template?.trim() ||
      "Hi {{contact}},\n\nJust checking whether {{company}} had a chance to look at my last note.\n\nThanks",
    dailySendCap:
      typeof r.daily_send_cap === "number" && r.daily_send_cap > 0
        ? r.daily_send_cap
        : 10,
    replyInboundSeenAt: r.reply_inbound_seen_at ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function clampBoardDelay(raw: number | null | undefined): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 6;
  return Math.min(7, Math.max(5, Math.floor(n)));
}

function rowToBoardInvite(r: BoardInviteRow, boardName: string): BoardInvite {
  return {
    id: r.id,
    boardId: r.board_id,
    boardName,
    email: r.email,
    role: r.role as BoardMemberRole,
    invitedByUserId: r.invited_by_user_id,
    status: r.status as BoardInvite["status"],
    createdAt: r.created_at,
  };
}

function rowToRun(r: RunRow): Run {
  return {
    id: r.id,
    workspaceId: r.workspace_id ?? LOCAL_WORKSPACE_ID,
    boardId: r.board_id ?? "",
    niche: r.niche,
    location: r.location,
    offerNotes: r.offer_notes,
    senderName: r.sender_name ?? null,
    status: r.status,
    mode: r.mode,
    provider: r.provider,
    leadCount: r.lead_count,
    error: r.error,
    createdAt: r.created_at,
    completedAt: r.completed_at,
  };
}

const parseFollowUps = (s: string | null | undefined): FollowUp[] => {
  try {
    return parseStoredFollowUps(JSON.parse(s ?? "[]")).followUps;
  } catch {
    return [];
  }
};

/** Compare-and-swap so a concurrent journal edit is not overwritten. */
function emailDedupeUpdate(
  db: D1Database,
  workspaceId: string,
  id: string,
  prevJson: string | null | undefined,
): D1PreparedStatement | null {
  if (prevJson == null) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(prevJson);
  } catch {
    return null;
  }
  const { followUps, deduped } = parseStoredFollowUps(raw);
  if (!deduped) return null;
  return db
    .prepare(
      `UPDATE leads SET follow_ups = ? WHERE id = ? AND workspace_id = ? AND follow_ups = ?`,
    )
    .bind(
      JSON.stringify(followUps.map(canonicalizeFollowUp)),
      id,
      workspaceId,
      prevJson,
    );
}

const parseCustomFields = (s: string | null | undefined): Record<string, string> => {
  try {
    const v = JSON.parse(s ?? "{}") as unknown;
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    const out: Record<string, string> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      if (typeof val === "string") out[k] = val;
      else if (val != null) out[k] = String(val);
    }
    return out;
  } catch {
    return {};
  }
};

function readLeadTree(raw: string | null | undefined): string[] {
  if (raw != null) {
    try {
      const v = JSON.parse(raw) as unknown;
      if (Array.isArray(v)) return v.filter((x): x is string => typeof x === "string");
    } catch {
      /* fall through */
    }
  }
  // Legacy customFields tree progress is intentionally ignored (fresh start).
  return [];
}

function parseLeadSourceStored(
  raw: string | null | undefined,
): Lead["leadSource"] {
  try {
    return parseLeadSource(raw ?? null);
  } catch {
    return null;
  }
}

function parseLeadOwnerStored(
  raw: string | null | undefined,
): Lead["ownerName"] {
  try {
    return parseLeadOwner(raw ?? null);
  } catch {
    return null;
  }
}

function rowToLead(r: LeadRow): Lead {
  const followUps = parseFollowUps(r.follow_ups);
  const customFields = parseCustomFields(r.custom_fields);
  return {
    id: r.id,
    workspaceId: r.workspace_id ?? LOCAL_WORKSPACE_ID,
    runId: r.run_id,
    boardId: r.board_id ?? "",
    company: r.company,
    website: r.website,
    emails: arr(r.emails),
    phones: arr(r.phones),
    contactName: r.contact_name,
    location: r.location,
    aboutBlurb: r.about_blurb ?? null,
    companyType: r.company_type ?? null,
    country: r.country ?? null,
    leadSource: parseLeadSourceStored(r.lead_source),
    ownerName: parseLeadOwnerStored(r.owner_name),
    emailThreadUrl: r.email_thread_url ?? null,
    lastEmailAt: r.last_email_at?.slice(0, 10) || null,
    lastEmailSummary: r.last_email_summary ?? null,
    tags: arr(r.tags),
    fitScore: r.fit_score ?? 0,
    fitReasons: arr(r.fit_reasons),
    sourceUrl: r.source_url ?? "",
    status: r.status,
    crmStage: normalizeCrmStage(r.crm_stage),
    contactMethods: parseContactMethods(r.contact_method),
    contactedByUserId: r.contacted_by_user_id ?? null,
    contactedByName: r.contacted_by_name ?? null,
    notes: r.notes ?? null,
    followUps,
    customFields,
    waitingOnUs: hasPendingTask(followUps),
    demoDone: isSqliteOn(r.demo_done),
    conversationStep: normalizeConversationStep(r.conversation_step),
    conversationStepAt: r.conversation_step_at?.slice(0, 10) || null,
    contactedStep:
      r.contacted_step === "sent" ||
      r.contacted_step === "opened" ||
      r.contacted_step === "clicked"
        ? r.contacted_step
        : null,
    createdAt: r.created_at,
    version: r.version ?? 0,
    updatedByName: r.updated_by_name ?? null,
    leadTree: readLeadTree(r.lead_tree),
  };
}

function rowToContact(r: ContactRow): Contact {
  return {
    id: r.id,
    workspaceId: r.workspace_id ?? LOCAL_WORKSPACE_ID,
    boardId: r.board_id,
    name: r.name,
    organization: r.organization ?? null,
    email: r.email ?? null,
    phone: r.phone ?? null,
    location: r.location ?? null,
    followUps: parseFollowUps(r.follow_ups),
    createdAt: r.created_at,
  };
}

function rowToOutreach(r: OutreachRow): Outreach {
  return {
    id: r.id,
    workspaceId: r.workspace_id ?? LOCAL_WORKSPACE_ID,
    leadId: r.lead_id,
    runId: r.run_id,
    toEmail: r.to_email,
    subject: r.subject,
    body: r.body,
    status: r.status,
    deliveryStatus: (r.delivery_status as DeliveryStatus) ?? "unknown",
    sentAt: r.sent_at,
    error: r.error,
    mailboxId: r.mailbox_id ?? null,
    mailboxEmail: r.mailbox_email ?? null,
    scheduledFor: r.scheduled_for ?? null,
    sequenceStep: Number(r.sequence_step ?? 0) || 0,
    inReplyTo: r.in_reply_to ?? null,
    referencesHeader: r.references_header ?? null,
    messageId: r.message_id ?? null,
    rfcMessageId: r.rfc_message_id ?? null,
    firstOpenedAt: r.first_opened_at ?? null,
    openCount: Number(r.open_count ?? 0) || 0,
    firstClickedAt: r.first_clicked_at ?? null,
    clickCount: Number(r.click_count ?? 0) || 0,
    lastOpenedAt: r.last_opened_at ?? null,
    realOpenCount: Number(r.real_open_count ?? 0) || 0,
    lastOpenIp: r.last_open_ip ?? null,
    lastOpenUserAgent: r.last_open_user_agent ?? null,
    lastOpenAutomatic:
      r.last_open_automatic == null
        ? null
        : !isSqliteOff(r.last_open_automatic),
    deliveredAt: r.delivered_at ?? null,
    bounceReason: r.bounce_reason ?? null,
    deferredAt: r.deferred_at ?? null,
    deferredReason: r.deferred_reason ?? null,
    complainedAt: r.complained_at ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function wrappedMessageId(raw: string): string {
  const inner = raw.trim().replace(/^<|>$/g, "");
  return inner ? `<${inner}>` : raw.trim();
}

/** INTEGER/boolean/string off flags from D1 (0, false, "0"). */
function isSqliteOff(v: unknown): boolean {
  return v === 0 || v === false || v === "0";
}

/** INTEGER/boolean/string on flags from D1 (1, true, "1"). */
function isSqliteOn(v: unknown): boolean {
  return v === 1 || v === true || v === "1";
}

/**
 * Converts a snake_case patch object into a SET clause + bound values for a
 * prepared statement, skipping undefined entries. The caller is responsible
 * for mapping camelCase→snake_case before calling this.
 */
function buildSet(
  patch: Record<string, unknown>,
): { clause: string; values: unknown[] } {
  const entries = Object.entries(patch).filter(([, v]) => v !== undefined);
  return {
    clause: entries.map(([k]) => `${k} = ?`).join(", "),
    values: entries.map(([, v]) => v),
  };
}


function leadEmailsInclude(raw: string | null | undefined, needle: string): boolean {
  if (!raw || !needle) return false;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return false;
    return parsed.some((e) => String(e).trim().toLowerCase() === needle);
  } catch {
    return false;
  }
}

export class D1Store implements LeadRepository {
  constructor(
    private readonly db: D1Database,
    private readonly workspaceId: string = LOCAL_WORKSPACE_ID,
  ) {}

  // ---- Workspaces (global, not scoped) ----

  async getWorkspace(id: string): Promise<Workspace | null> {
    const row = await this.db
      .prepare(`SELECT * FROM workspaces WHERE id = ?`)
      .bind(id)
      .first<WorkspaceRow>();
    return row ? rowToWorkspace(row) : null;
  }

  async getWorkspaceByOwner(ownerUserId: string): Promise<Workspace | null> {
    const row = await this.db
      .prepare(`SELECT * FROM workspaces WHERE owner_user_id = ? LIMIT 1`)
      .bind(ownerUserId)
      .first<WorkspaceRow>();
    return row ? rowToWorkspace(row) : null;
  }

  async getWorkspaceByStripeCustomer(customerId: string): Promise<Workspace | null> {
    const row = await this.db
      .prepare(`SELECT * FROM workspaces WHERE stripe_customer_id = ? LIMIT 1`)
      .bind(customerId)
      .first<WorkspaceRow>();
    return row ? rowToWorkspace(row) : null;
  }

  async createWorkspace(w: Workspace): Promise<Workspace> {
    try {
      await this.db
        .prepare(
          `INSERT INTO workspaces
           (id, name, owner_user_id, plan_id, stripe_customer_id,
            stripe_subscription_id, stripe_price_id, leads_used_this_month,
            sends_used_this_month, resets_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO NOTHING`,
        )
        .bind(
          w.id,
          w.name,
          w.ownerUserId,
          w.planId,
          w.stripeCustomerId,
          w.stripeSubscriptionId,
          w.stripePriceId,
          w.leadsUsedThisMonth,
          w.sendsUsedThisMonth,
          w.resetsAt,
          w.createdAt,
          w.updatedAt,
        )
        .run();
    } catch {
      // Unique owner_user_id (workspaces_owner_unique) or transient D1 error.
    }
    // Race: another isolate may have created the owner row first.
    if (w.ownerUserId) {
      const byOwner = await this.getWorkspaceByOwner(w.ownerUserId);
      if (byOwner) return byOwner;
    }
    return (await this.getWorkspace(w.id)) ?? w;
  }

  async incrementWorkspaceUsage(
    id: string,
    patch: { leads?: number; sends?: number; verifies?: number },
  ): Promise<void> {
    const leads = Math.max(0, Math.floor(patch.leads ?? 0));
    const sends = Math.max(0, Math.floor(patch.sends ?? 0));
    const verifies = Math.max(0, Math.floor(patch.verifies ?? 0));
    if (leads === 0 && sends === 0 && verifies === 0) return;
    await this.db
      .prepare(
        `UPDATE workspaces SET
           leads_used_this_month = leads_used_this_month + ?,
           sends_used_this_month = sends_used_this_month + ?,
           verifies_used_today = COALESCE(verifies_used_today, 0) + ?,
           updated_at = ?
         WHERE id = ?`,
      )
      .bind(leads, sends, verifies, new Date().toISOString(), id)
      .run();
  }

  async updateWorkspace(id: string, patch: Partial<Workspace>): Promise<Workspace | null> {
    const row: Record<string, unknown> = {};
    if ("name" in patch) row.name = patch.name;
    if ("ownerUserId" in patch) row.owner_user_id = patch.ownerUserId ?? null;
    if ("planId" in patch) row.plan_id = patch.planId;
    if ("stripeCustomerId" in patch) row.stripe_customer_id = patch.stripeCustomerId ?? null;
    if ("stripeSubscriptionId" in patch)
      row.stripe_subscription_id = patch.stripeSubscriptionId ?? null;
    if ("stripePriceId" in patch) row.stripe_price_id = patch.stripePriceId ?? null;
    if ("leadsUsedThisMonth" in patch) row.leads_used_this_month = patch.leadsUsedThisMonth;
    if ("sendsUsedThisMonth" in patch) row.sends_used_this_month = patch.sendsUsedThisMonth;
    if ("resetsAt" in patch) row.resets_at = patch.resetsAt ?? null;
    if ("verifiesUsedToday" in patch) row.verifies_used_today = patch.verifiesUsedToday;
    if ("verifiesResetsAt" in patch) row.verifies_resets_at = patch.verifiesResetsAt ?? null;
    if ("createdAt" in patch) row.created_at = patch.createdAt;
    if ("updatedAt" in patch) row.updated_at = patch.updatedAt;
    if ("fromName" in patch) row.from_name = patch.fromName ?? null;
    if ("fromEmail" in patch) row.from_email = patch.fromEmail ?? null;
    if ("replyTo" in patch) row.reply_to = patch.replyTo ?? null;
    if ("physicalAddress" in patch) row.physical_address = patch.physicalAddress ?? null;
    if ("resendApiKey" in patch) row.resend_api_key = sealSecret(patch.resendApiKey);
    if ("resendWebhookId" in patch) row.resend_webhook_id = patch.resendWebhookId ?? null;
    if ("resendWebhookSecret" in patch) {
      row.resend_webhook_secret = sealSecret(patch.resendWebhookSecret);
    }
    if ("mailerooApiKey" in patch) row.maileroo_api_key = sealSecret(patch.mailerooApiKey);
    if ("smtpHost" in patch) row.smtp_host = patch.smtpHost ?? null;
    if ("smtpPort" in patch) row.smtp_port = patch.smtpPort ?? null;
    if ("smtpUser" in patch) row.smtp_user = patch.smtpUser ?? null;
    if ("smtpPass" in patch) row.smtp_pass = sealSecret(patch.smtpPass);
    if ("easyEmailProvider" in patch) {
      row.easy_email_provider = normalizeEasyEmailProvider(patch.easyEmailProvider);
    }
    if ("preferredSendPath" in patch) {
      row.preferred_send_path = patch.preferredSendPath ?? null;
    }
    if ("emailVerifyEnabled" in patch) {
      row.email_verify_enabled = patch.emailVerifyEnabled === false ? 0 : 1;
    }
    if ("findLeadsEnabled" in patch) {
      row.find_leads_enabled = patch.findLeadsEnabled === false ? 0 : 1;
    }
    if ("connectedMailbox" in patch) {
      row.connected_mailbox_json = patch.connectedMailbox
        ? JSON.stringify(patch.connectedMailbox)
        : null;
    }
    if ("outreachProfilesJson" in patch) {
      row.outreach_profiles_json = patch.outreachProfilesJson ?? null;
    }
    if ("profileSendSettingsJson" in patch) {
      row.profile_send_settings_json = sealSecret(patch.profileSendSettingsJson);
    }

    if (Object.keys(row).length === 0) return this.getWorkspace(id);
    const { clause, values } = buildSet(row);
    await this.db
      .prepare(`UPDATE workspaces SET ${clause} WHERE id = ?`)
      .bind(...values, id)
      .run();
    return this.getWorkspace(id);
  }

  async listWorkspaces(): Promise<Workspace[]> {
    const { results } = await this.db
      .prepare(`SELECT * FROM workspaces ORDER BY created_at DESC`)
      .all<WorkspaceRow>();
    return (results ?? []).map(rowToWorkspace);
  }

  async adminCountByWorkspace(): Promise<{
    leads: Record<string, number>;
    sent: Record<string, number>;
    runs: Record<string, number>;
  }> {
    const toMap = (rows: Array<{ workspace_id: string; n: number }> | null | undefined) => {
      const out: Record<string, number> = {};
      for (const r of rows ?? []) out[r.workspace_id] = Number(r.n ?? 0);
      return out;
    };
    const [leads, sent, runs] = await Promise.all([
      this.db
        .prepare(`SELECT workspace_id, COUNT(*) AS n FROM leads GROUP BY workspace_id`)
        .all<{ workspace_id: string; n: number }>(),
      this.db
        .prepare(
          `SELECT workspace_id, COUNT(*) AS n FROM outreach WHERE status = 'sent' GROUP BY workspace_id`,
        )
        .all<{ workspace_id: string; n: number }>(),
      this.db
        .prepare(`SELECT workspace_id, COUNT(*) AS n FROM runs GROUP BY workspace_id`)
        .all<{ workspace_id: string; n: number }>(),
    ]);
    return {
      leads: toMap(leads.results),
      sent: toMap(sent.results),
      runs: toMap(runs.results),
    };
  }

  async listAuthUsers(): Promise<
    Array<{
      id: string;
      email: string | null;
      name: string | null;
      isAdmin: boolean;
    }>
  > {
    try {
      const { results } = await this.db
        .prepare(
          `SELECT id, email, name, is_admin AS isAdmin
           FROM users ORDER BY email ASC`,
        )
        .all<{
          id: string;
          email: string | null;
          name: string | null;
          isAdmin: number | null;
        }>();
      return (results ?? []).map((r) => ({
        id: r.id,
        email: r.email,
        name: r.name,
        isAdmin: Boolean(r.isAdmin),
      }));
    } catch {
      // Migration 0018 not applied yet.
      const { results } = await this.db
        .prepare(`SELECT id, email, name FROM users ORDER BY email ASC`)
        .all<{ id: string; email: string | null; name: string | null }>();
      return (results ?? []).map((r) => ({ ...r, isAdmin: false }));
    }
  }

  // ---- Boards ----

  async createBoard(board: Board): Promise<Board> {
    await this.db
      .prepare(
        `INSERT INTO boards (id, workspace_id, name, is_default, outreach_profile_id, email_verify_enabled, open_tracking_enabled, signature_website_url, signature_utm_enabled, followup_enabled, followup_delay_days, followup_template, daily_send_cap, reply_inbound_seen_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        board.id,
        this.workspaceId,
        board.name,
        board.isDefault ? 1 : 0,
        board.outreachProfileId ?? null,
        board.emailVerifyEnabled === false ? 0 : 1,
        board.openTrackingEnabled === false ? 0 : 1,
        board.signatureWebsiteUrl ?? null,
        board.signatureUtmEnabled === true ? 1 : 0,
        board.followupEnabled === true ? 1 : 0,
        board.followupDelayDays ?? 6,
        board.followupTemplate ?? null,
        board.dailySendCap ?? 10,
        board.replyInboundSeenAt ?? null,
        board.createdAt,
        board.updatedAt,
      )
      .run();
    return board;
  }

  async updateBoard(id: string, patch: Partial<Board>): Promise<Board | null> {
    const row: Record<string, unknown> = {};
    if ("name" in patch) row.name = patch.name;
    if ("isDefault" in patch) row.is_default = patch.isDefault ? 1 : 0;
    if ("outreachProfileId" in patch) {
      row.outreach_profile_id = patch.outreachProfileId ?? null;
    }
    if ("emailVerifyEnabled" in patch) {
      row.email_verify_enabled = patch.emailVerifyEnabled === false ? 0 : 1;
    }
    if ("openTrackingEnabled" in patch) {
      row.open_tracking_enabled = patch.openTrackingEnabled === false ? 0 : 1;
    }
    if ("signatureWebsiteUrl" in patch) {
      row.signature_website_url = patch.signatureWebsiteUrl ?? null;
    }
    if ("signatureUtmEnabled" in patch) {
      row.signature_utm_enabled = patch.signatureUtmEnabled === true ? 1 : 0;
    }
    if ("followupEnabled" in patch) {
      row.followup_enabled = patch.followupEnabled === true ? 1 : 0;
    }
    if ("followupDelayDays" in patch) {
      row.followup_delay_days = patch.followupDelayDays ?? 6;
    }
    if ("followupTemplate" in patch) {
      row.followup_template = patch.followupTemplate ?? null;
    }
    if ("dailySendCap" in patch) {
      row.daily_send_cap = patch.dailySendCap ?? 10;
    }
    if ("replyInboundSeenAt" in patch) {
      row.reply_inbound_seen_at = patch.replyInboundSeenAt ?? null;
    }
    if ("updatedAt" in patch) row.updated_at = patch.updatedAt;
    if (Object.keys(row).length === 0) return this.getBoard(id);
    const { clause, values } = buildSet(row);
    await this.db
      .prepare(`UPDATE boards SET ${clause} WHERE id = ? AND workspace_id = ?`)
      .bind(...values, id, this.workspaceId)
      .run();
    return this.getBoard(id);
  }

  async getBoard(id: string): Promise<Board | null> {
    const row = await this.db
      .prepare(`SELECT * FROM boards WHERE id = ? AND workspace_id = ?`)
      .bind(id, this.workspaceId)
      .first<BoardRow>();
    return row ? rowToBoard(row) : null;
  }

  async getBoardAnywhere(id: string): Promise<Board | null> {
    const row = await this.db
      .prepare(`SELECT * FROM boards WHERE id = ?`)
      .bind(id)
      .first<BoardRow>();
    return row ? rowToBoard(row) : null;
  }

  async listBoards(): Promise<Board[]> {
    const { results } = await this.db
      .prepare(
        `SELECT * FROM boards WHERE workspace_id = ?
         ORDER BY is_default DESC, name ASC`,
      )
      .bind(this.workspaceId)
      .all<BoardRow>();
    return results.map(rowToBoard);
  }

  async deleteBoard(id: string): Promise<boolean> {
    // Legacy is_default boards must be deletable (ADR 0023) — no SQL guard.
    const result = await this.db
      .prepare(`DELETE FROM boards WHERE id = ? AND workspace_id = ?`)
      .bind(id, this.workspaceId)
      .run();
    if (result.meta.changes > 0) {
      await this.db.batch([
        this.db.prepare(`DELETE FROM board_members WHERE board_id = ?`).bind(id),
        this.db.prepare(`DELETE FROM board_invites WHERE board_id = ?`).bind(id),
        this.db.prepare(`DELETE FROM board_locks WHERE board_id = ?`).bind(id),
        this.db.prepare(`DELETE FROM contacts WHERE board_id = ?`).bind(id),
        this.db.prepare(`DELETE FROM tasks WHERE board_id = ?`).bind(id),
      ]);
    }
    return result.meta.changes > 0;
  }

  async listBoardMembers(boardId: string): Promise<BoardMember[]> {
    const { results } = await this.db
      .prepare(`SELECT * FROM board_members WHERE board_id = ?`)
      .bind(boardId)
      .all<{
        board_id: string;
        user_id: string;
        email: string | null;
        role: string;
        created_at: string;
      }>();
    return (results ?? []).map((r) => ({
      boardId: r.board_id,
      userId: r.user_id,
      email: r.email,
      role: r.role as BoardMemberRole,
      createdAt: r.created_at,
    }));
  }

  async upsertBoardMember(member: BoardMember): Promise<BoardMember> {
    await this.db
      .prepare(
        `INSERT INTO board_members (board_id, user_id, email, role, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(board_id, user_id) DO UPDATE SET
           email = excluded.email,
           role = excluded.role`,
      )
      .bind(
        member.boardId,
        member.userId,
        member.email,
        member.role,
        member.createdAt,
      )
      .run();
    return member;
  }

  async removeBoardMember(boardId: string, userId: string): Promise<boolean> {
    const result = await this.db
      .prepare(`DELETE FROM board_members WHERE board_id = ? AND user_id = ?`)
      .bind(boardId, userId)
      .run();
    return result.meta.changes > 0;
  }

  async listBoardIdsForMember(userId: string): Promise<string[]> {
    const { results } = await this.db
      .prepare(`SELECT board_id FROM board_members WHERE user_id = ?`)
      .bind(userId)
      .all<{ board_id: string }>();
    return (results ?? []).map((r) => r.board_id);
  }

  async createBoardInvite(invite: BoardInvite): Promise<BoardInvite> {
    await this.db
      .prepare(
        `INSERT INTO board_invites
         (id, board_id, email, role, invited_by_user_id, status, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        invite.id,
        invite.boardId,
        invite.email,
        invite.role,
        invite.invitedByUserId,
        invite.status,
        invite.createdAt,
        BOARD_INVITE_EXPIRES_AT_UNUSED,
      )
      .run();
    return invite;
  }

  async updateBoardInvite(
    id: string,
    patch: Partial<BoardInvite>,
  ): Promise<BoardInvite | null> {
    const row: Record<string, unknown> = {};
    if ("status" in patch) row.status = patch.status;
    if ("role" in patch) row.role = patch.role;
    if (Object.keys(row).length === 0) return this.getBoardInvite(id);
    const { clause, values } = buildSet(row);
    await this.db
      .prepare(`UPDATE board_invites SET ${clause} WHERE id = ?`)
      .bind(...values, id)
      .run();
    return this.getBoardInvite(id);
  }

  async getBoardInvite(id: string): Promise<BoardInvite | null> {
    const r = await this.db
      .prepare(`SELECT * FROM board_invites WHERE id = ?`)
      .bind(id)
      .first<BoardInviteRow>();
    if (!r) return null;
    const board = await this.getBoardAnywhere(r.board_id);
    return rowToBoardInvite(r, board?.name ?? "Board");
  }

  async listPendingInvitesForEmail(email: string): Promise<BoardInvite[]> {
    const key = email.trim().toLowerCase();
    const { results } = await this.db
      .prepare(
        `SELECT * FROM board_invites
         WHERE lower(email) = ? AND status = 'pending'`,
      )
      .bind(key)
      .all<BoardInviteRow>();
    const out: BoardInvite[] = [];
    for (const r of results ?? []) {
      const board = await this.getBoardAnywhere(r.board_id);
      out.push(rowToBoardInvite(r, board?.name ?? "Board"));
    }
    return out;
  }

  async listPendingInvitesForBoard(boardId: string): Promise<BoardInvite[]> {
    const { results } = await this.db
      .prepare(
        `SELECT * FROM board_invites WHERE board_id = ? AND status = 'pending'`,
      )
      .bind(boardId)
      .all<BoardInviteRow>();
    const board = await this.getBoardAnywhere(boardId);
    return (results ?? []).map((r) =>
      rowToBoardInvite(r, board?.name ?? "Board"),
    );
  }

  async getBoardLock(boardId: string): Promise<BoardLock | null> {
    const r = await this.db
      .prepare(`SELECT * FROM board_locks WHERE board_id = ?`)
      .bind(boardId)
      .first<{
        board_id: string;
        user_id: string;
        user_name: string | null;
        locked_at: string;
        expires_at: string;
        kind: string | null;
      }>();
    if (!r) return null;
    if (r.expires_at <= new Date().toISOString()) {
      await this.clearBoardLock(boardId);
      return null;
    }
    return {
      boardId: r.board_id,
      userId: r.user_id,
      userName: r.user_name,
      kind: (r.kind as BoardLock["kind"]) ?? null,
      lockedAt: r.locked_at,
      expiresAt: r.expires_at,
    };
  }

  async listBoardLocks(boardIds: string[]): Promise<BoardLock[]> {
    const ids = [...new Set(boardIds.filter(Boolean))];
    if (ids.length === 0) return [];
    const now = new Date().toISOString();
    const out: BoardLock[] = [];
    const CHUNK = 50;
    for (let i = 0; i < ids.length; i += CHUNK) {
      const chunk = ids.slice(i, i + CHUNK);
      const placeholders = chunk.map(() => "?").join(",");
      const { results } = await this.db
        .prepare(
          `SELECT * FROM board_locks
           WHERE board_id IN (${placeholders}) AND expires_at > ?`,
        )
        .bind(...chunk, now)
        .all<{
          board_id: string;
          user_id: string;
          user_name: string | null;
          locked_at: string;
          expires_at: string;
          kind: string | null;
        }>();
      for (const r of results) {
        out.push({
          boardId: r.board_id,
          userId: r.user_id,
          userName: r.user_name,
          kind: (r.kind as BoardLock["kind"]) ?? null,
          lockedAt: r.locked_at,
          expiresAt: r.expires_at,
        });
      }
    }
    return out;
  }

  async countLeadsByBoard(): Promise<
    Record<
      string,
      { total: number; contacted: number; sent: number; closed: number }
    >
  > {
    const { results } = await this.db
      .prepare(
        `SELECT board_id AS boardId,
                COUNT(*) AS total,
                SUM(CASE WHEN crm_stage IN ('contacted','in_conversation','closed') THEN 1 ELSE 0 END) AS contacted,
                SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END) AS sent,
                SUM(CASE WHEN crm_stage = 'closed' THEN 1 ELSE 0 END) AS closed
         FROM leads
         WHERE workspace_id = ? AND board_id IS NOT NULL
         GROUP BY board_id`,
      )
      .bind(this.workspaceId)
      .all<{
        boardId: string;
        total: number;
        contacted: number;
        sent: number;
        closed: number;
      }>();
    const map: Record<
      string,
      { total: number; contacted: number; sent: number; closed: number }
    > = {};
    for (const r of results) {
      if (!r.boardId) continue;
      map[r.boardId] = {
        total: Number(r.total) || 0,
        contacted: Number(r.contacted) || 0,
        sent: Number(r.sent) || 0,
        closed: Number(r.closed) || 0,
      };
    }
    return map;
  }

  async upsertBoardLock(lock: BoardLock): Promise<BoardLock> {
    await this.db
      .prepare(
        `INSERT INTO board_locks (board_id, user_id, user_name, kind, locked_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(board_id) DO UPDATE SET
           user_id = excluded.user_id,
           user_name = excluded.user_name,
           kind = excluded.kind,
           locked_at = excluded.locked_at,
           expires_at = excluded.expires_at`,
      )
      .bind(lock.boardId, lock.userId, lock.userName, lock.kind ?? null, lock.lockedAt, lock.expiresAt)
      .run();
    return lock;
  }

  async tryAcquireBoardLock(lock: BoardLock, nowIso: string): Promise<BoardLock | null> {
    await this.db
      .prepare(`DELETE FROM board_locks WHERE expires_at <= ?`)
      .bind(nowIso)
      .run();
    // Conditional upsert: only overwrite our own row or an expired one, so two
    // users starting a bulk action at once can't both win.
    const tryWrite = () =>
      this.db
        .prepare(
          `INSERT INTO board_locks (board_id, user_id, user_name, kind, locked_at, expires_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(board_id) DO UPDATE SET
             user_id = excluded.user_id,
             user_name = excluded.user_name,
             kind = excluded.kind,
             locked_at = excluded.locked_at,
             expires_at = excluded.expires_at
           WHERE board_locks.user_id = excluded.user_id OR board_locks.expires_at <= ?`,
        )
        .bind(lock.boardId, lock.userId, lock.userName, lock.kind ?? null, lock.lockedAt, lock.expiresAt, nowIso)
        .run();
    const res = await tryWrite();
    if (res.meta.changes > 0) return null;
    const holder = await this.getBoardLock(lock.boardId);
    if (holder && holder.userId !== lock.userId) return holder;
    // Holder vanished between the two statements — retry the conditional write.
    // Never fall back to unconditional upsertBoardLock (that can steal a lock
    // another user acquired in the gap).
    const retry = await tryWrite();
    if (retry.meta.changes > 0) return null;
    return (await this.getBoardLock(lock.boardId)) ?? holder;
  }

  async renewBoardLock(boardId: string, userId: string, expiresAt: string): Promise<boolean> {
    const res = await this.db
      .prepare(`UPDATE board_locks SET expires_at = ? WHERE board_id = ? AND user_id = ?`)
      .bind(expiresAt, boardId, userId)
      .run();
    return res.meta.changes > 0;
  }

  async recordDeletions(rows: Deletion[], pruneBeforeIso: string): Promise<void> {
    await this.db
      .prepare(`DELETE FROM deletions WHERE deleted_at <= ?`)
      .bind(pruneBeforeIso)
      .run();
    // 8 params/row; D1 caps bound params at 100 per statement.
    for (let i = 0; i < rows.length; i += 12) {
      const chunk = rows.slice(i, i + 12);
      await this.db
        .prepare(
          `INSERT OR REPLACE INTO deletions (id, entity_type, entity_id, entity_name, board_id, deleted_by_id, deleted_by_name, deleted_at)
           VALUES ${chunk.map(() => "(?, ?, ?, ?, ?, ?, ?, ?)").join(", ")}`,
        )
        .bind(
          ...chunk.flatMap((r) => [
            `${r.entityType}:${r.entityId}`,
            r.entityType,
            r.entityId,
            r.entityName,
            r.boardId,
            r.deletedById,
            r.deletedByName,
            r.deletedAt,
          ]),
        )
        .run();
    }
  }

  async listLeadNoteSeen(
    userId: string,
    leadIds: string[],
  ): Promise<Record<string, string>> {
    const ids = leadIds.filter(Boolean).slice(0, 400);
    if (!userId || ids.length === 0) return {};
    const out: Record<string, string> = {};
    for (let i = 0; i < ids.length; i += 80) {
      const chunk = ids.slice(i, i + 80);
      const { results } = await this.db
        .prepare(
          `SELECT lead_id, last_seen_at FROM lead_note_seen
           WHERE workspace_id = ? AND user_id = ?
             AND lead_id IN (${chunk.map(() => "?").join(", ")})`,
        )
        .bind(this.workspaceId, userId, ...chunk)
        .all<{ lead_id: string; last_seen_at: string }>();
      for (const row of results ?? []) out[row.lead_id] = row.last_seen_at;
    }
    return out;
  }

  async setLeadNoteSeen(
    userId: string,
    leadId: string,
    seenAt: string,
  ): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO lead_note_seen (workspace_id, user_id, lead_id, last_seen_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id, lead_id) DO UPDATE SET last_seen_at = excluded.last_seen_at`,
      )
      .bind(this.workspaceId, userId, leadId, seenAt)
      .run();
  }

  async listDeletions(filter: {
    boardIds?: string[];
    entityIds?: string[];
    sinceIso: string;
  }): Promise<Deletion[]> {
    const boardIds = (filter.boardIds ?? []).filter(Boolean).slice(0, 80);
    const entityIds = (filter.entityIds ?? []).filter(Boolean).slice(0, 15);
    if (boardIds.length === 0 && entityIds.length === 0) return [];
    const ors: string[] = [];
    if (boardIds.length) ors.push(`board_id IN (${boardIds.map(() => "?").join(", ")})`);
    if (entityIds.length) ors.push(`entity_id IN (${entityIds.map(() => "?").join(", ")})`);
    const { results } = await this.db
      .prepare(
        `SELECT * FROM deletions WHERE deleted_at > ? AND (${ors.join(" OR ")})
         ORDER BY deleted_at DESC LIMIT 300`,
      )
      .bind(filter.sinceIso, ...boardIds, ...entityIds)
      .all<{
        entity_type: string;
        entity_id: string;
        entity_name: string | null;
        board_id: string | null;
        deleted_by_id: string | null;
        deleted_by_name: string | null;
        deleted_at: string;
      }>();
    return (results ?? []).map((r) => ({
      entityType: r.entity_type as Deletion["entityType"],
      entityId: r.entity_id,
      entityName: r.entity_name,
      boardId: r.board_id,
      deletedById: r.deleted_by_id,
      deletedByName: r.deleted_by_name,
      deletedAt: r.deleted_at,
    }));
  }

  async clearBoardLock(boardId: string, userId?: string): Promise<boolean> {
    const result = userId
      ? await this.db
          .prepare(
            `DELETE FROM board_locks WHERE board_id = ? AND user_id = ?`,
          )
          .bind(boardId, userId)
          .run()
      : await this.db
          .prepare(`DELETE FROM board_locks WHERE board_id = ?`)
          .bind(boardId)
          .run();
    return result.meta.changes > 0;
  }

  async getMemberRole(
    boardId: string,
    userId: string,
  ): Promise<BoardMemberRole | null> {
    const r = await this.db
      .prepare(
        `SELECT role FROM board_members WHERE board_id = ? AND user_id = ?`,
      )
      .bind(boardId, userId)
      .first<{ role: string }>();
    return (r?.role as BoardMemberRole) ?? null;
  }

  // ---- Runs ----

  async createRun(run: Run): Promise<Run> {
    await this.db
      .prepare(
        `INSERT INTO runs
         (id, workspace_id, board_id, niche, location, offer_notes, sender_name, status, mode, provider,
          lead_count, error, created_at, completed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        run.id,
        this.workspaceId,
        run.boardId,
        run.niche,
        run.location,
        run.offerNotes,
        run.senderName,
        run.status,
        run.mode,
        run.provider,
        run.leadCount,
        run.error,
        run.createdAt,
        run.completedAt,
      )
      .run();
    return run;
  }

  async updateRun(id: string, patch: Partial<Run>): Promise<Run | null> {
    const row: Record<string, unknown> = {};
    if ("boardId" in patch) row.board_id = patch.boardId;
    if ("niche" in patch) row.niche = patch.niche;
    if ("location" in patch) row.location = patch.location ?? null;
    if ("offerNotes" in patch) row.offer_notes = patch.offerNotes ?? null;
    if ("senderName" in patch) row.sender_name = patch.senderName ?? null;
    if ("status" in patch) row.status = patch.status;
    if ("mode" in patch) row.mode = patch.mode;
    if ("provider" in patch) row.provider = patch.provider;
    if ("leadCount" in patch) row.lead_count = patch.leadCount;
    if ("error" in patch) row.error = patch.error ?? null;
    if ("createdAt" in patch) row.created_at = patch.createdAt;
    if ("completedAt" in patch) row.completed_at = patch.completedAt ?? null;

    if (Object.keys(row).length === 0) return this.getRun(id);
    const { clause, values } = buildSet(row);
    await this.db
      .prepare(`UPDATE runs SET ${clause} WHERE id = ? AND workspace_id = ?`)
      .bind(...values, id, this.workspaceId)
      .run();
    return this.getRun(id);
  }

  async getRun(id: string): Promise<Run | null> {
    const row = await this.db
      .prepare(`SELECT * FROM runs WHERE id = ? AND workspace_id = ?`)
      .bind(id, this.workspaceId)
      .first<RunRow>();
    return row ? rowToRun(row) : null;
  }

  async listRuns(): Promise<Run[]> {
    const { results } = await this.db
      .prepare(`SELECT * FROM runs WHERE workspace_id = ? ORDER BY created_at DESC`)
      .bind(this.workspaceId)
      .all<RunRow>();
    return results.map(rowToRun);
  }

  async getLatestRun(opts?: {
    boardId?: string | null;
    status?: Run["status"];
  }): Promise<Run | null> {
    const boardId = opts?.boardId?.trim() || null;
    const status = opts?.status;
    if (boardId && status) {
      const row = await this.db
        .prepare(
          `SELECT * FROM runs WHERE workspace_id = ? AND board_id = ? AND status = ?
           ORDER BY created_at DESC LIMIT 1`,
        )
        .bind(this.workspaceId, boardId, status)
        .first<RunRow>();
      return row ? rowToRun(row) : null;
    }
    if (boardId) {
      const row = await this.db
        .prepare(
          `SELECT * FROM runs WHERE workspace_id = ? AND board_id = ?
           ORDER BY created_at DESC LIMIT 1`,
        )
        .bind(this.workspaceId, boardId)
        .first<RunRow>();
      return row ? rowToRun(row) : null;
    }
    if (status) {
      const row = await this.db
        .prepare(
          `SELECT * FROM runs WHERE workspace_id = ? AND status = ?
           ORDER BY created_at DESC LIMIT 1`,
        )
        .bind(this.workspaceId, status)
        .first<RunRow>();
      return row ? rowToRun(row) : null;
    }
    const row = await this.db
      .prepare(
        `SELECT * FROM runs WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 1`,
      )
      .bind(this.workspaceId)
      .first<RunRow>();
    return row ? rowToRun(row) : null;
  }

  // ---- Leads ----

  async createLeads(leads: Lead[]): Promise<Lead[]> {
    if (leads.length === 0) return [];
    const stmts = leads.map((l) =>
      this.db
        .prepare(
          `INSERT INTO leads
           (id, workspace_id, run_id, board_id, company, website, emails, phones, contact_name,
            location, about_blurb, company_type, tags, fit_score, fit_reasons, source_url,
            status, crm_stage, contact_method, contacted_by_user_id, contacted_by_name,
            notes, follow_ups, custom_fields, waiting_on_us, demo_done,
            conversation_step, conversation_step_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          l.id,
          this.workspaceId,
          l.runId,
          l.boardId,
          l.company,
          l.website,
          str(l.emails),
          str(l.phones),
          l.contactName,
          l.location,
          l.aboutBlurb,
          l.companyType ?? null,
          str(l.tags),
          l.fitScore,
          str(l.fitReasons),
          l.sourceUrl,
          l.status,
          l.crmStage ?? "new",
          serializeContactMethods(l.contactMethods),
          l.contactedByUserId ?? null,
          l.contactedByName ?? null,
          l.notes ?? null,
          JSON.stringify((l.followUps ?? []).map(canonicalizeFollowUp)),
          JSON.stringify(l.customFields ?? {}),
          l.waitingOnUs ? 1 : 0,
          l.demoDone ? 1 : 0,
          l.conversationStep,
          l.conversationStepAt,
          l.createdAt,
        ),
    );
    await this.db.batch(stmts);
    return leads;
  }

  private leadPatchToRow(patch: Partial<Lead>): Record<string, unknown> {
    const row: Record<string, unknown> = {};
    if ("runId" in patch) row.run_id = patch.runId;
    if ("boardId" in patch) row.board_id = patch.boardId;
    if ("company" in patch) row.company = patch.company;
    if ("website" in patch) row.website = patch.website ?? null;
    if ("emails" in patch) row.emails = str(patch.emails!);
    if ("phones" in patch) row.phones = str(patch.phones!);
    if ("contactName" in patch) row.contact_name = patch.contactName ?? null;
    if ("location" in patch) row.location = patch.location ?? null;
    if ("aboutBlurb" in patch) row.about_blurb = patch.aboutBlurb ?? null;
    if ("companyType" in patch) row.company_type = patch.companyType ?? null;
    if ("country" in patch) row.country = patch.country ?? null;
    if ("leadSource" in patch) row.lead_source = patch.leadSource ?? null;
    if ("ownerName" in patch) row.owner_name = patch.ownerName ?? null;
    if ("emailThreadUrl" in patch) {
      row.email_thread_url = patch.emailThreadUrl ?? null;
    }
    if ("lastEmailAt" in patch) row.last_email_at = patch.lastEmailAt ?? null;
    if ("lastEmailSummary" in patch) {
      row.last_email_summary = patch.lastEmailSummary ?? null;
    }
    if ("tags" in patch) row.tags = str(patch.tags!);
    if ("fitScore" in patch) row.fit_score = patch.fitScore;
    if ("fitReasons" in patch) row.fit_reasons = str(patch.fitReasons!);
    if ("sourceUrl" in patch) row.source_url = patch.sourceUrl;
    if ("status" in patch) row.status = patch.status;
    if ("crmStage" in patch) row.crm_stage = patch.crmStage;
    if ("contactMethods" in patch) {
      row.contact_method = serializeContactMethods(patch.contactMethods);
    }
    if ("contactedByUserId" in patch) {
      row.contacted_by_user_id = patch.contactedByUserId ?? null;
    }
    if ("contactedByName" in patch) {
      row.contacted_by_name = patch.contactedByName ?? null;
    }
    if ("notes" in patch) row.notes = patch.notes ?? null;
    if ("followUps" in patch) {
      row.follow_ups = JSON.stringify(
        (patch.followUps ?? []).map(canonicalizeFollowUp),
      );
    }
    if ("customFields" in patch) row.custom_fields = JSON.stringify(patch.customFields ?? {});
    if ("leadTree" in patch) row.lead_tree = JSON.stringify(patch.leadTree ?? []);
    if ("updatedByName" in patch) row.updated_by_name = patch.updatedByName ?? null;
    if ("waitingOnUs" in patch) row.waiting_on_us = patch.waitingOnUs ? 1 : 0;
    if ("demoDone" in patch) row.demo_done = patch.demoDone ? 1 : 0;
    if ("conversationStep" in patch) {
      row.conversation_step = patch.conversationStep ?? null;
    }
    if ("conversationStepAt" in patch) {
      row.conversation_step_at = patch.conversationStepAt ?? null;
    }
    if ("contactedStep" in patch) {
      row.contacted_step = patch.contactedStep ?? null;
    }
    if ("createdAt" in patch) row.created_at = patch.createdAt;
    return row;
  }

  async updateLead(id: string, patch: Partial<Lead>): Promise<Lead | null> {
    const row = this.leadPatchToRow(patch);
    if (Object.keys(row).length === 0) return this.getLead(id);
    const { clause, values } = buildSet(row);
    await this.db
      .prepare(
        `UPDATE leads SET ${clause}, version = COALESCE(version, 0) + 1 WHERE id = ? AND workspace_id = ?`,
      )
      .bind(...values, id, this.workspaceId)
      .run();
    return this.getLead(id);
  }

  async updateLeadIfVersion(
    id: string,
    patch: Partial<Lead>,
    expectedVersion: number,
  ): Promise<Lead | null | false> {
    const row = this.leadPatchToRow(patch);
    const { clause, values } = buildSet(row);
    const set = clause ? `${clause}, ` : "";
    const res = await this.db
      .prepare(
        `UPDATE leads SET ${set}version = COALESCE(version, 0) + 1
         WHERE id = ? AND workspace_id = ? AND COALESCE(version, 0) = ?`,
      )
      .bind(...values, id, this.workspaceId, expectedVersion)
      .run();
    if ((res?.meta?.changes ?? 0) === 0) {
      const exists = await this.getLead(id);
      return exists ? false : null;
    }
    return this.getLead(id);
  }

  async claimIdempotencyKey(key: string, scope: string, ttlMs?: number): Promise<boolean> {
    const now = new Date();
    // A held key older than ttlMs is treated as abandoned and re-claimed.
    const staleBefore = ttlMs
      ? new Date(now.getTime() - ttlMs).toISOString()
      : "";
    const res = await this.db
      .prepare(
        `INSERT INTO idempotency_keys (workspace_id, key, scope, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(workspace_id, key) DO UPDATE SET created_at = excluded.created_at
         WHERE idempotency_keys.created_at < ?`,
      )
      .bind(this.workspaceId, key, scope, now.toISOString(), staleBefore)
      .run();
    return (res?.meta?.changes ?? 0) > 0;
  }

  async releaseIdempotencyKey(key: string): Promise<void> {
    await this.db
      .prepare(`DELETE FROM idempotency_keys WHERE workspace_id = ? AND key = ?`)
      .bind(this.workspaceId, key)
      .run();
  }

  async updateLeads(
    patches: Array<{ id: string; patch: Partial<Lead> }>,
  ): Promise<number> {
    if (patches.length === 0) return 0;
    const stmts = [];
    for (const { id, patch } of patches) {
      const row = this.leadPatchToRow(patch);
      if (Object.keys(row).length === 0) continue;
      const { clause, values } = buildSet(row);
      stmts.push(
        this.db
          .prepare(
            `UPDATE leads SET ${clause}, version = COALESCE(version, 0) + 1 WHERE id = ? AND workspace_id = ?`,
          )
          .bind(...values, id, this.workspaceId),
      );
    }
    if (stmts.length === 0) return 0;
    await this.db.batch(stmts);
    return stmts.length;
  }

  async getLead(id: string): Promise<Lead | null> {
    const row = await this.db
      .prepare(`SELECT * FROM leads WHERE id = ? AND workspace_id = ?`)
      .bind(id, this.workspaceId)
      .first<LeadRow>();
    if (!row) return null;
    const dedupe = emailDedupeUpdate(this.db, this.workspaceId, row.id, row.follow_ups);
    if (dedupe) await dedupe.run();
    return rowToLead(row);
  }

  async deleteLead(id: string): Promise<boolean> {
    // One atomic batch: a failure part-way can't leave the lead row behind
    // while its outreach/tasks are already gone (or vice versa).
    const ws = this.workspaceId;
    const results = await this.db.batch([
      this.db.prepare(`DELETE FROM outreach WHERE lead_id = ? AND workspace_id = ?`).bind(id, ws),
      this.db.prepare(`DELETE FROM lead_documents WHERE lead_id = ? AND workspace_id = ?`).bind(id, ws),
      this.db.prepare(`DELETE FROM tasks WHERE lead_id = ? AND workspace_id = ?`).bind(id, ws),
      this.db.prepare(`DELETE FROM lead_note_seen WHERE lead_id = ? AND workspace_id = ?`).bind(id, ws),
      this.db.prepare(`DELETE FROM leads WHERE id = ? AND workspace_id = ?`).bind(id, ws),
    ]);
    return (results[4]?.meta?.changes ?? 0) > 0;
  }

  async deleteLeads(ids: string[]): Promise<number> {
    const unique = [...new Set(ids.filter(Boolean))];
    if (unique.length === 0) return 0;
    let deleted = 0;
    // D1 batch limit — chunk deletes.
    const CHUNK = 40;
    for (let i = 0; i < unique.length; i += CHUNK) {
      const chunk = unique.slice(i, i + CHUNK);
      const placeholders = chunk.map(() => "?").join(",");
      const ws = this.workspaceId;
      const results = await this.db.batch([
        this.db.prepare(`DELETE FROM outreach WHERE workspace_id = ? AND lead_id IN (${placeholders})`).bind(ws, ...chunk),
        this.db.prepare(`DELETE FROM lead_documents WHERE workspace_id = ? AND lead_id IN (${placeholders})`).bind(ws, ...chunk),
        this.db.prepare(`DELETE FROM tasks WHERE workspace_id = ? AND lead_id IN (${placeholders})`).bind(ws, ...chunk),
        this.db.prepare(`DELETE FROM lead_note_seen WHERE workspace_id = ? AND lead_id IN (${placeholders})`).bind(ws, ...chunk),
        this.db.prepare(`DELETE FROM leads WHERE workspace_id = ? AND id IN (${placeholders})`).bind(ws, ...chunk),
      ]);
      deleted += results[4]?.meta?.changes ?? 0;
    }
    return deleted;
  }

  async listContacts(boardId?: string): Promise<Contact[]> {
    const sql = boardId
      ? `SELECT * FROM contacts WHERE workspace_id = ? AND board_id = ? ORDER BY created_at DESC`
      : `SELECT * FROM contacts WHERE workspace_id = ? ORDER BY created_at DESC`;
    const stmt = boardId
      ? this.db.prepare(sql).bind(this.workspaceId, boardId)
      : this.db.prepare(sql).bind(this.workspaceId);
    const { results } = await stmt.all<ContactRow>();
    return (results ?? []).map(rowToContact);
  }

  async getContact(id: string): Promise<Contact | null> {
    const row = await this.db
      .prepare(`SELECT * FROM contacts WHERE id = ? AND workspace_id = ?`)
      .bind(id, this.workspaceId)
      .first<ContactRow>();
    return row ? rowToContact(row) : null;
  }

  async createContact(contact: Contact): Promise<Contact> {
    await this.db
      .prepare(
        `INSERT INTO contacts
         (id, workspace_id, board_id, name, organization, email, phone, location, follow_ups, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        contact.id,
        this.workspaceId,
        contact.boardId,
        contact.name,
        contact.organization ?? null,
        contact.email ?? null,
        contact.phone ?? null,
        contact.location ?? null,
        JSON.stringify((contact.followUps ?? []).map(canonicalizeFollowUp)),
        contact.createdAt,
      )
      .run();
    return contact;
  }

  async updateContact(
    id: string,
    patch: Partial<Contact>,
  ): Promise<Contact | null> {
    const row: Record<string, unknown> = {};
    if ("boardId" in patch) row.board_id = patch.boardId;
    if ("name" in patch) row.name = patch.name;
    if ("organization" in patch) row.organization = patch.organization ?? null;
    if ("email" in patch) row.email = patch.email ?? null;
    if ("phone" in patch) row.phone = patch.phone ?? null;
    if ("location" in patch) row.location = patch.location ?? null;
    if ("followUps" in patch) {
      row.follow_ups = JSON.stringify(
        (patch.followUps ?? []).map(canonicalizeFollowUp),
      );
    }
    if (Object.keys(row).length === 0) return this.getContact(id);
    const { clause, values } = buildSet(row);
    await this.db
      .prepare(`UPDATE contacts SET ${clause} WHERE id = ? AND workspace_id = ?`)
      .bind(...values, id, this.workspaceId)
      .run();
    return this.getContact(id);
  }

  async deleteContact(id: string): Promise<boolean> {
    await this.db
      .prepare(`DELETE FROM tasks WHERE contact_id = ? AND workspace_id = ?`)
      .bind(id, this.workspaceId)
      .run();
    const result = await this.db
      .prepare(`DELETE FROM contacts WHERE id = ? AND workspace_id = ?`)
      .bind(id, this.workspaceId)
      .run();
    return (result.meta?.changes ?? 0) > 0;
  }

  async listTasks(boardId?: string): Promise<Task[]> {
    const sql = boardId
      ? `SELECT * FROM tasks WHERE workspace_id = ? AND board_id = ? ORDER BY updated_at DESC`
      : `SELECT * FROM tasks WHERE workspace_id = ? ORDER BY updated_at DESC`;
    const stmt = boardId
      ? this.db.prepare(sql).bind(this.workspaceId, boardId)
      : this.db.prepare(sql).bind(this.workspaceId);
    const { results } = await stmt.all<TaskRow>();
    return (results ?? []).map(rowToTask);
  }

  async getTask(id: string): Promise<Task | null> {
    const row = await this.db
      .prepare(`SELECT * FROM tasks WHERE id = ? AND workspace_id = ?`)
      .bind(id, this.workspaceId)
      .first<TaskRow>();
    return row ? rowToTask(row) : null;
  }

  async createTask(task: Task): Promise<Task> {
    const assigneesJson = assigneesToJson(task.assignees ?? []);
    await this.db
      .prepare(
        `INSERT INTO tasks
         (id, workspace_id, board_id, title, owner_user_id, owner_name, assignees_json,
          deadline, status, lead_id, contact_id, journal_follow_up_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        task.id,
        this.workspaceId,
        task.boardId,
        task.title,
        task.ownerUserId,
        task.ownerName,
        assigneesJson,
        task.deadline,
        task.status,
        task.leadId,
        task.contactId,
        task.journalFollowUpId,
        task.createdAt,
        task.updatedAt,
      )
      .run();
    return task;
  }

  async updateTask(id: string, patch: Partial<Task>): Promise<Task | null> {
    const row: Record<string, unknown> = {};
    if ("boardId" in patch) row.board_id = patch.boardId;
    if ("title" in patch) row.title = patch.title;
    if ("ownerUserId" in patch) row.owner_user_id = patch.ownerUserId ?? null;
    if ("ownerName" in patch) row.owner_name = patch.ownerName ?? null;
    if ("assignees" in patch) {
      row.assignees_json = assigneesToJson(patch.assignees ?? []);
    }
    if ("deadline" in patch) row.deadline = patch.deadline ?? null;
    if ("status" in patch) row.status = patch.status;
    if ("leadId" in patch) row.lead_id = patch.leadId ?? null;
    if ("contactId" in patch) row.contact_id = patch.contactId ?? null;
    if ("journalFollowUpId" in patch) {
      row.journal_follow_up_id = patch.journalFollowUpId ?? null;
    }
    if ("updatedAt" in patch) row.updated_at = patch.updatedAt;
    if (Object.keys(row).length === 0) return this.getTask(id);
    const { clause, values } = buildSet(row);
    await this.db
      .prepare(`UPDATE tasks SET ${clause} WHERE id = ? AND workspace_id = ?`)
      .bind(...values, id, this.workspaceId)
      .run();
    return this.getTask(id);
  }

  /**
   * Insert or update by id (idempotent): keeps status/assignees of an existing
   * row and only refreshes title, deadline and highlight.
   */
  async upsertHighlightTask(task: Task): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO tasks
         (id, workspace_id, board_id, title, owner_user_id, owner_name, assignees_json,
          deadline, status, lead_id, contact_id, journal_follow_up_id, highlight, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 1, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           deadline = excluded.deadline,
           highlight = 1,
           updated_at = excluded.updated_at
         WHERE tasks.workspace_id = excluded.workspace_id`,
      )
      .bind(
        task.id,
        this.workspaceId,
        task.boardId,
        task.title,
        task.ownerUserId,
        task.ownerName,
        assigneesToJson(task.assignees ?? []),
        task.deadline,
        task.status,
        task.leadId,
        task.createdAt,
        task.updatedAt,
      )
      .run();
  }

  async deleteTask(id: string): Promise<boolean> {
    const result = await this.db
      .prepare(`DELETE FROM tasks WHERE id = ? AND workspace_id = ?`)
      .bind(id, this.workspaceId)
      .run();
    return (result.meta?.changes ?? 0) > 0;
  }

  async deleteTasksByLead(leadId: string): Promise<number> {
    const result = await this.db
      .prepare(`DELETE FROM tasks WHERE lead_id = ? AND workspace_id = ?`)
      .bind(leadId, this.workspaceId)
      .run();
    return result.meta?.changes ?? 0;
  }

  async deleteTasksByContact(contactId: string): Promise<number> {
    const result = await this.db
      .prepare(`DELETE FROM tasks WHERE contact_id = ? AND workspace_id = ?`)
      .bind(contactId, this.workspaceId)
      .run();
    return result.meta?.changes ?? 0;
  }

  async deleteTasksByBoard(boardId: string): Promise<number> {
    const result = await this.db
      .prepare(`DELETE FROM tasks WHERE board_id = ? AND workspace_id = ?`)
      .bind(boardId, this.workspaceId)
      .run();
    return result.meta?.changes ?? 0;
  }

  async listLeadDocuments(leadId: string): Promise<LeadDocument[]> {
    const { results } = await this.db
      .prepare(
        `SELECT id, workspace_id, lead_id, name, mime_type, size, created_at
         FROM lead_documents
         WHERE workspace_id = ? AND lead_id = ?
         ORDER BY created_at DESC`,
      )
      .bind(this.workspaceId, leadId)
      .all<LeadDocumentRow>();
    return (results ?? []).map(rowToLeadDocument);
  }

  async getLeadDocument(id: string): Promise<LeadDocument | null> {
    const row = await this.db
      .prepare(
        `SELECT id, workspace_id, lead_id, name, mime_type, size, created_at
         FROM lead_documents
         WHERE id = ? AND workspace_id = ?`,
      )
      .bind(id, this.workspaceId)
      .first<LeadDocumentRow>();
    return row ? rowToLeadDocument(row) : null;
  }

  async getLeadDocumentBytes(id: string): Promise<Uint8Array | null> {
    const row = await this.db
      .prepare(
        `SELECT content FROM lead_documents WHERE id = ? AND workspace_id = ?`,
      )
      .bind(id, this.workspaceId)
      .first<{ content: unknown }>();
    return bytesFromD1(row?.content);
  }

  async createLeadDocument(
    doc: LeadDocument,
    bytes: Uint8Array,
  ): Promise<LeadDocument> {
    await this.db
      .prepare(
        `INSERT INTO lead_documents
         (id, workspace_id, lead_id, name, mime_type, size, content, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        doc.id,
        this.workspaceId,
        doc.leadId,
        doc.name,
        doc.mimeType,
        doc.size,
        bytes,
        doc.createdAt,
      )
      .run();
    return doc;
  }

  async deleteLeadDocument(id: string): Promise<boolean> {
    const result = await this.db
      .prepare(`DELETE FROM lead_documents WHERE id = ? AND workspace_id = ?`)
      .bind(id, this.workspaceId)
      .run();
    return (result.meta?.changes ?? 0) > 0;
  }

  async reassignOrphansToBoard(boardId: string): Promise<void> {
    if (!boardId) return;
    const orphanLead = await this.db
      .prepare(
        `SELECT id FROM leads
         WHERE workspace_id = ? AND (board_id IS NULL OR board_id = '')
         LIMIT 1`,
      )
      .bind(this.workspaceId)
      .first<{ id: string }>();
    if (orphanLead) {
      await this.db
        .prepare(
          `UPDATE leads SET board_id = ?
           WHERE workspace_id = ? AND (board_id IS NULL OR board_id = '')`,
        )
        .bind(boardId, this.workspaceId)
        .run();
    }
    const orphanRun = await this.db
      .prepare(
        `SELECT id FROM runs
         WHERE workspace_id = ? AND (board_id IS NULL OR board_id = '')
         LIMIT 1`,
      )
      .bind(this.workspaceId)
      .first<{ id: string }>();
    if (orphanRun) {
      await this.db
        .prepare(
          `UPDATE runs SET board_id = ?
           WHERE workspace_id = ? AND (board_id IS NULL OR board_id = '')`,
        )
        .bind(boardId, this.workspaceId)
        .run();
    }
  }

  async deleteLeadsByBoard(boardId: string): Promise<number> {
    if (!boardId) return 0;
    // Prefer set-based deletes so we never ship thousands of ids over the wire.
    await this.db
      .prepare(
        `DELETE FROM outreach WHERE workspace_id = ? AND lead_id IN (
           SELECT id FROM leads WHERE workspace_id = ? AND board_id = ?
         )`,
      )
      .bind(this.workspaceId, this.workspaceId, boardId)
      .run();
    await this.db
      .prepare(
        `DELETE FROM lead_documents WHERE workspace_id = ? AND lead_id IN (
           SELECT id FROM leads WHERE workspace_id = ? AND board_id = ?
         )`,
      )
      .bind(this.workspaceId, this.workspaceId, boardId)
      .run();
    const result = await this.db
      .prepare(`DELETE FROM leads WHERE workspace_id = ? AND board_id = ?`)
      .bind(this.workspaceId, boardId)
      .run();
    await this.db
      .prepare(`DELETE FROM contacts WHERE workspace_id = ? AND board_id = ?`)
      .bind(this.workspaceId, boardId)
      .run();
    await this.db
      .prepare(`DELETE FROM tasks WHERE workspace_id = ? AND board_id = ?`)
      .bind(this.workspaceId, boardId)
      .run();
    return result.meta?.changes ?? 0;
  }

  private listLeadsStmt(filter?: LeadListFilter): D1PreparedStatement {
    const limit =
      filter?.limit != null && filter.limit >= 0 ? Math.floor(filter.limit) : null;
    const offset = Math.max(0, Math.floor(filter?.offset ?? 0));
    const pageSql = limit != null ? ` LIMIT ? OFFSET ?` : "";
    const pageBind = limit != null ? [limit, offset] : [];
    const orderSql = `ORDER BY
         CASE WHEN o.status = 'sent' THEN o.sent_at ELSE NULL END DESC,
         l.created_at DESC,
         l.id DESC`;
    const bind: unknown[] = [this.workspaceId];
    let where = `WHERE l.workspace_id = ?`;
    if (filter?.runId) {
      where += ` AND l.run_id = ?`;
      bind.push(filter.runId);
    }
    if (filter?.boardId) {
      where += ` AND l.board_id = ?`;
      bind.push(filter.boardId);
    }
    if (filter?.lane) {
      where += ` AND (${hydrateLaneSql(filter.lane)})`;
    }
    if (filter?.conversationSteps && filter.conversationSteps.length > 0) {
      where += ` AND l.conversation_step IN (${filter.conversationSteps.map(() => "?").join(", ")})`;
      bind.push(...filter.conversationSteps);
    }
    const cols = filter?.columns === "card" ? CARD_LEAD_SELECT : "l.*";
    return this.db
      .prepare(
        `SELECT ${cols} FROM leads l
         LEFT JOIN outreach o ON o.id = (
           SELECT o2.id FROM outreach o2
           WHERE o2.lead_id = l.id AND o2.workspace_id = l.workspace_id
           ORDER BY CASE WHEN o2.status IN ('sent', 'sending') THEN 1 ELSE 0 END ASC,
                    o2.updated_at DESC, o2.created_at DESC
           LIMIT 1
         )
         ${where}
         ${orderSql}${pageSql}`,
      )
      .bind(...bind, ...pageBind);
  }

  private async finishListedLeads(results: LeadRow[]): Promise<Lead[]> {
    const dedupes = results
      .map((row) => emailDedupeUpdate(this.db, this.workspaceId, row.id, row.follow_ups))
      .filter((stmt): stmt is D1PreparedStatement => stmt != null);
    if (dedupes.length > 0) await this.db.batch(dedupes);
    return results.map(rowToLead);
  }

  async listLeads(filter?: LeadListFilter): Promise<Lead[]> {
    const { results } = await this.listLeadsStmt(filter).all<LeadRow>();
    return this.finishListedLeads(results);
  }

  /** Several lead lists in one D1 round trip (per-lane board hydrate). */
  async listLeadsMany(filters: LeadListFilter[]): Promise<Lead[][]> {
    if (filters.length === 0) return [];
    const res = await this.db.batch<LeadRow>(
      filters.map((f) => this.listLeadsStmt(f)),
    );
    const all = res.map((r) => r.results ?? []);
    await this.finishListedLeads(all.flat());
    return all.map((rows) => rows.map(rowToLead));
  }

  async countLeads(filter?: LeadListFilter): Promise<number> {
    if (filter?.runId && filter?.boardId) {
      const row = await this.db
        .prepare(
          `SELECT COUNT(*) AS n FROM leads WHERE workspace_id = ? AND run_id = ? AND board_id = ?`,
        )
        .bind(this.workspaceId, filter.runId, filter.boardId)
        .first<{ n: number }>();
      return Number(row?.n ?? 0);
    }
    if (filter?.runId) {
      const row = await this.db
        .prepare(`SELECT COUNT(*) AS n FROM leads WHERE workspace_id = ? AND run_id = ?`)
        .bind(this.workspaceId, filter.runId)
        .first<{ n: number }>();
      return Number(row?.n ?? 0);
    }
    if (filter?.boardId) {
      const row = await this.db
        .prepare(`SELECT COUNT(*) AS n FROM leads WHERE workspace_id = ? AND board_id = ?`)
        .bind(this.workspaceId, filter.boardId)
        .first<{ n: number }>();
      return Number(row?.n ?? 0);
    }
    const row = await this.db
      .prepare(`SELECT COUNT(*) AS n FROM leads WHERE workspace_id = ?`)
      .bind(this.workspaceId)
      .first<{ n: number }>();
    return Number(row?.n ?? 0);
  }

  async summarizeLeads(filter?: LeadListFilter): Promise<{
    total: number;
    byCrmStage: Record<string, number>;
    byStatus: Record<string, number>;
    avgFitScore: number;
  }> {
    const where =
      filter?.boardId != null
        ? `WHERE workspace_id = ? AND board_id = ?`
        : `WHERE workspace_id = ?`;
    const binds =
      filter?.boardId != null
        ? [this.workspaceId, filter.boardId]
        : [this.workspaceId];

    const [stageRows, statusRows, agg] = await Promise.all([
      this.db
        .prepare(
          `SELECT COALESCE(crm_stage, 'new') AS k, COUNT(*) AS n FROM leads ${where} GROUP BY COALESCE(crm_stage, 'new')`,
        )
        .bind(...binds)
        .all<{ k: string; n: number }>(),
      this.db
        .prepare(
          `SELECT status AS k, COUNT(*) AS n FROM leads ${where} GROUP BY status`,
        )
        .bind(...binds)
        .all<{ k: string; n: number }>(),
      this.db
        .prepare(
          `SELECT COUNT(*) AS total, COALESCE(AVG(fit_score), 0) AS avgFit FROM leads ${where}`,
        )
        .bind(...binds)
        .first<{ total: number; avgFit: number }>(),
    ]);

    const byCrmStage: Record<string, number> = {};
    for (const r of stageRows.results ?? []) {
      byCrmStage[r.k] = Number(r.n) || 0;
    }
    const byStatus: Record<string, number> = {};
    for (const r of statusRows.results ?? []) {
      byStatus[r.k] = Number(r.n) || 0;
    }
    return {
      total: Number(agg?.total ?? 0),
      byCrmStage,
      byStatus,
      avgFitScore: Math.round(Number(agg?.avgFit ?? 0)),
    };
  }

  async summarizeOutreach(boardId?: string | null): Promise<{
    sentCount: number;
    draftedCount: number;
  }> {
    if (boardId) {
      const row = await this.db
        .prepare(
          `SELECT
             SUM(CASE WHEN o.status = 'sent' THEN 1 ELSE 0 END) AS sentCount,
             SUM(CASE WHEN o.status IN ('draft', 'approved') THEN 1 ELSE 0 END) AS draftedCount
           FROM outreach o
           INNER JOIN leads l ON l.id = o.lead_id
           WHERE o.workspace_id = ? AND l.board_id = ?`,
        )
        .bind(this.workspaceId, boardId)
        .first<{ sentCount: number; draftedCount: number }>();
      return {
        sentCount: Number(row?.sentCount ?? 0),
        draftedCount: Number(row?.draftedCount ?? 0),
      };
    }
    const row = await this.db
      .prepare(
        `SELECT
           SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END) AS sentCount,
           SUM(CASE WHEN status IN ('draft', 'approved') THEN 1 ELSE 0 END) AS draftedCount
         FROM outreach WHERE workspace_id = ?`,
      )
      .bind(this.workspaceId)
      .first<{ sentCount: number; draftedCount: number }>();
    return {
      sentCount: Number(row?.sentCount ?? 0),
      draftedCount: Number(row?.draftedCount ?? 0),
    };
  }

  // ---- Outreach ----

  async upsertOutreach(outreach: Outreach): Promise<Outreach> {
    await this.db
      .prepare(
        `INSERT INTO outreach
         (id, workspace_id, lead_id, run_id, to_email, subject, body, status,
          delivery_status, sent_at, error, created_at, updated_at,
          mailbox_id, mailbox_email, scheduled_for, sequence_step,
          in_reply_to, references_header, message_id, rfc_message_id,
          first_opened_at, open_count, first_clicked_at, click_count)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           lead_id          = excluded.lead_id,
           run_id           = excluded.run_id,
           to_email         = excluded.to_email,
           subject          = excluded.subject,
           body             = excluded.body,
           status           = excluded.status,
           delivery_status  = excluded.delivery_status,
           sent_at          = excluded.sent_at,
           error            = excluded.error,
           mailbox_id       = excluded.mailbox_id,
           mailbox_email    = excluded.mailbox_email,
           scheduled_for    = excluded.scheduled_for,
           sequence_step    = excluded.sequence_step,
           in_reply_to      = excluded.in_reply_to,
           references_header = excluded.references_header,
           message_id       = excluded.message_id,
           rfc_message_id   = excluded.rfc_message_id,
           first_opened_at  = excluded.first_opened_at,
           open_count       = excluded.open_count,
           first_clicked_at = excluded.first_clicked_at,
           click_count      = excluded.click_count,
           updated_at       = excluded.updated_at`,
      )
      .bind(
        outreach.id,
        this.workspaceId,
        outreach.leadId,
        outreach.runId,
        outreach.toEmail,
        outreach.subject,
        outreach.body,
        outreach.status,
        outreach.deliveryStatus ?? "unknown",
        outreach.sentAt,
        outreach.error,
        outreach.createdAt,
        outreach.updatedAt,
        outreach.mailboxId ?? null,
        outreach.mailboxEmail ?? null,
        outreach.scheduledFor ?? null,
        outreach.sequenceStep ?? 0,
        outreach.inReplyTo ?? null,
        outreach.referencesHeader ?? null,
        outreach.messageId ?? null,
        outreach.rfcMessageId ?? null,
        outreach.firstOpenedAt ?? null,
        outreach.openCount ?? 0,
        outreach.firstClickedAt ?? null,
        outreach.clickCount ?? 0,
      )
      .run();
    return outreach;
  }

  async updateOutreach(
    id: string,
    patch: Partial<Outreach>,
  ): Promise<Outreach | null> {
    const row: Record<string, unknown> = {};
    if ("leadId" in patch) row.lead_id = patch.leadId;
    if ("runId" in patch) row.run_id = patch.runId;
    if ("toEmail" in patch) row.to_email = patch.toEmail ?? null;
    if ("subject" in patch) row.subject = patch.subject;
    if ("body" in patch) row.body = patch.body;
    if ("status" in patch) row.status = patch.status;
    if ("deliveryStatus" in patch) row.delivery_status = patch.deliveryStatus ?? "unknown";
    if ("sentAt" in patch) row.sent_at = patch.sentAt ?? null;
    if ("error" in patch) row.error = patch.error ?? null;
    if ("mailboxId" in patch) row.mailbox_id = patch.mailboxId ?? null;
    if ("mailboxEmail" in patch) row.mailbox_email = patch.mailboxEmail ?? null;
    if ("scheduledFor" in patch) row.scheduled_for = patch.scheduledFor ?? null;
    if ("sequenceStep" in patch) row.sequence_step = patch.sequenceStep ?? 0;
    if ("inReplyTo" in patch) row.in_reply_to = patch.inReplyTo ?? null;
    if ("referencesHeader" in patch) {
      row.references_header = patch.referencesHeader ?? null;
    }
    if ("messageId" in patch) row.message_id = patch.messageId ?? null;
    if ("rfcMessageId" in patch) row.rfc_message_id = patch.rfcMessageId ?? null;
    if ("firstOpenedAt" in patch) row.first_opened_at = patch.firstOpenedAt ?? null;
    if ("openCount" in patch) row.open_count = patch.openCount ?? 0;
    if ("firstClickedAt" in patch) {
      row.first_clicked_at = patch.firstClickedAt ?? null;
    }
    if ("clickCount" in patch) row.click_count = patch.clickCount ?? 0;
    if ("lastOpenedAt" in patch) row.last_opened_at = patch.lastOpenedAt ?? null;
    if ("realOpenCount" in patch) row.real_open_count = patch.realOpenCount ?? 0;
    if ("lastOpenIp" in patch) row.last_open_ip = patch.lastOpenIp ?? null;
    if ("lastOpenUserAgent" in patch) {
      row.last_open_user_agent = patch.lastOpenUserAgent ?? null;
    }
    if ("lastOpenAutomatic" in patch) {
      row.last_open_automatic =
        patch.lastOpenAutomatic == null ? null : patch.lastOpenAutomatic ? 1 : 0;
    }
    if ("deliveredAt" in patch) row.delivered_at = patch.deliveredAt ?? null;
    if ("bounceReason" in patch) row.bounce_reason = patch.bounceReason ?? null;
    if ("deferredAt" in patch) row.deferred_at = patch.deferredAt ?? null;
    if ("deferredReason" in patch) {
      row.deferred_reason = patch.deferredReason ?? null;
    }
    if ("complainedAt" in patch) row.complained_at = patch.complainedAt ?? null;
    if ("createdAt" in patch) row.created_at = patch.createdAt;
    if ("updatedAt" in patch) row.updated_at = patch.updatedAt;

    if (Object.keys(row).length === 0) return this.getOutreach(id);
    const { clause, values } = buildSet(row);
    await this.db
      .prepare(`UPDATE outreach SET ${clause} WHERE id = ? AND workspace_id = ?`)
      .bind(...values, id, this.workspaceId)
      .run();
    return this.getOutreach(id);
  }

  // ── SMTP mailbox pool ──────────────────────────────────────────────
  async listMailboxes(profileId: string): Promise<SmtpMailbox[]> {
    const { results } = await this.db
      .prepare(
        `SELECT * FROM smtp_mailboxes WHERE workspace_id = ? AND profile_id = ?
         ORDER BY created_at ASC, id ASC`,
      )
      .bind(this.workspaceId, profileId)
      .all<MailboxRow>();
    return results.map(rowToMailbox);
  }

  async getMailbox(id: string): Promise<SmtpMailbox | null> {
    const row = await this.db
      .prepare(`SELECT * FROM smtp_mailboxes WHERE id = ? AND workspace_id = ?`)
      .bind(id, this.workspaceId)
      .first<MailboxRow>();
    return row ? rowToMailbox(row) : null;
  }

  async saveMailbox(m: SmtpMailbox): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO smtp_mailboxes (
           id, workspace_id, profile_id, from_name, from_email, host, port,
           username, pass_enc, enabled, daily_cap, ramp_start, ramp_steps,
           cap_override, last_sent_at, created_at, updated_at, kind
         ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET
           from_name = excluded.from_name, from_email = excluded.from_email,
           host = excluded.host, port = excluded.port,
           username = excluded.username, pass_enc = excluded.pass_enc,
           enabled = excluded.enabled, daily_cap = excluded.daily_cap,
           ramp_start = excluded.ramp_start, ramp_steps = excluded.ramp_steps,
           cap_override = excluded.cap_override, updated_at = excluded.updated_at,
           kind = excluded.kind
         WHERE smtp_mailboxes.workspace_id = excluded.workspace_id`,
      )
      .bind(
        m.id,
        this.workspaceId,
        m.profileId,
        m.fromName,
        m.fromEmail,
        m.host,
        m.port,
        m.username,
        m.passEnc,
        m.enabled ? 1 : 0,
        m.dailyCap,
        m.rampStart,
        m.rampSteps ? JSON.stringify(m.rampSteps) : null,
        m.capOverride,
        m.lastSentAt,
        m.createdAt,
        m.updatedAt,
        m.kind === "resend" ? "resend" : "smtp",
      )
      .run();
  }

  async deleteMailbox(id: string): Promise<boolean> {
    const owned = await this.getMailbox(id);
    if (!owned) return false;
    await this.db.batch([
      this.db.prepare(`DELETE FROM smtp_mailbox_daily WHERE mailbox_id = ?`).bind(id),
      this.db
        .prepare(`DELETE FROM smtp_mailboxes WHERE id = ? AND workspace_id = ?`)
        .bind(id, this.workspaceId),
    ]);
    return true;
  }

  async mailboxSendCounts(
    day: string,
    ids: string[],
  ): Promise<Record<string, number>> {
    if (ids.length === 0) return {};
    const out: Record<string, number> = {};
    // D1 caps bound parameters at 100; keep chunks well under that (day + ids).
    const CHUNK = 50;
    for (let i = 0; i < ids.length; i += CHUNK) {
      const chunk = ids.slice(i, i + CHUNK);
      const marks = chunk.map(() => "?").join(",");
      const { results } = await this.db
        .prepare(
          `SELECT mailbox_id, count FROM smtp_mailbox_daily
           WHERE day = ? AND mailbox_id IN (${marks})`,
        )
        .bind(day, ...chunk)
        .all<{ mailbox_id: string; count: number }>();
      for (const r of results) out[r.mailbox_id] = r.count;
    }
    return out;
  }

  /** Atomically take one send slot; false when `cap` is already reached. */
  async reserveMailboxSend(
    mailboxId: string,
    day: string,
    cap: number,
  ): Promise<boolean> {
    if (cap <= 0) return false;
    const res = await this.db
      .prepare(
        `INSERT INTO smtp_mailbox_daily (mailbox_id, day, count) VALUES (?, ?, 1)
         ON CONFLICT(mailbox_id, day) DO UPDATE SET count = count + 1
         WHERE count < ?`,
      )
      .bind(mailboxId, day, cap)
      .run();
    const changed = (res as { meta?: { changes?: number } }).meta?.changes ?? 0;
    if (!changed) return false;
    await this.db
      .prepare(
        `UPDATE smtp_mailboxes SET last_sent_at = ? WHERE id = ? AND workspace_id = ?`,
      )
      .bind(new Date().toISOString(), mailboxId, this.workspaceId)
      .run();
    return true;
  }

  async releaseMailboxSend(mailboxId: string, day: string): Promise<void> {
    await this.db
      .prepare(
        `UPDATE smtp_mailbox_daily SET count = count - 1
         WHERE mailbox_id = ? AND day = ? AND count > 0`,
      )
      .bind(mailboxId, day)
      .run();
  }

  async workspaceHasMailboxes(): Promise<boolean> {
    const row = await this.db
      .prepare(`SELECT 1 AS x FROM smtp_mailboxes WHERE workspace_id = ? AND ifnull(kind, 'smtp') = 'smtp' LIMIT 1`)
      .bind(this.workspaceId)
      .first<{ x: number }>();
    return Boolean(row);
  }

  /** Mailbox that last sent to this lead (follow-ups stay on it). */
  async lastMailboxForLead(leadId: string): Promise<string | null> {
    const row = await this.db
      .prepare(
        `SELECT mailbox_id FROM outreach
         WHERE lead_id = ? AND workspace_id = ? AND status = 'sent'
           AND mailbox_id IS NOT NULL
         ORDER BY sent_at DESC LIMIT 1`,
      )
      .bind(leadId, this.workspaceId)
      .first<{ mailbox_id: string }>();
    return row?.mailbox_id ?? null;
  }

  async claimOutreachForSend(id: string): Promise<Outreach | null> {
    const now = new Date().toISOString();
    const stuckBefore = new Date(Date.now() - 2 * 60_000).toISOString();
    const result = await this.db
      .prepare(
        `UPDATE outreach
         SET status = 'sending', error = NULL, updated_at = ?
         WHERE id = ? AND workspace_id = ?
           AND (
             status IN ('draft', 'approved', 'failed')
             OR (status = 'sending' AND updated_at < ?)
           )
           AND status != 'uncertain'`,
      )
      .bind(now, id, this.workspaceId, stuckBefore)
      .run();
    const changed = (result as { meta?: { changes?: number } }).meta?.changes ?? 0;
    if (!changed) return null;
    return this.getOutreach(id);
  }

  async getOutreach(id: string): Promise<Outreach | null> {
    const row = await this.db
      .prepare(`SELECT * FROM outreach WHERE id = ? AND workspace_id = ?`)
      .bind(id, this.workspaceId)
      .first<OutreachRow>();
    return row ? rowToOutreach(row) : null;
  }

  async getOutreachByLead(leadId: string): Promise<Outreach | null> {
    const row = await this.db
      .prepare(
        `SELECT * FROM outreach
         WHERE lead_id = ? AND workspace_id = ?
         ORDER BY ${CURRENT_OUTREACH_ORDER_SQL}
         LIMIT 1`,
      )
      .bind(leadId, this.workspaceId)
      .first<OutreachRow>();
    return row ? rowToOutreach(row) : null;
  }

  async listOutreach(): Promise<Outreach[]> {
    const { results } = await this.db
      .prepare(`SELECT * FROM outreach WHERE workspace_id = ?`)
      .bind(this.workspaceId)
      .all<OutreachRow>();
    return results.map(rowToOutreach);
  }

  async listOutreachByLeadIds(
    leadIds: string[],
    opts?: { omitBody?: boolean },
  ): Promise<Outreach[]> {
    const ids = [...new Set(leadIds.filter(Boolean))];
    if (ids.length === 0) return [];
    const out: Outreach[] = [];
    const CHUNK = 50;
    // List path skips body — largest column and unused until drawer open.
    // Subject stays so the Outreach send list can show it.
    const cols = opts?.omitBody
      ? `id, workspace_id, lead_id, run_id, to_email, subject, '' AS body,
         status, delivery_status, sent_at,
         first_opened_at, open_count, first_clicked_at, click_count,
         last_opened_at, real_open_count, last_open_automatic,
         bounce_reason, deferred_at, complained_at, delivered_at,
         CASE WHEN status = 'failed' THEN error ELSE NULL END AS error,
         created_at, updated_at`
      : "*";
    // One D1 round trip for every chunk (was one sequential query per 50 ids).
    const stmts: D1PreparedStatement[] = [];
    for (let i = 0; i < ids.length; i += CHUNK) {
      const chunk = ids.slice(i, i + CHUNK);
      const placeholders = chunk.map(() => "?").join(",");
      stmts.push(
        this.db
          .prepare(
            `SELECT ${cols} FROM outreach
             WHERE workspace_id = ? AND lead_id IN (${placeholders})
             ORDER BY ${CURRENT_OUTREACH_ORDER_SQL}`,
          )
          .bind(this.workspaceId, ...chunk),
      );
    }
    const pages = await this.db.batch<OutreachRow>(stmts);
    for (const page of pages) out.push(...(page.results ?? []).map(rowToOutreach));
    return out;
  }

  async findLatestSentByEmail(
    email: string,
    workspaceId?: string,
  ): Promise<Outreach | null> {
    const needle = normalizeLookupEmail(email);
    if (!needle) return null;
    // Unscoped only for platform webhook secrets; BYO secrets must pass workspaceId.
    const row = workspaceId
      ? await this.db
          .prepare(
            `SELECT * FROM outreach
             WHERE workspace_id = ?
               AND status = 'sent' AND lower(to_email) = ?
             ORDER BY sent_at DESC
             LIMIT 1`,
          )
          .bind(workspaceId, needle)
          .first<OutreachRow>()
      : await this.db
          .prepare(
            `SELECT * FROM outreach
             WHERE status = 'sent' AND lower(to_email) = ?
             ORDER BY sent_at DESC
             LIMIT 1`,
          )
          .bind(needle)
          .first<OutreachRow>();
    if (row) return rowToOutreach(row);

    // Fallback: a reply may come from a secondary address on the lead.
    // LIKE is only a prefilter; exact match is checked in JS so substring
    // hits (info@x.com vs info@x.com.au) and invalid JSON don't slip through.
    type RowWithEmails = OutreachRow & { lead_emails: string | null };
    const candidates = workspaceId
      ? await this.db
          .prepare(
            `SELECT o.*, l.emails AS lead_emails
             FROM outreach o
             JOIN leads l ON l.id = o.lead_id
             WHERE o.workspace_id = ?
               AND o.status = 'sent'
               AND instr(lower(l.emails), ?) > 0
             ORDER BY o.sent_at DESC
             LIMIT 50`,
          )
          .bind(workspaceId, needle)
          .all<RowWithEmails>()
      : await this.db
          .prepare(
            `SELECT o.*, l.emails AS lead_emails
             FROM outreach o
             JOIN leads l ON l.id = o.lead_id
             WHERE o.status = 'sent'
               AND instr(lower(l.emails), ?) > 0
             ORDER BY o.sent_at DESC
             LIMIT 50`,
          )
          .bind(needle)
          .all<RowWithEmails>();
    const match = (candidates.results ?? []).find((r) =>
      leadEmailsInclude(r.lead_emails, needle),
    );
    return match ? rowToOutreach(match) : null;
  }

  async findOutreachByMessageId(
    messageId: string,
    workspaceId?: string,
  ): Promise<Outreach | null> {
    const needle = messageId.trim();
    if (!needle) return null;
    const row = workspaceId
      ? await this.db
          .prepare(
            `SELECT * FROM outreach
             WHERE workspace_id = ? AND (message_id = ? OR rfc_message_id = ? OR message_id = ? OR rfc_message_id = ?)
             ORDER BY sent_at DESC
             LIMIT 1`,
          )
          .bind(
            workspaceId,
            needle,
            needle,
            wrappedMessageId(needle),
            wrappedMessageId(needle),
          )
          .first<OutreachRow>()
      : await this.db
          .prepare(
            `SELECT * FROM outreach
             WHERE message_id = ? OR rfc_message_id = ? OR message_id = ? OR rfc_message_id = ?
             ORDER BY sent_at DESC
             LIMIT 1`,
          )
          .bind(needle, needle, wrappedMessageId(needle), wrappedMessageId(needle))
          .first<OutreachRow>();
    return row ? rowToOutreach(row) : null;
  }

  async claimWebhookEvent(
    eventId: string,
    outreachId: string,
    eventType: string,
    receivedAt: string,
  ): Promise<boolean> {
    const id = eventId.trim();
    if (!id) return true;
    try {
      const result = await this.db
        .prepare(
          `INSERT INTO outreach_webhook_events
             (event_id, outreach_id, event_type, received_at)
           VALUES (?, ?, ?, ?)`,
        )
        .bind(id, outreachId, eventType, receivedAt)
        .run();
      return (result.meta?.changes ?? 1) > 0;
    } catch {
      return false;
    }
  }

  async countRecentSendActivity(
    sinceIso: string,
    excludeId?: string,
  ): Promise<number> {
    const row = excludeId
      ? await this.db
          .prepare(
            `SELECT COUNT(*) AS n FROM outreach
             WHERE workspace_id = ?
               AND id != ?
               AND (
                 (status = 'sent' AND sent_at IS NOT NULL AND sent_at >= ?)
                 OR (status = 'sending' AND updated_at >= ?)
               )`,
          )
          .bind(this.workspaceId, excludeId, sinceIso, sinceIso)
          .first<{ n: number }>()
      : await this.db
          .prepare(
            `SELECT COUNT(*) AS n FROM outreach
             WHERE workspace_id = ?
               AND (
                 (status = 'sent' AND sent_at IS NOT NULL AND sent_at >= ?)
                 OR (status = 'sending' AND updated_at >= ?)
               )`,
          )
          .bind(this.workspaceId, sinceIso, sinceIso)
          .first<{ n: number }>();
    return Number(row?.n ?? 0);
  }

  async countSentSince(
    sinceIso: string,
    opts?: { boardId?: string | null },
  ): Promise<number> {
    const boardId = opts?.boardId?.trim() || null;
    if (!boardId) {
      const row = await this.db
        .prepare(
          `SELECT COUNT(*) AS n FROM outreach
           WHERE workspace_id = ?
             AND status = 'sent'
             AND sent_at IS NOT NULL
             AND sent_at >= ?`,
        )
        .bind(this.workspaceId, sinceIso)
        .first<{ n: number }>();
      return Number(row?.n ?? 0);
    }

    const board = await this.db
      .prepare(
        `SELECT outreach_profile_id FROM boards WHERE id = ? AND workspace_id = ?`,
      )
      .bind(boardId, this.workspaceId)
      .first<{ outreach_profile_id: string | null }>();
    const profileId = board?.outreach_profile_id?.trim() || null;

    if (profileId) {
      const row = await this.db
        .prepare(
          `SELECT COUNT(*) AS n FROM outreach o
           INNER JOIN leads l
             ON l.id = o.lead_id AND l.workspace_id = o.workspace_id
           INNER JOIN boards b
             ON b.id = l.board_id AND b.workspace_id = o.workspace_id
           WHERE o.workspace_id = ?
             AND o.status = 'sent'
             AND o.sent_at IS NOT NULL
             AND o.sent_at >= ?
             AND b.outreach_profile_id = ?`,
        )
        .bind(this.workspaceId, sinceIso, profileId)
        .first<{ n: number }>();
      return Number(row?.n ?? 0);
    }

    const row = await this.db
      .prepare(
        `SELECT COUNT(*) AS n FROM outreach o
         INNER JOIN leads l
           ON l.id = o.lead_id AND l.workspace_id = o.workspace_id
         WHERE o.workspace_id = ?
           AND o.status = 'sent'
           AND o.sent_at IS NOT NULL
           AND o.sent_at >= ?
           AND l.board_id = ?`,
      )
      .bind(this.workspaceId, sinceIso, boardId)
      .first<{ n: number }>();
    return Number(row?.n ?? 0);
  }

  async clearWorkspaceData(): Promise<void> {
    const boards = await this.db
      .prepare(`SELECT id FROM boards WHERE workspace_id = ?`)
      .bind(this.workspaceId)
      .all<{ id: string }>();
    const boardIds = (boards.results ?? []).map((b) => b.id);
    const stmts = [];
    for (const boardId of boardIds) {
      stmts.push(
        this.db
          .prepare(`DELETE FROM board_members WHERE board_id = ?`)
          .bind(boardId),
      );
      stmts.push(
        this.db
          .prepare(`DELETE FROM board_invites WHERE board_id = ?`)
          .bind(boardId),
      );
      stmts.push(
        this.db
          .prepare(`DELETE FROM board_locks WHERE board_id = ?`)
          .bind(boardId),
      );
    }
    stmts.push(
      this.db
        .prepare(`DELETE FROM outreach WHERE workspace_id = ?`)
        .bind(this.workspaceId),
    );
    stmts.push(
      this.db
        .prepare(`DELETE FROM lead_documents WHERE workspace_id = ?`)
        .bind(this.workspaceId),
    );
    stmts.push(
      this.db
        .prepare(`DELETE FROM lead_note_seen WHERE workspace_id = ?`)
        .bind(this.workspaceId),
    );
    stmts.push(
      this.db
        .prepare(`DELETE FROM leads WHERE workspace_id = ?`)
        .bind(this.workspaceId),
    );
    stmts.push(
      this.db
        .prepare(`DELETE FROM contacts WHERE workspace_id = ?`)
        .bind(this.workspaceId),
    );
    stmts.push(
      this.db
        .prepare(`DELETE FROM tasks WHERE workspace_id = ?`)
        .bind(this.workspaceId),
    );
    stmts.push(
      this.db
        .prepare(`DELETE FROM runs WHERE workspace_id = ?`)
        .bind(this.workspaceId),
    );
    stmts.push(
      this.db
        .prepare(`DELETE FROM boards WHERE workspace_id = ?`)
        .bind(this.workspaceId),
    );
    stmts.push(
      this.db
        .prepare(
          `DELETE FROM smtp_mailbox_daily WHERE mailbox_id IN
           (SELECT id FROM smtp_mailboxes WHERE workspace_id = ?)`,
        )
        .bind(this.workspaceId),
    );
    stmts.push(
      this.db
        .prepare(`DELETE FROM smtp_mailboxes WHERE workspace_id = ?`)
        .bind(this.workspaceId),
    );
    stmts.push(
      this.db
        .prepare(`DELETE FROM workspace_api_keys WHERE workspace_id = ?`)
        .bind(this.workspaceId),
    );
    stmts.push(
      this.db
        .prepare(`DELETE FROM idempotency_keys WHERE workspace_id = ?`)
        .bind(this.workspaceId),
    );
    if (stmts.length > 0) {
      await this.db.batch(stmts);
    }
  }

  async deleteWorkspace(id: string): Promise<boolean> {
    const r = await this.db
      .prepare(`DELETE FROM workspaces WHERE id = ?`)
      .bind(id)
      .run();
    return (r.meta?.changes ?? 0) > 0;
  }

  async deleteAuthUser(userId: string): Promise<boolean> {
    const user = await this.db
      .prepare(`SELECT email FROM users WHERE id = ?`)
      .bind(userId)
      .first<{ email: string | null }>();
    const email = user?.email?.trim().toLowerCase() ?? null;

    const stmts = [
      this.db.prepare(`DELETE FROM accounts WHERE "userId" = ?`).bind(userId),
      this.db.prepare(`DELETE FROM sessions WHERE "userId" = ?`).bind(userId),
      this.db.prepare(`DELETE FROM board_members WHERE user_id = ?`).bind(userId),
      this.db.prepare(`DELETE FROM board_locks WHERE user_id = ?`).bind(userId),
    ];
    if (email) {
      stmts.push(
        this.db
          .prepare(`DELETE FROM verification_tokens WHERE lower(identifier) = ?`)
          .bind(email),
      );
      stmts.push(
        this.db
          .prepare(`DELETE FROM board_invites WHERE lower(email) = ?`)
          .bind(email),
      );
    }
    stmts.push(this.db.prepare(`DELETE FROM users WHERE id = ?`).bind(userId));
    await this.db.batch(stmts);
    return true;
  }

  async findLeadsForImportDedupe(
    boardId: string,
    keys: { companyKeys: string[]; domains: string[]; emails: string[] },
  ): Promise<Lead[]> {
    const { companyKey, domainKey, primaryEmailKey } = await import(
      "@/lib/import-dedupe"
    );
    // Load match columns for this board only (not the whole workspace).
    const { results } = await this.db
      .prepare(
        `SELECT id, company, website, emails FROM leads
         WHERE workspace_id = ? AND board_id = ?`,
      )
      .bind(this.workspaceId, boardId)
      .all<{ id: string; company: string; website: string | null; emails: string | null }>();
    const wantCompany = new Set(keys.companyKeys);
    const wantDomain = new Set(keys.domains);
    const wantEmail = new Set(keys.emails);
    const ids: string[] = [];
    for (const r of results ?? []) {
      const ck = companyKey(r.company);
      if (ck && wantCompany.has(ck)) {
        ids.push(r.id);
        continue;
      }
      const dk = domainKey(r.website);
      if (dk && wantDomain.has(dk)) {
        ids.push(r.id);
        continue;
      }
      let emails: string[] = [];
      try {
        const parsed = JSON.parse(r.emails ?? "[]") as unknown;
        if (Array.isArray(parsed)) emails = parsed.map(String);
      } catch {
        emails = [];
      }
      const ek = primaryEmailKey(emails);
      if (ek && wantEmail.has(ek)) ids.push(r.id);
    }
    if (ids.length === 0) return [];
    const out: Lead[] = [];
    const CHUNK = 50;
    for (let i = 0; i < ids.length; i += CHUNK) {
      const chunk = ids.slice(i, i + CHUNK);
      const marks = chunk.map(() => "?").join(",");
      const page = await this.db
        .prepare(
          `SELECT * FROM leads WHERE workspace_id = ? AND id IN (${marks})`,
        )
        .bind(this.workspaceId, ...chunk)
        .all<LeadRow>();
      out.push(...(page.results ?? []).map(rowToLead));
    }
    return out;
  }

  async listLeadDedupeIndex(): Promise<
    Array<{ website: string | null; emails: string[] }>
  > {
    const { results } = await this.db
      .prepare(`SELECT website, emails FROM leads WHERE workspace_id = ?`)
      .bind(this.workspaceId)
      .all<{ website: string | null; emails: string | null }>();
    return (results ?? []).map((r) => {
      let emails: string[] = [];
      try {
        const parsed = JSON.parse(r.emails ?? "[]") as unknown;
        if (Array.isArray(parsed)) emails = parsed.map(String);
      } catch {
        emails = [];
      }
      return { website: r.website, emails };
    });
  }

  async summarizeFunnel(boardId?: string | null): Promise<{
    imported: number;
    withEmail: number;
    drafted: number;
    sent: number;
    replied: number;
    closed: number;
  }> {
    const where =
      boardId != null
        ? `WHERE l.workspace_id = ? AND l.board_id = ?`
        : `WHERE l.workspace_id = ?`;
    const binds = boardId != null ? [this.workspaceId, boardId] : [this.workspaceId];
    const row = await this.db
      .prepare(
        `SELECT
           COUNT(*) AS imported,
           SUM(CASE WHEN l.emails IS NOT NULL AND trim(l.emails) NOT IN ('', '[]', '[""]') THEN 1 ELSE 0 END) AS withEmail,
           SUM(CASE WHEN l.crm_stage = 'closed' THEN 1 ELSE 0 END) AS closed,
           SUM(CASE WHEN EXISTS (
             SELECT 1 FROM outreach o WHERE o.lead_id = l.id AND o.status IN ('draft','approved')
           ) THEN 1 ELSE 0 END) AS drafted,
           SUM(CASE WHEN EXISTS (
             SELECT 1 FROM outreach o WHERE o.lead_id = l.id AND o.status = 'sent'
           ) THEN 1 ELSE 0 END) AS sent,
           SUM(CASE WHEN EXISTS (
             SELECT 1 FROM outreach o WHERE o.lead_id = l.id AND o.delivery_status = 'replied'
           ) OR l.crm_stage = 'in_conversation' THEN 1 ELSE 0 END) AS replied
         FROM leads l ${where}`,
      )
      .bind(...binds)
      .first<{
        imported: number;
        withEmail: number;
        drafted: number;
        sent: number;
        replied: number;
        closed: number;
      }>();
    return {
      imported: Number(row?.imported ?? 0),
      withEmail: Number(row?.withEmail ?? 0),
      drafted: Number(row?.drafted ?? 0),
      sent: Number(row?.sent ?? 0),
      replied: Number(row?.replied ?? 0),
      closed: Number(row?.closed ?? 0),
    };
  }

  async listWorkspaceMailboxes(): Promise<SmtpMailbox[]> {
    const { results } = await this.db
      .prepare(
        `SELECT * FROM smtp_mailboxes WHERE workspace_id = ? ORDER BY created_at ASC`,
      )
      .bind(this.workspaceId)
      .all<MailboxRow>();
    return (results ?? []).map(rowToMailbox);
  }

  async updateMailboxCircuit(
    id: string,
    patch: {
      consecutiveErrors: number;
      pausedUntil: string | null;
      lastError: string | null;
    },
  ): Promise<void> {
    await this.db
      .prepare(
        `UPDATE smtp_mailboxes
         SET consecutive_errors = ?, paused_until = ?, last_error = ?, updated_at = ?
         WHERE id = ? AND workspace_id = ?`,
      )
      .bind(
        patch.consecutiveErrors,
        patch.pausedUntil,
        patch.lastError,
        new Date().toISOString(),
        id,
        this.workspaceId,
      )
      .run();
  }

  async listOpenSequenceDrafts(leadId: string): Promise<Outreach[]> {
    const { results } = await this.db
      .prepare(
        `SELECT * FROM outreach
         WHERE lead_id = ? AND workspace_id = ?
           AND ifnull(sequence_step, 0) > 0
           AND status IN ('draft', 'approved', 'failed')`,
      )
      .bind(leadId, this.workspaceId)
      .all<OutreachRow>();
    return (results ?? []).map(rowToOutreach);
  }

  async listDueScheduledOutreach(
    nowIso: string,
    limit = 20,
  ): Promise<Outreach[]> {
    const { results } = await this.db
      .prepare(
        `SELECT * FROM outreach
         WHERE workspace_id = ?
           AND scheduled_for IS NOT NULL
           AND scheduled_for <= ?
           AND status IN ('draft', 'approved', 'failed')
         ORDER BY scheduled_for ASC
         LIMIT ?`,
      )
      .bind(this.workspaceId, nowIso, limit)
      .all<OutreachRow>();
    return (results ?? []).map(rowToOutreach);
  }

  async deleteOutreach(id: string): Promise<boolean> {
    const r = await this.db
      .prepare(`DELETE FROM outreach WHERE id = ? AND workspace_id = ?`)
      .bind(id, this.workspaceId)
      .run();
    return (r.meta?.changes ?? 0) > 0;
  }

  async listApiKeys(): Promise<import("@/lib/api-keys").WorkspaceApiKey[]> {
    const { results } = await this.db
      .prepare(
        `SELECT * FROM workspace_api_keys WHERE workspace_id = ? ORDER BY created_at DESC`,
      )
      .bind(this.workspaceId)
      .all<ApiKeyRow>();
    return (results ?? []).map(rowToApiKey);
  }

  async saveApiKey(key: import("@/lib/api-keys").WorkspaceApiKey): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO workspace_api_keys
         (id, workspace_id, name, prefix, key_hash, scopes_json, created_at, last_used_at, revoked_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           scopes_json = excluded.scopes_json,
           last_used_at = excluded.last_used_at,
           revoked_at = excluded.revoked_at`,
      )
      .bind(
        key.id,
        this.workspaceId,
        key.name,
        key.prefix,
        key.keyHash,
        JSON.stringify(key.scopes),
        key.createdAt,
        key.lastUsedAt,
        key.revokedAt,
      )
      .run();
  }

  async revokeApiKey(id: string): Promise<boolean> {
    const r = await this.db
      .prepare(
        `UPDATE workspace_api_keys SET revoked_at = ? WHERE id = ? AND workspace_id = ? AND revoked_at IS NULL`,
      )
      .bind(new Date().toISOString(), id, this.workspaceId)
      .run();
    return (r.meta?.changes ?? 0) > 0;
  }

  async findApiKeyByHash(
    keyHash: string,
  ): Promise<import("@/lib/api-keys").WorkspaceApiKey | null> {
    const row = await this.db
      .prepare(
        `SELECT * FROM workspace_api_keys WHERE key_hash = ? AND revoked_at IS NULL LIMIT 1`,
      )
      .bind(keyHash)
      .first<ApiKeyRow>();
    return row ? rowToApiKey(row) : null;
  }

  async touchApiKey(id: string, lastUsedAt: string): Promise<void> {
    await this.db
      .prepare(`UPDATE workspace_api_keys SET last_used_at = ? WHERE id = ?`)
      .bind(lastUsedAt, id)
      .run();
  }
}

type ApiKeyRow = {
  id: string;
  workspace_id: string;
  name: string;
  prefix: string;
  key_hash: string;
  scopes_json: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
};

function rowToApiKey(r: ApiKeyRow): import("@/lib/api-keys").WorkspaceApiKey {
  let scopes: import("@/lib/api-keys").ApiKeyScope[] = [];
  try {
    const parsed = JSON.parse(r.scopes_json) as unknown;
    if (Array.isArray(parsed)) {
      scopes = parsed.filter((s): s is import("@/lib/api-keys").ApiKeyScope =>
        typeof s === "string",
      ) as import("@/lib/api-keys").ApiKeyScope[];
    }
  } catch {
    scopes = [];
  }
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    name: r.name,
    prefix: r.prefix,
    keyHash: r.key_hash,
    scopes,
    createdAt: r.created_at,
    lastUsedAt: r.last_used_at,
    revokedAt: r.revoked_at,
  };
}
