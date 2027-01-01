// Core domain models for HERMES mail.
// These types are storage-agnostic on purpose: the JSON file DB today and a
// future Supabase/Postgres backend both implement the same repository shapes
// (see src/lib/db/index.ts), so swapping persistence should not touch the UI.

export type RunMode = "demo" | "live";

/**
 * How a search run fills its batch:
 * - `standard` — up to N companies (email optional; phone/address still kept).
 * - `complete` — keep every company found, but do not stop until N leads have
 *   an email (final count can exceed N).
 */
export type SearchStrategy = "standard" | "complete";

export type RunStatus = "pending" | "running" | "complete" | "failed";

export type LeadStatus =
  | "new" // freshly discovered — CRM New = needs human review
  | "queued" // outreach drafted; Ready to Contact until send
  | "approved" // send-claim / post-send-attempt; not a separate UI step
  | "sent" // email dispatched
  | "rejected" // verify cleanup / undeliverable (no UI "reject draft" action)
  | "failed"; // transport error after a send attempt

/**
 * CRM relationship stage — separate from the email-workflow status above.
 * The Pipeline Kanban is driven by this field so users can track the real
 * sales relationship regardless of which outreach method was used.
 */
export type CrmStage =
  | "new"            // just found, no contact yet
  | "contacted"      // first outreach sent
  | "in_conversation" // they replied / active dialogue
  | "closed"         // won — became a client
  | "not_interested"; // lost — prospect declined

/**
 * Where an in-conversation lead sits. `unresponsive` is a parked bucket people
 * drag into by hand. The red clock is still the 14-day quiet flag.
 */
export type ConversationStep =
  | "evaluating_pre_demo"
  | "waiting_on_demo"
  | "evaluating_post_demo"
  | "onboarding"
  | "unresponsive";

/** Automatic place inside Contacted on a Maileroo board with tracking on. */
export type ContactedStep = "sent" | "opened" | "clicked";

const CONVERSATION_STEPS: readonly ConversationStep[] = [
  "evaluating_pre_demo",
  "waiting_on_demo",
  "evaluating_post_demo",
  "onboarding",
  "unresponsive",
] as const;

/** Older stored ids, read as the closest current step. */
const LEGACY_CONVERSATION_STEPS: Readonly<Record<string, ConversationStep>> = {
  evaluating: "evaluating_pre_demo",
  pending_delivery: "onboarding",
  // Step removed; its leads moved to the preceding step (migration 0044).
  reviewing_contract: "evaluating_post_demo",
};

export function normalizeConversationStep(raw: unknown): ConversationStep | null {
  if (typeof raw !== "string") return null;
  if ((CONVERSATION_STEPS as readonly string[]).includes(raw)) {
    return raw as ConversationStep;
  }
  return LEGACY_CONVERSATION_STEPS[raw] ?? null;
}

const CRM_STAGES: readonly CrmStage[] = [
  "new",
  "contacted",
  "in_conversation",
  "closed",
  "not_interested",
] as const;

/** Coerce persisted/legacy stage strings (e.g. old `discarded`) into a valid CrmStage. */
export function normalizeCrmStage(raw: unknown): CrmStage {
  if (raw === "discarded") return "not_interested";
  if (typeof raw === "string" && (CRM_STAGES as readonly string[]).includes(raw)) {
    return raw as CrmStage;
  }
  return "new";
}

/** How a prospect was first reached. Set when crmStage → "contacted". */
export type ContactMethod =
  | "email"
  | "phone"
  | "contact_form"
  | "instagram"
  | "whatsapp"
  | "organic";

/**
 * Calendar / journal kind. A **note** is a log line; a **follow_up** is a
 * dated reminder (Calendar + pipeline chip). A **task** is what they expect
 * from us (Waiting on us). Legacy rows omit this — `resolveFollowUpKind`
 * infers from the note text (never treat a comment as a reminder unless it
 * was created via Follow up).
 */
export type FollowUpKind = "follow_up" | "note" | "email" | "phone" | "task";

/** A dated journal line: note, scheduled follow-up, email send, or phone call. */
export interface FollowUp {
  id: string;
  date: string;      // ISO date string, e.g. "2026-08-01"
  note: string;
  done: boolean;
  kind?: FollowUpKind;
  /** Who wrote this line — shown as initials on comments. */
  authorName?: string | null;
  /** Auth user id, or `apikey_…` for an MCP key. Own notes are never unseen. */
  authorUserId?: string | null;
  /** ISO timestamp when the line was written. Used for unseen-note badges. */
  createdAt?: string | null;
}

export type OutreachStatus =
  | "draft" // has copy — Ready to Contact (ADR 0029)
  | "approved" // claimed or retried send; same Ready lane as draft
  /** Atomic send claim — in flight; heals back to approved if stuck. */
  | "sending"
  | "rejected" // verify undeliverable cleanup (not a human "reject draft")
  | "sent"
  | "failed" // transport error — retry via Send
  | "uncertain"; // maybe delivered (SMTP timeout after DATA) — never auto-retry

/**
 * Post-send delivery outcome. Maileroo webhooks write `delivered`; bounce /
 * reply still win over a later delivered event.
 */
export type DeliveryStatus =
  | "unknown"
  | "sent"
  | "deferred"
  | "delivered"
  | "bounced"
  | "replied";

/** Saved search template (niche + location + offer). Client-local in demo. */
export interface SavedIcp {
  id: string;
  name: string;
  niche: string;
  location: string;
  offerNotes: string;
  createdAt: string;
}

/** Billing plan identifiers. Definitions/quotas/prices live in src/lib/plans.ts. */
/**
 * Public Stripe plans + hidden `insider` (admin-assigned, shared free-credit
 * pool — not sold on /pricing).
 */
export type PlanId = "free" | "starter" | "pro" | "agency" | "insider";

/** Easy-path transactional sender (Settings). */
export type EasyEmailProvider = "resend" | "maileroo" | "smtp";

/** Normalize persisted / client Easy provider strings. */
export function normalizeEasyEmailProvider(raw: unknown): EasyEmailProvider {
  if (raw === "maileroo" || raw === "smtp") return raw;
  return "resend";
}

/** Spreadsheet / CSV row after client-side column mapping (import API). */
export interface ImportLeadRow {
  company: string;
  website?: string | null;
  emails?: string[];
  phones?: string[];
  contactName?: string | null;
  location?: string | null;
  /** Venue / business category (Pharmacy, SPA, …). */
  companyType?: string | null;
  /** Pipeline stage from spreadsheet (Email Sent, Called, CLIENT, …). */
  crmStage?: CrmStage;
  /** Contact channels implied by stage (e.g. Email Sent → email). */
  contactMethods?: ContactMethod[];
}

/**
 * A tenant. Every Run/Lead/Outreach belongs to exactly one workspace, which is
 * how multi-tenancy + plan/quota enforcement is scoped (constitution Art. II.2).
 * Local dev / demo mode uses a single implicit workspace with id "local".
 */
/** Self-report warmup bands (Settings From / SMTP age picker). */
export type MailboxAgeBand = "new" | "weeks" | "months" | "established";
export type MailboxVolumeBand = "none" | "light" | "regular";

/**
 * Legacy Pro mailbox JSON (migration 0008). Kept for D1/JSON round-trip only —
 * Gmail OAuth send was removed (ADR 0026). Never used for send.
 */
export interface ConnectedMailbox {
  provider: "google" | "microsoft";
  email: string;
  refreshTokenEnc: string;
  accessTokenEnc: string | null;
  accessTokenExpiresAt: string | null;
  ageBand: MailboxAgeBand | null;
  volumeBand: MailboxVolumeBand | null;
  connectedAt: string;
}

export interface Workspace {
  id: string;
  name: string;
  ownerUserId: string | null; // Auth.js user id; null for the local workspace
  planId: PlanId;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  stripePriceId: string | null;
  // Usage counters (reset lazily on the first read after `resetsAt`).
  leadsUsedThisMonth: number;
  sendsUsedThisMonth: number;
  resetsAt: string | null; // ISO timestamp of the first of the next month
  /** Daily verify counter (plan verifiesPerDay); reset after `verifiesResetsAt`. */
  verifiesUsedToday: number;
  /** ISO timestamp of next UTC midnight when daily verifies reset. */
  verifiesResetsAt: string | null;
  createdAt: string;
  updatedAt: string;
  // Per-workspace email sending identity (all nullable → fall back to env vars).
  // Users edit these in Settings so they never touch .env.
  fromName: string | null;
  fromEmail: string | null;
  replyTo: string | null;
  physicalAddress: string | null;
  // Optional per-workspace Resend API key (user's own account → custom domain).
  // Stored as plain text for now; encrypt at rest before GA.
  resendApiKey: string | null;
  /** Auto-registered Resend webhook id (delivery events → Hermes). */
  resendWebhookId: string | null;
  /** Svix signing secret for that webhook (never sent to the client). */
  resendWebhookSecret: string | null;
  /** Optional BYO Maileroo sending key (Easy peer to Resend — ADR 0011). */
  mailerooApiKey: string | null;
  /**
   * Optional BYO SMTP (Hostinger / Zoho / etc.) for Easy send.
   * Password never sent to the client — only `hasSmtpPass` in Settings.
   */
  smtpHost: string | null;
  smtpPort: number | null;
  smtpUser: string | null;
  smtpPass: string | null;
  /** Which Easy transactional provider the workspace prefers. */
  easyEmailProvider: EasyEmailProvider;
  /** Always Easy send (Resend / Maileroo / SMTP). Legacy `"pro"` coerced to `"easy"`. */
  preferredSendPath: "easy" | null;
  /**
   * When true (default) and the server has MYEMAILVERIFIER_API_KEY, verify
   * recipient emails at send. Off skips the check (saves credits). ADR 0024.
   */
  emailVerifyEnabled: boolean;
  /**
   * When false, Find leads (Search) is hidden/blocked for this workspace.
   * Admin-controlled — used to pause Insider (or any) search without a plan change.
   */
  findLeadsEnabled: boolean;
  /** Legacy Pro mailbox JSON (unused for send — ADR 0026). */
  connectedMailbox: ConnectedMailbox | null;
  /**
   * JSON ProfileStore (`profiles` + `activeId`) for drafting voice/pitch.
   * Null = client localStorage only (demo / not yet migrated).
   */
  outreachProfilesJson: string | null;
  /**
   * JSON map of profileId → Easy Sending identity (From + provider keys).
   * Secrets stay server-only. Legacy workspace From/key columns remain as fallback.
   */
  profileSendSettingsJson: string | null;
}
/**
 * Named collection of leads within a workspace (ADR 0014, amended by 0023).
 * Boards are created at search/import time — no auto "Default" board.
 * Legacy `isDefault` is unused; leftover Default boards are deleted when empty.
 */
export interface Board {
  id: string;
  workspaceId: string;
  name: string;
  /** Unused. New boards are never default; leftover flags are cleared (ADR 0023). */
  isDefault: boolean;
  /**
   * Outreach profile (pitch + Easy From/keys) for this board (ADR 0022).
   * Null → fall back to workspace active profile at send/draft time.
   */
  outreachProfileId: string | null;
  /**
   * Verify recipient with MyEmailVerifier before send (ADR 0025).
   * Per-board — Settings toggle edits the active sidebar board.
   */
  emailVerifyEnabled: boolean;
  /**
   * Maileroo open/click tracking (pixel + wrapped links). Default on.
   * Tracking pixels can hurt cold-email deliverability.
   */
  openTrackingEnabled: boolean;
  /**
   * Website shown in the board signature (e.g. https://www.itsrelify.com).
   * Used with signatureUtmEnabled to wrap the host in a per-lead UTM link.
   */
  signatureWebsiteUrl: string | null;
  /** When true, HTML sends wrap the signature host with per-lead UTMs. */
  signatureUtmEnabled: boolean;
  /** One follow-up per lead after the first send. Default off. */
  followupEnabled: boolean;
  /** Days after the first send before the follow-up is due (5–7). */
  followupDelayDays: number;
  /** 2–3 line body. {{company}} and {{contact}} are filled at draft time. */
  followupTemplate: string;
  /**
   * Hard daily send cap when the board has no mailbox pool.
   * Follow-ups and first-touch share this number.
   */
  dailySendCap: number;
  /** Set when a validated inbound reply webhook matched this board. */
  replyInboundSeenAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Access role for a board (owner workspace or invited member). */
export type BoardMemberRole = "owner" | "editor";

/** What a short-lived bulk lock protects. */
export type BulkLockKind = "import" | "search" | "delete";

/**
 * Short bulk lock — held only while an import / Find leads / bulk delete
 * runs. Single-lead edits are never blocked.
 */
export interface BoardLock {
  boardId: string;
  userId: string;
  userName: string | null;
  kind?: BulkLockKind | null;
  lockedAt: string;
  expiresAt: string;
}

/** Tombstone for "Deleted by X just now" notices (pruned after ~1 day). */
export type DeletionEntityType = "board" | "lead" | "board_leads";
export interface Deletion {
  entityType: DeletionEntityType;
  entityId: string;
  entityName: string | null;
  boardId: string | null;
  deletedById: string | null;
  deletedByName: string | null;
  deletedAt: string;
}

/** Pending until accepted or revoked — no TTL (ADR 0028). */
export interface BoardInvite {
  id: string;
  boardId: string;
  boardName: string;
  email: string;
  role: BoardMemberRole;
  invitedByUserId: string;
  status: "pending" | "accepted" | "revoked";
  createdAt: string;
}

export interface BoardMember {
  boardId: string;
  userId: string;
  email: string | null;
  role: BoardMemberRole;
  createdAt: string;
}

/** Owner + invited collaborators on a board — for assignee pickers. */
export interface BoardPerson {
  userId: string;
  email: string | null;
  name: string;
}

/** Client-safe board row with aggregate counts for sidebar / Boards view. */
export interface BoardSummary extends Board {
  leadCount: number;
  contactedCount: number;
  sentCount: number;
  closedCount: number;
  /** How the current user accesses this board. */
  access: BoardMemberRole;
  /** True when board.workspaceId !== caller's workspace. */
  shared: boolean;
  /** Active soft lock held by someone else (if any). */
  lock: BoardLock | null;
  /** True when this board sends through Maileroo (opens/clicks available). */
  openTrackingAvailable: boolean;
  /** False when follow-ups cannot turn on (no working reply detection). */
  replyDetectionReady: boolean;
  replyDetectionReason: string;
}

/** Per-board conversion funnel for the Dashboard. */
export interface ConversionFunnel {
  imported: number;
  withEmail: number;
  drafted: number;
  sent: number;
  replied: number;
  closed: number;
}

/** Compact mailbox health row for the Dashboard. */
export interface MailboxHealthRow {
  id: string;
  profileId: string;
  fromEmail: string;
  kind: "smtp" | "resend";
  sentToday: number;
  effectiveCap: number;
  consecutiveErrors: number;
  pausedUntil: string | null;
  lastError: string | null;
  lastSentAt: string | null;
  enabled: boolean;
}

/** Aggregate workspace stats for the Dashboard view. */
export interface DashboardStats {
  totalLeads: number;
  byCrmStage: Record<CrmStage, number>;
  byStatus: Record<string, number>;
  sentCount: number;
  draftedCount: number;
  boards: BoardSummary[];
  recentRuns: Run[];
  avgFitScore: number;
  /** When set, stats are scoped to this board; null = all boards. */
  activeBoardId: string | null;
  funnel: ConversionFunnel;
  mailboxHealth: MailboxHealthRow[];
  /** False for Resend / SMTP boards — UI shows "not tracked", not 0%. */
  trackingAvailable: boolean;
  opened: number | null;
  openRate: number | null;
  clicked: number | null;
  clickRate: number | null;
  delivered: number | null;
  /** `delivered` when any delivery webhook exists; otherwise `sent`. */
  openRateBasis: "delivered" | "sent" | null;
  bounced: number;
  deferred: number;
  complained: number;
  /** delivered ÷ sent. Null when nothing has been sent. */
  deliveryRate: number | null;
}

/** Platform-wide admin overview (admin email only). */
export interface AdminPlatformStats {
  workspaceCount: number;
  userCount: number;
  totalLeads: number;
  totalSendsLifetime: number;
  totalRuns: number;
  leadsUsedThisMonth: number;
  sendsUsedThisMonth: number;
  verifiesUsedToday: number;
  byPlan: Record<PlanId, number>;
  paidWorkspaceCount: number;
  withStripeCustomer: number;
  withMailbox: number;
  withEasySendKey: number;
  recentSignups: AdminUserRow[];
}

/** One tenant row for the admin Users table. */
export interface AdminUserRow {
  workspaceId: string;
  workspaceName: string;
  ownerUserId: string | null;
  ownerEmail: string | null;
  ownerName: string | null;
  planId: PlanId;
  leadsUsedThisMonth: number;
  leadsLimit: number;
  sendsUsedThisMonth: number;
  sendsLimit: number;
  verifiesUsedToday: number;
  verifiesLimit: number;
  leadCount: number;
  sentCount: number;
  runCount: number;
  stripeCustomerId: string | null;
  hasMailbox: boolean;
  hasEasySendKey: boolean;
  emailVerifyEnabled: boolean;
  /** False = Find leads / Search disabled for this account. */
  findLeadsEnabled: boolean;
  /**
   * Insider only: live shared Firecrawl remaining credits (null = API unreachable).
   * Non-insider rows are null.
   */
  firecrawlCreditsRemaining?: number | null;
  createdAt: string;
  updatedAt: string;
}

/** A search + enrichment job kicked off from the search hero. */
export interface Run {
  id: string;
  workspaceId: string; // owning tenant (see Workspace)
  /** Board that receives leads from this run. */
  boardId: string;
  niche: string; // ICP, e.g. "dentist clinics"
  location: string | null; // optional, e.g. "Austin, TX"
  offerNotes: string | null; // optional pitch / offer context used in drafts
  // Sender display name used to sign outreach drafts. Supplied by the client
  // from the browser-only sender profile so the server never reads localStorage
  // (constitution Art. III.5). Falls back to OUTREACH_FROM_NAME when null.
  senderName: string | null;
  status: RunStatus;
  mode: RunMode; // "demo" when keys missing, "live" when a provider ran
  provider: string; // "firecrawl" | "demo"
  leadCount: number;
  error: string | null;
  createdAt: string;
  completedAt: string | null;
}

/** A single discovered + enriched company/prospect. */
export interface Lead {
  id: string;
  workspaceId: string;
  runId: string;
  /** Owning board (defaults to the workspace default board). */
  boardId: string;
  company: string;
  website: string | null;
  emails: string[]; // contact hints discovered during enrichment
  phones: string[];
  contactName: string | null;
  location: string | null; // full scraped address when available (street + city)
  aboutBlurb: string | null; // short summary used for personalization
  /** Business category (Pharmacy, Aesthetic Clinic, …) — Excel or suggested. */
  companyType: string | null;
  /** ISO 3166-1 alpha-2 when known (ES, FR, …); otherwise a country name. */
  country: string | null;
  /** How the lead entered: web | becon | outreach | direct_email. */
  leadSource: "web" | "becon" | "outreach" | "direct_email" | null;
  /** Pipeline owner: Alex or Ona. */
  ownerName: "Alex" | "Ona" | null;
  /**
   * Conversation link. Hermes fills its own lead conversation URL after a
   * send. A custom http(s) URL set in the drawer or MCP stays until the next
   * real email event.
   */
  emailThreadUrl: string | null;
  /** Last email on the thread, YYYY-MM-DD. */
  lastEmailAt: string | null;
  /** Short last-email summary for the drawer / MCP. */
  lastEmailSummary: string | null;
  tags: string[];
  fitScore: number; // 0-100 heuristic fit score
  fitReasons: string[]; // human-readable "why this scored" notes
  sourceUrl: string; // where we found them (audit trail; not shown in fit UI)
  status: LeadStatus;
  // CRM fields — user-managed relationship tracking
  crmStage: CrmStage;
  /**
   * How the prospect was reached (phone / email / form). Multi-select —
   * empty when unknown. Persisted in `contact_method` TEXT (single value or JSON).
   */
  contactMethods: ContactMethod[];
  /**
   * Who first moved this lead out of New (send or manual CRM). Denormalized
   * name so shared boards still show attribution if the user leaves.
   */
  contactedByUserId: string | null;
  contactedByName: string | null;
  notes: string | null; // legacy freeform; prefer dated followUps journal
  followUps: FollowUp[]; // dated notes / follow-ups / send & call log (Calendar)
  /** User-defined table column values (column id → string). */
  customFields: Record<string, string>;
  /**
   * True while an undone `task` exists in `followUps` (we owe them something).
   * Derived on read / follow-up writes — not a separate switch.
   */
  waitingOnUs: boolean;
  /**
   * Legacy in-conversation flag. The pipeline uses `conversationStep` now;
   * this stays so older rows still load.
   */
  demoDone: boolean;
  /** Manual place inside In Conversation. Null until someone sets one. */
  conversationStep: ConversationStep | null;
  /**
   * Local date (YYYY-MM-DD) the step was last set. Counts as a touch so
   * moving the card does not look unresponsive the same day.
   */
  conversationStepAt: string | null;
  /**
   * Contacted substage on a tracking board: sent, opened, or clicked.
   * Null until send, backfill, or a manual drag sets it. Other boards ignore it.
   */
  contactedStep: ContactedStep | null;
  createdAt: string;
  /**
   * Viewer-only. True when this user has a journal note newer than their
   * last-seen time. Not stored on the lead row.
   */
  unseenNote?: boolean;
  /** Viewer-only last-seen timestamp for this lead's notes. */
  notesLastSeenAt?: string | null;
  /** Earliest outreach send time, even when the current row is a later draft. */
  firstOutreachSentAt?: string | null;
  /** Newest inbound reply date (YYYY-MM-DD), when one is recorded. */
  lastReplyAt?: string | null;
  /** Optimistic-concurrency counter; bumps on every write (0 on old rows). */
  version?: number;
  /** Display name of whoever last edited the lead (conflict messages). */
  updatedByName?: string | null;
  /** LUMIA lead-tree progress (step ids), stored apart from customFields. */
  leadTree?: string[];
}

/**
 * File attached to a closed lead (proposal, contract, tramit…).
 * Bytes live in the store (JSON files / D1 BLOB) — this is metadata only.
 */
export interface LeadDocument {
  id: string;
  workspaceId: string;
  leadId: string;
  name: string;
  mimeType: string;
  size: number;
  createdAt: string;
}

/**
 * Board-scoped collaborator (not a lead). Notes / follow-ups share the
 * lead journal shape so they can appear on Calendar (ADR 0036).
 */
export interface Contact {
  id: string;
  workspaceId: string;
  boardId: string;
  name: string;
  organization: string | null;
  email: string | null;
  phone: string | null;
  location: string | null;
  followUps: FollowUp[];
  createdAt: string;
}

/** Workspace to-do status — mirrors journal `done` when linked via `journalFollowUpId`. */
export type TaskStatus = "todo" | "in_progress" | "ongoing" | "completed";

/** Person assigned to a task (workspace owner or invited collaborator). */
export interface TaskAssignee {
  userId: string | null;
  name: string;
}

/** First-class task row — unified with journal `kind: "task"` (ADR 0039). */
export interface Task {
  id: string;
  workspaceId: string;
  boardId: string | null;
  title: string;
  /** First assignee — kept for journal mirror + legacy reads. */
  ownerUserId: string | null;
  ownerName: string | null;
  assignees: TaskAssignee[];
  deadline: string | null;
  status: TaskStatus;
  leadId: string | null;
  contactId: string | null;
  /** FollowUp.id when mirrored from lead/contact journal. */
  journalFollowUpId: string | null;
  /** Highlighted (red on the calendar), e.g. post-sale follow-ups. */
  highlight?: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Custom lead-table column (defs live in the browser; values on Lead.customFields). */
export type LeadColumnType = "text" | "number" | "select";

export interface LeadColumnDef {
  id: string;
  name: string;
  type: LeadColumnType;
  /** Options when type === "select". */
  options?: string[];
}

/** A personalized outreach email attached to a lead. */
export interface Outreach {
  id: string;
  workspaceId: string;
  leadId: string;
  runId: string;
  toEmail: string | null;
  subject: string;
  body: string;
  status: OutreachStatus;
  /** Post-send outcome (stub until provider webhooks). */
  deliveryStatus: DeliveryStatus;
  sentAt: string | null;
  /** First Maileroo open (ISO). Null when never opened or not tracked. */
  firstOpenedAt?: string | null;
  openCount?: number;
  firstClickedAt?: string | null;
  clickCount?: number;
  lastOpenedAt?: string | null;
  /** Opens that did not match the automatic-open heuristic. */
  realOpenCount?: number;
  lastOpenIp?: string | null;
  lastOpenUserAgent?: string | null;
  lastOpenAutomatic?: boolean | null;
  deliveredAt?: string | null;
  bounceReason?: string | null;
  deferredAt?: string | null;
  deferredReason?: string | null;
  complainedAt?: string | null;
  error: string | null;
  /** SMTP pool mailbox that sent this email (follow-ups reuse it). */
  mailboxId?: string | null;
  mailboxEmail?: string | null;
  /** When set, a human queued this send for Madrid-hours drain. */
  scheduledFor?: string | null;
  /** 0 = first touch; 1+ = follow-up sequence step. */
  sequenceStep?: number;
  inReplyTo?: string | null;
  referencesHeader?: string | null;
  messageId?: string | null;
  /** RFC 5322 Message-ID used for In-Reply-To / References. */
  rfcMessageId?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Convenience view model returned to the client. */
export interface LeadWithOutreach extends Lead {
  outreach: Outreach | null;
  /**
   * Board list responses omit fields the cards don't show (email body,
   * about, notes, tags, fit, source, journal note text). Subject stays for
   * the Outreach send list. `false` = card row;
   * open the drawer to fetch full detail. `true` / omitted after mutations =
   * full payload available.
   */
  detailLoaded?: boolean;
  /**
   * Client-only: journal ids removed this session. Stale GET/poll snapshots
   * must not resurrect them (mergeFollowUpLists).
   */
  droppedFollowUpIds?: string[];
  /**
   * Client-only: contact methods removed this session. Stale GET/poll
   * snapshots must not resurrect them (mergeContactMethods).
   */
  droppedContactMethods?: ContactMethod[];
  /**
   * Client-only: `performance.now()` of the latest optimistic write.
   * GET/poll snapshots that started before this must not overwrite user fields.
   */
  lastWriteAt?: number;
  /**
   * Client-only: a PATCH is still in flight. Polls that start *after* the
   * optimistic write but return before the save must not overwrite either.
   */
  writePending?: boolean;
}

/**
 * Non-secret snapshot of a workspace's plan + usage, safe to send to the client
 * for rendering usage bars and upgrade prompts. Never includes Stripe IDs.
 */
export interface WorkspaceSummary {
  workspaceId: string;
  planId: PlanId;
  metered: boolean; // false in demo/local mode (unmetered)
  leadsUsed: number;
  leadsLimit: number;
  sendsUsed: number;
  sendsLimit: number;
  /**
   * Outreach emails with status sent since the client's local midnight
   * (`dayStart` on GET /api/board). Scoped to the active board’s mailbox
   * (boards sharing an outreach profile share the count). Workspace-wide
   * when no board is selected.
   */
  sendsToday?: number;
  /** Insider / BYO sender — no platform send quota. */
  unlimitedSends?: boolean;
  /**
   * Insider only: live Firecrawl remaining credits on the shared API key
   * (raw count — not divided). Null when the credit API is unreachable.
   */
  firecrawlCreditsRemaining?: number | null;
  resetsAt: string | null;
  /** Daily email verifies used (plan-tiered). */
  verifiesUsed: number;
  /** Daily verify limit for the current plan. */
  verifiesLimit: number;
  /** When daily verifies reset (next UTC midnight). */
  verifiesResetsAt: string | null;
  /** Workspace wants email verify at send (requires server key). */
  emailVerifyEnabled: boolean;
  /** False = Find leads / Search disabled (admin toggle). */
  findLeadsEnabled: boolean;
}

export interface CreateRunInput {
  niche: string;
  location?: string | null;
  offerNotes?: string | null;
  /**
   * Sender display name for signing drafts, passed from the browser-only sender
   * profile (never read from localStorage on the server). Optional; drafts fall
   * back to OUTREACH_FROM_NAME when absent.
   */
  senderName?: string | null;
  /** Optional subject template from the selected outreach profile. */
  subjectTemplate?: string | null;
  /**
   * When false, skip auto-drafting (search without an outreach profile).
   * Leads land in Review without a draft. Default true.
   */
  autoDraft?: boolean;
  /** @deprecated Prefer aiPersonalize. Pitch-only drafts when true. */
  staticBody?: boolean;
  /** When true, AI rewrites each draft so wording varies per lead. */
  aiPersonalize?: boolean;
  /**
   * `standard` = up to N companies (email optional).
   * `complete` = keep going until N companies have an email (may exceed N).
   */
  searchStrategy?: SearchStrategy;
  /**
   * How many leads to return for this run (capped by plan + remaining credits +
   * MAX_LEADS_PER_RUN). Optional — defaults to a sensible mid value.
   * For `complete`, this is the email target (total leads may be higher).
   */
  maxLeads?: number;
  /**
   * When true, load canned demo leads instead of calling search providers.
   * Demo data is NEVER used as a silent fallback — only via this explicit flag
   * (constitution Art. I.2: zero-key mode still works via the Load demo button).
   */
  demo?: boolean;
  /** Board to assign new leads to. Required — no silent Default board. */
  boardId?: string | null;
}
