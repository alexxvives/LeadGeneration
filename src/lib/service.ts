import type { LeadRepository } from "@/lib/db";
import { outreachToAfterLeadEmailEdit } from "./outreach-recipient";
import {
  crmFieldsAfterEmailSent,
  formatSentAddressRemovedNote,
  hasSentAddressRemovedNote,
  sentAddressFrom,
  shouldResetSentEmailStatus,
} from "./email-sent-history";
import {
  AMBIGUOUS_SEND_ERROR,
  isAmbiguousProviderSent,
  outreachSubjectIssue,
} from "./outreach/subject-guard";
import { newId, nowIso } from "@/lib/id";
import {
  FOLLOW_UP_PLAN,
  activationDateOf,
  followUpDates,
  followUpTaskId,
} from "@/lib/activation-follow-ups";
import { runSearch, SearchUnavailableError } from "@/lib/search";
import { generateDraft, stripLegacyCompliance } from "@/lib/outreach/draft";
import { pickCurrentOutreachFromMap } from "@/lib/outreach-current";
import { mapPool, personalizeDraftForLead } from "@/lib/ai/generate";
import {
  outreachLangForLead,
  outreachLangMismatchIssue,
  type OutreachLang,
} from "@/lib/outreach/locale";
import {
  draftCopyForLead,
  pitchForLang,
  profileFromWorkspaceJson,
  profileLangRouting,
  resolveDraftLang,
  resolveSignature,
  subjectForLang,
} from "@/lib/sender-profile";
import { sendEmail, sendViaMailbox } from "@/lib/email/sender";
import {
  computeEngagementStats,
  outreachTracksOpens,
} from "@/lib/outreach/engagement";
import { computeDeliverabilityStats } from "@/lib/outreach/deliverability";
import { classifyOpen } from "@/lib/email/open-heuristic";
import {
  emailThreadPatchForEvent,
  type EmailThreadEventKind,
} from "@/lib/email-thread";
import {
  boardCampaignSlug,
  normalizeWebsiteUrl,
} from "@/lib/outreach/signature-utm";
import type { MailerooMappedEvent } from "@/lib/email/maileroo-webhook";
import {
  recordMailboxSendResult,
  reserveMailboxForSend,
  sendProfileFor,
} from "@/lib/mailbox-service";
import { nextScheduledSendAt } from "@/lib/email/send-window";
import {
  followUpDueAt,
  sequenceForSegment,
  shouldCancelSequence,
  threadHeaders,
} from "@/lib/outreach/follow-up-sequence";
import {
  boardDailyCap,
  canSendFollowUpToday,
  canSendNewLeadToday,
  clampFollowupDelayDays,
  dueAtForFirstSend,
  followUpSkipMessage,
  followUpSkipReason,
  followUpSubject,
  followUpThreadHeaders,
  isBoardFollowUp,
  madridDayStartIso,
  normalizeFollowupTemplate,
  remainingSlotsForNewLeads,
  renderFollowupTemplate,
  rfcMessageIdForSend,
  followupTemplateIssue,
  DEFAULT_FOLLOWUP_TEMPLATE,
} from "@/lib/outreach/board-followup";
import { replyDetectionStatus } from "@/lib/email/reply-detection";
import { effectiveCap, madridDay } from "@/lib/email/mailbox-pool";
import {
  companyKey as importCompanyKey,
  domainKey as importDomainKey,
  primaryEmailKey,
} from "@/lib/import-dedupe";
import {
  findDuplicateMatches,
  type DuplicateMatch,
  type DuplicateProbe,
} from "@/lib/lead-duplicates";
import { rankLeadSearch } from "@/lib/lead-search";
import { mailboxKind, skipMonthlySendMeter } from "@/lib/email/mailbox-pool";
import { parseRecipientEmail, sanitizeEmailList } from "@/lib/email/address";
import {
  activeProfileIdFromJson,
  emptyProfileSendSettings,
  migrateLegacySendSettingsIfNeeded,
  parseProfileSendSettingsMap,
  profileIdsFromJson,
  profileSendSettingsToWorkspaceEmail,
  resolveProfileSendSettings,
  serializeProfileSendSettingsMap,
  toPublicProfileSendSettings,
  workspaceHasEasySendKey,
  type ProfileSendSettings,
  type PublicProfileSendSettings,
} from "@/lib/email/profile-send-settings";
import { checkSendRate } from "@/lib/email/rate-limit";
import {
  renderTestPitchFromWorkspaceJson,
  resolveTestSendTarget,
} from "@/lib/outreach/test-send";
import { env } from "@/lib/config";
import {
  clearCachedVerify,
  getCachedVerify,
  isVerifyProviderFailure,
  verifyEmail,
} from "@/lib/email/verify";
import {
  getPlan,
  INSIDER_SHARED_POOL,
  isPaidPlan,
} from "@/lib/plans";
import { sumInsiderSharedUsage } from "@/lib/insider-quota";
import { getFirecrawlRemainingCredits } from "@/lib/search/firecrawl";
import { mergeLeadPatch, sameValue } from "@/lib/lead-merge";
import {
  BoardLockedError,
  ForbiddenError,
  LeadConflictError,
  NotFoundError,
  QuotaError,
} from "@/lib/errors";
import { cancelWorkspaceBilling } from "@/lib/billing/stripe";
import { ensureUsageWindow, ensureVerifyWindow } from "@/lib/workspace";
import type {
  Board,
  BoardInvite,
  BoardLock,
  BulkLockKind,
  Deletion,
  DeletionEntityType,
  BoardMember,
  BoardMemberRole,
  BoardPerson,
  BoardSummary,
  ContactMethod,
  ConversationStep,
  CrmStage,
  EasyEmailProvider,
  CreateRunInput,
  AdminPlatformStats,
  AdminUserRow,
  DashboardStats,
  DeliveryStatus,
  Contact,
  FollowUp,
  Lead,
  LeadDocument,
  LeadWithOutreach,
  Outreach,
  PlanId,
  Run,
  Task,
  TaskAssignee,
  TaskStatus,
  ImportLeadRow,
  Workspace,
} from "@/lib/types";
import { normalizeCrmStage } from "@/lib/types";
import {
  applyNextAction,
  assertSubstageForStage,
  parseCountry,
  parseHttpUrl,
  parseIsoDate,
  parseLeadOwner,
  parseLeadSource,
  parseTags,
} from "@/lib/lead-fields";
import {
  inferDocumentMime,
  isAllowedDocument,
  LEAD_DOCUMENT_MAX_BYTES,
  sanitizeDocumentName,
} from "@/lib/lead-documents";
import { scoreImportedLead } from "@/lib/fit-score";
import {
  contactMethodsEqual,
  contactMethodAddedNote,
} from "@/lib/contact-methods";
import { collapseEmailSentFollowUps, isBounceNote, isContactRegisteredNote, resolveFollowUpKind, slimFollowUpsForList, todayIsoDate, withFollowUpAuthor, canonicalizeFollowUp } from "@/lib/follow-ups";
import {
  aiNoteAuthor,
  isMcpActor,
  leadHasUnseenNote,
  withAiNotePrefix,
} from "@/lib/note-seen";
import { conversationStepPatch } from "@/lib/conversation-steps";
import {
  advanceContactedStep,
  boardUsesContactedSubstages,
  contactedStepFromOutreach,
} from "@/lib/contacted-steps";
import { CREATED_BY_FIELD, preserveCreatorStamp } from "@/lib/lead-ownership";
import {
  appendJournalTaskLine,
  backfillTasksFromJournal,
  computeLeadWaitingOnUs,
  patchFollowUpFromTask,
  reconcileTasksForFollowUps,
  removeFollowUpForTask,
} from "@/lib/task-sync";
import { leadWaitingOnUs, sanitizeAssignees, syncOwnerFromAssignees } from "@/lib/tasks";
import { LEAD_HYDRATE_LANES } from "@/lib/lead-lanes";
import {
  companyGuessFromEmail,
  websiteFromEmail,
} from "@/lib/website";
import {
  cleanLeadIdentity,
  sanitizeCompanyName,
  sanitizeContactName,
} from "@/lib/lead-text";

/** Bulk-lock TTLs: fallback only; locks are released on finish/error. */
/**
 * Bulk locks are short: the client renews import / Find leads locks with a
 * ~20s heartbeat and releases them on tab close (pagehide beacon), so a
 * crashed tab frees the board within a minute at most.
 */
export const BULK_LOCK_TTL_MS = 60_000;
const IMPORT_LOCK_TTL_MS = BULK_LOCK_TTL_MS;
const SEARCH_LOCK_TTL_MS = BULK_LOCK_TTL_MS;
const DELETE_LOCK_TTL_MS = BULK_LOCK_TTL_MS;
/** Tombstones for "Deleted by X just now" live ~1 day. */
export const DELETION_TTL_MS = 24 * 60 * 60_000;

function uniqueById<T extends { id: string }>(rows: T[]): T[] {
  if (rows.length < 2) return rows;
  const seen = new Set<string>();
  const out: T[] = [];
  for (const row of rows) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    out.push(row);
  }
  return out;
}

/** Persist scraped/imported names after stripping emoji and decorative punctuation. */
async function persistCleanedLeadNames(
  db: LeadRepository,
  leads: Lead[],
): Promise<Lead[]> {
  const patches: Array<{ id: string; patch: Partial<Lead> }> = [];
  const next = leads.map((l) => {
    const cleaned = cleanLeadIdentity(l);
    if (
      cleaned.company !== l.company ||
      (cleaned.contactName ?? null) !== (l.contactName ?? null)
    ) {
      patches.push({
        id: l.id,
        patch: {
          company: cleaned.company,
          contactName: cleaned.contactName ?? null,
        },
      });
    }
    return cleaned;
  });
  if (patches.length) await db.updateLeads(patches);
  return next;
}

/**
 * Application services. API routes stay thin and call into these functions,
 * which are the single place that coordinates the repository, search, drafting,
 * and sending. Keeping this framework-agnostic makes it reusable + testable.
 *
 * Every service function takes a `Ctx` describing the caller's workspace + the
 * (already workspace-scoped) repository. Plan/quota enforcement lives here and
 * ONLY here (constitution Art. II + commercialization hard-constraint 4).
 * `metered` is false for local dev / demo (JsonStore) → no quota checks,
 * keeping zero-key mode fully free and unmetered.
 */
export interface Ctx {
  db: LeadRepository;
  workspaceId: string;
  metered: boolean;
  /** Auth.js user id (null in anonymous local/smoke). */
  userId: string | null;
  userEmail: string | null;
  userName: string | null;
  /** Re-scope the repository to another workspace (shared board access). */
  scopeToWorkspace: (workspaceId: string) => LeadRepository;
  /**
   * MCP keys with explicit `email:send` may enter the send pipeline.
   * REST API keys never set this — `/api/send` stays session-only.
   */
  allowApiKeySend?: boolean;
}

/** Session users may send; API-key callers need `allowApiKeySend`. */
function apiKeySendBlocked(ctx: Ctx): boolean {
  return Boolean(ctx.userId?.startsWith("apikey_") && !ctx.allowApiKeySend);
}

/** First-touch attribution for shared boards — set once, cleared on reset to New. */
function firstContactAttribution(
  ctx: Ctx,
  lead: Lead,
  nextStage: CrmStage | undefined,
): Pick<Lead, "contactedByUserId" | "contactedByName"> | null {
  if (nextStage === "new") {
    return { contactedByUserId: null, contactedByName: null };
  }
  if (nextStage == null || lead.crmStage !== "new") return null;
  if (lead.contactedByUserId || lead.contactedByName) return null;
  const name =
    ctx.userName?.trim() ||
    ctx.userEmail?.trim() ||
    (ctx.userId ? "Teammate" : null);
  if (!ctx.userId && !name) return null;
  return {
    contactedByUserId: ctx.userId,
    contactedByName: name,
  };
}

/** Per-workspace: orphan backfill runs at most once per isolate lifetime. */
const defaultBoardOrphansChecked = new Set<string>();

/**
 * Heal board invariants without auto-creating a "Default" board.
 * - Clear leftover `isDefault` flags (ADR 0023).
 * - Delete empty boards named "Default".
 * - Back-fill orphan leads/runs (empty boardId) onto an existing board once
 *   per workspace per isolate.
 * Returns a fallback board (oldest remaining) or null when empty.
 * Users create boards at search/import time (ADR 0023).
 */
/** One maintenance pass per request (board GET used to run it twice). */
const ensureDefaultBoardByCtx = new WeakMap<Ctx, Promise<Board | null>>();

export function ensureDefaultBoard(ctx: Ctx): Promise<Board | null> {
  const cached = ensureDefaultBoardByCtx.get(ctx);
  if (cached) return cached;
  const p = ensureDefaultBoardUncached(ctx);
  ensureDefaultBoardByCtx.set(ctx, p);
  p.catch(() => ensureDefaultBoardByCtx.delete(ctx));
  return p;
}

async function ensureDefaultBoardUncached(ctx: Ctx): Promise<Board | null> {
  const { db } = ctx;
  let boards = await db.listBoards();

  for (const b of boards.filter((row) => row.isDefault)) {
    await db.updateBoard(b.id, { isDefault: false, updatedAt: nowIso() });
  }

  // Only a board literally named "Default" can be pruned — skip the
  // full-table lead count + run list when there is none (the common case).
  const hasDefaultName = boards.some(
    (b) => b.name.trim().toLowerCase() === "default",
  );
  const [counts, runs] = hasDefaultName
    ? await Promise.all([db.countLeadsByBoard(), db.listRuns()])
    : [{} as Record<string, { total: number }>, []];
  const runBoardIds = new Set(runs.map((r) => r.boardId).filter(Boolean));
  const emptyDefaults = boards.filter((b) => {
    if (b.name.trim().toLowerCase() !== "default") return false;
    const leads = counts[b.id]?.total ?? 0;
    return leads === 0 && !runBoardIds.has(b.id);
  });
  for (const extra of emptyDefaults) {
    await db.deleteBoard(extra.id);
  }
  if (emptyDefaults.length > 0) {
    boards = await db.listBoards();
  } else {
    boards = boards
      .filter((b) => !emptyDefaults.some((d) => d.id === b.id))
      .map((b) => (b.isDefault ? { ...b, isDefault: false } : b));
  }

  const def =
    [...boards].sort(
      (a, b) =>
        a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
    )[0] ?? null;

  if (def && !defaultBoardOrphansChecked.has(ctx.workspaceId)) {
    defaultBoardOrphansChecked.add(ctx.workspaceId);
    await db.reassignOrphansToBoard(def.id);
  }
  return def;
}

function summarizeBoard(
  b: Board,
  counts: { total: number; contacted: number; sent: number; closed: number },
  access: BoardMemberRole,
  shared: boolean,
  foreignLock: BoardLock | null,
  openTrackingAvailable: boolean,
  replyDetectionReady: boolean,
  replyDetectionReason: string,
): BoardSummary {
  return {
    ...b,
    leadCount: counts.total,
    contactedCount: counts.contacted,
    sentCount: counts.sent,
    closedCount: counts.closed,
    access,
    shared,
    lock: foreignLock,
    openTrackingAvailable,
    replyDetectionReady,
    replyDetectionReason,
  };
}

/** Resolve owned or shared board access; returns owner-scoped db when shared. */
export async function resolveBoardAccess(
  ctx: Ctx,
  boardId: string,
): Promise<{
  board: Board;
  db: LeadRepository;
  access: BoardMemberRole;
  shared: boolean;
} | null> {
  const owned = await ctx.db.getBoard(boardId);
  if (owned) {
    return { board: owned, db: ctx.db, access: "owner", shared: false };
  }
  if (!ctx.userId) return null;
  const role = await ctx.db.getMemberRole(boardId, ctx.userId);
  if (!role) return null;
  const board = await ctx.db.getBoardAnywhere(boardId);
  if (!board) return null;
  return {
    board,
    db: ctx.scopeToWorkspace(board.workspaceId),
    access: role,
    shared: true,
  };
}

export async function listBoardSummaries(ctx: Ctx): Promise<BoardSummary[]> {
  await ensureDefaultBoard(ctx);
  const [boards, countsByBoard] = await Promise.all([
    ctx.db.listBoards(),
    ctx.db.countLeadsByBoard(),
  ]);
  const locks = await ctx.db.listBoardLocks(boards.map((b) => b.id));
  const lockByBoard = new Map(locks.map((l) => [l.boardId, l]));
  const emptyCounts = { total: 0, contacted: 0, sent: 0, closed: 0 };
  const ws = await ctx.db.getWorkspace(ctx.workspaceId);
  const summaries: BoardSummary[] = [];
  for (const b of boards) {
    const lock = lockByBoard.get(b.id) ?? null;
    const foreignLock =
      lock && ctx.userId && lock.userId !== ctx.userId ? lock : null;
    const provider = ws
      ? resolveProfileSendSettings(ws, b.outreachProfileId).settings
          .easyEmailProvider
      : null;
    const detection = replyDetectionStatus({ board: b, workspace: ws });
    summaries.push(
      summarizeBoard(
        b,
        countsByBoard[b.id] ?? emptyCounts,
        "owner",
        false,
        foreignLock,
        outreachTracksOpens(provider),
        detection.ready,
        detection.reason,
      ),
    );
  }

  if (ctx.userId) {
    const sharedIds = await ctx.db.listBoardIdsForMember(ctx.userId);
    const sharedLocks = await ctx.db.listBoardLocks(sharedIds);
    const sharedLockByBoard = new Map(sharedLocks.map((l) => [l.boardId, l]));
    for (const id of sharedIds) {
      if (summaries.some((s) => s.id === id)) continue;
      const access = await resolveBoardAccess(ctx, id);
      if (!access) continue;
      const sharedCounts = await access.db.countLeadsByBoard();
      const lock = sharedLockByBoard.get(id) ?? null;
      const foreignLock =
        lock && ctx.userId && lock.userId !== ctx.userId ? lock : null;
      const ownerWs = await access.db.getWorkspace(access.board.workspaceId);
      const sharedProvider = ownerWs
        ? resolveProfileSendSettings(ownerWs, access.board.outreachProfileId)
            .settings.easyEmailProvider
        : null;
      const sharedDetection = replyDetectionStatus({
        board: access.board,
        workspace: ownerWs,
      });
      summaries.push(
        summarizeBoard(
          access.board,
          sharedCounts[id] ?? emptyCounts,
          access.access,
          true,
          foreignLock,
          outreachTracksOpens(sharedProvider),
          sharedDetection.ready,
          sharedDetection.reason,
        ),
      );
    }
  }

  return summaries.sort((a, b) => {
    if (a.shared !== b.shared) return a.shared ? 1 : -1;
    return a.name.localeCompare(b.name);
  });
}

export async function createBoard(
  ctx: Ctx,
  name: string,
  opts?: { outreachProfileId?: string | null },
): Promise<Board> {
  await ensureDefaultBoard(ctx);
  const trimmed = name.trim();
  if (!trimmed) throw new Error("Board name is required");
  if (trimmed.length > 80) throw new Error("Board name is too long");
  const ws = await ctx.db.getWorkspace(ctx.workspaceId);
  const known = new Set(profileIdsFromJson(ws?.outreachProfilesJson));
  let outreachProfileId =
    opts?.outreachProfileId?.trim() ||
    activeProfileIdFromJson(ws?.outreachProfilesJson);
  if (outreachProfileId && known.size > 0 && !known.has(outreachProfileId)) {
    outreachProfileId = activeProfileIdFromJson(ws?.outreachProfilesJson);
  }
  const now = nowIso();
  return ctx.db.createBoard({
    id: newId("board"),
    workspaceId: ctx.workspaceId,
    name: trimmed,
    isDefault: false,
    outreachProfileId: outreachProfileId ?? null,
    // Inherit workspace default so Settings → new board stays consistent.
    emailVerifyEnabled: ws?.emailVerifyEnabled !== false,
    openTrackingEnabled: true,
    signatureWebsiteUrl: null,
    signatureUtmEnabled: false,
    followupEnabled: false,
    followupDelayDays: 6,
    followupTemplate: DEFAULT_FOLLOWUP_TEMPLATE,
    dailySendCap: 10,
    replyInboundSeenAt: null,
    createdAt: now,
    updatedAt: now,
  });
}

export async function updateBoard(
  ctx: Ctx,
  id: string,
  patch: {
    name?: string;
    outreachProfileId?: string | null;
    emailVerifyEnabled?: boolean;
    openTrackingEnabled?: boolean;
    signatureWebsiteUrl?: string | null;
    signatureUtmEnabled?: boolean;
    followupEnabled?: boolean;
    followupDelayDays?: number;
    followupTemplate?: string;
    dailySendCap?: number;
  },
): Promise<Board> {
  const access = await resolveBoardAccess(ctx, id);
  if (!access || access.access !== "owner" || access.shared) {
    throw new NotFoundError("Board not found");
  }
  const next: Partial<Board> = { updatedAt: nowIso() };
  if (patch.name !== undefined) {
    const trimmed = patch.name.trim();
    if (!trimmed) throw new Error("Board name is required");
    if (trimmed.length > 80) throw new Error("Board name is too long");
    next.name = trimmed;
  }
  if (patch.outreachProfileId !== undefined) {
    const pid = patch.outreachProfileId?.trim() || null;
    if (pid) {
      const ws = await access.db.getWorkspace(access.board.workspaceId);
      const known = profileIdsFromJson(ws?.outreachProfilesJson);
      if (known.length > 0 && !known.includes(pid)) {
        throw new Error("Unknown outreach profile");
      }
    }
    next.outreachProfileId = pid;
  }
  if (patch.emailVerifyEnabled !== undefined) {
    next.emailVerifyEnabled = patch.emailVerifyEnabled;
  }
  if (patch.openTrackingEnabled !== undefined) {
    next.openTrackingEnabled = patch.openTrackingEnabled;
  }
  if (patch.signatureWebsiteUrl !== undefined) {
    const raw = patch.signatureWebsiteUrl?.trim() || "";
    next.signatureWebsiteUrl = raw ? normalizeWebsiteUrl(raw) : null;
    if (raw && !next.signatureWebsiteUrl) {
      throw new Error("Signature website must be an http(s) URL");
    }
  }
  if (patch.signatureUtmEnabled !== undefined) {
    next.signatureUtmEnabled = patch.signatureUtmEnabled;
  }
  if (patch.followupDelayDays !== undefined) {
    next.followupDelayDays = clampFollowupDelayDays(patch.followupDelayDays);
  }
  if (patch.followupTemplate !== undefined) {
    const template = normalizeFollowupTemplate(patch.followupTemplate);
    const issue = followupTemplateIssue(template);
    if (issue) throw new Error(issue);
    next.followupTemplate = template;
  }
  if (patch.dailySendCap !== undefined) {
    const cap = Math.floor(Number(patch.dailySendCap));
    if (!Number.isFinite(cap) || cap < 1 || cap > 500) {
      throw new Error("Daily send cap must be between 1 and 500");
    }
    next.dailySendCap = cap;
  }
  if (patch.followupEnabled !== undefined) {
    if (patch.followupEnabled) {
      const ws = await access.db.getWorkspace(access.board.workspaceId);
      const detection = replyDetectionStatus({
        board: { ...access.board, ...next },
        workspace: ws,
      });
      if (!detection.ready) {
        throw new Error(`${detection.reason} ${detection.setup}`);
      }
    }
    next.followupEnabled = patch.followupEnabled;
  }
  const updated = await access.db.updateBoard(id, next);
  if (!updated) throw new NotFoundError("Board not found");
  return updated;
}

/** @deprecated Use updateBoard — kept for any stray imports. */
export async function renameBoard(
  ctx: Ctx,
  id: string,
  name: string,
): Promise<Board> {
  return updateBoard(ctx, id, { name });
}

/**
 * Delete a board. Leads/runs move to another board when one remains;
 * deleting the last board with leads is blocked.
 */
export async function deleteBoard(ctx: Ctx, id: string): Promise<void> {
  const existing = await ctx.db.getBoard(id);
  if (!existing) throw new NotFoundError("Board not found");
  const others = (await ctx.db.listBoards())
    .filter((b) => b.id !== id)
    .sort(
      (a, b) =>
        Number(b.isDefault) - Number(a.isDefault) ||
        a.createdAt.localeCompare(b.createdAt) ||
        a.id.localeCompare(b.id),
    );
  const leads = await ctx.db.listLeads({ boardId: id });
  const runs = (await ctx.db.listRuns()).filter((r) => r.boardId === id);
  const dest = others[0] ?? null;
  if (!dest) {
    if (leads.length > 0) {
      throw new Error("Move or delete leads before removing the last board");
    }
  } else {
    await Promise.all([
      ...leads.map((l) => ctx.db.updateLead(l.id, { boardId: dest.id })),
      ...runs.map((r) => ctx.db.updateRun(r.id, { boardId: dest.id })),
    ]);
  }
  await ctx.db.deleteBoard(id);
  await recordDeletions(ctx, [
    { entityType: "board", entityId: id, entityName: existing.name, boardId: id },
  ]);
}

export async function inviteToBoard(
  ctx: Ctx,
  boardId: string,
  emailRaw: string,
): Promise<{ invite: BoardInvite; emailSent: boolean }> {
  if (!ctx.userId) throw new Error("Sign in required to invite");
  const access = await resolveBoardAccess(ctx, boardId);
  if (!access || access.shared || access.access !== "owner") {
    throw new Error("Only the board owner can invite");
  }
  const email = emailRaw.trim().toLowerCase();
  if (!email || !email.includes("@")) throw new Error("Valid email required");
  if (ctx.userEmail && email === ctx.userEmail.toLowerCase()) {
    throw new Error("You already own this board");
  }
  const existing = await ctx.db.listPendingInvitesForBoard(boardId);
  const dup = existing.find((i) => i.email.toLowerCase() === email);
  if (dup) return { invite: dup, emailSent: false };

  const now = nowIso();
  const invite = await ctx.db.createBoardInvite({
    id: newId("binv"),
    boardId,
    boardName: access.board.name,
    email,
    role: "editor",
    invitedByUserId: ctx.userId,
    status: "pending",
    createdAt: now,
  });
  // Best-effort email — invite is valid in-app even if mail fails.
  let emailSent = false;
  try {
    const { sendBoardInviteEmail } = await import("@/lib/email/board-invite");
    const result = await sendBoardInviteEmail({
      to: email,
      boardName: access.board.name,
      inviterName: ctx.userName ?? ctx.userEmail,
    });
    emailSent = result.sent;
  } catch (err) {
    console.error("[inviteToBoard] email delivery failed", err);
  }
  return { invite, emailSent };
}

export async function listMyPendingInvites(ctx: Ctx): Promise<BoardInvite[]> {
  if (!ctx.userEmail) return [];
  return ctx.db.listPendingInvitesForEmail(ctx.userEmail);
}

export async function acceptBoardInvite(
  ctx: Ctx,
  inviteId: string,
): Promise<BoardMember> {
  if (!ctx.userId || !ctx.userEmail) {
    throw new Error("Sign in required to accept an invite");
  }
  const invite = await ctx.db.getBoardInvite(inviteId);
  if (!invite || invite.status !== "pending") {
    throw new NotFoundError("Invite not found");
  }
  if (invite.email.toLowerCase() !== ctx.userEmail.toLowerCase()) {
    throw new Error("This invite was sent to a different email");
  }
  const member: BoardMember = {
    boardId: invite.boardId,
    userId: ctx.userId,
    email: ctx.userEmail,
    role: invite.role === "owner" ? "editor" : invite.role,
    createdAt: nowIso(),
  };
  await ctx.db.upsertBoardMember(member);
  await ctx.db.updateBoardInvite(inviteId, { status: "accepted" });
  return member;
}

export async function listBoardInvites(
  ctx: Ctx,
  boardId: string,
): Promise<BoardInvite[]> {
  const access = await resolveBoardAccess(ctx, boardId);
  if (!access || access.shared) throw new NotFoundError("Board not found");
  return ctx.db.listPendingInvitesForBoard(boardId);
}

export async function listBoardMembersForUi(
  ctx: Ctx,
  boardId: string,
): Promise<BoardMember[]> {
  const access = await resolveBoardAccess(ctx, boardId);
  if (!access) throw new NotFoundError("Board not found");
  return access.db.listBoardMembers(boardId);
}

function personDisplayName(
  auth: { email: string | null; name: string | null } | undefined,
  fallbackEmail: string | null,
): string {
  return (
    auth?.name?.trim() ||
    auth?.email?.split("@")[0] ||
    fallbackEmail?.split("@")[0] ||
    "Member"
  );
}

/** Board owner + accepted collaborators — for task assignee pickers. */
export async function listBoardPeopleForUi(
  ctx: Ctx,
  boardId: string,
): Promise<BoardPerson[]> {
  const access = await resolveBoardAccess(ctx, boardId);
  if (!access) throw new NotFoundError("Board not found");

  const ws = await access.db.getWorkspace(access.board.workspaceId);
  const authUsers = await ctx.db.listAuthUsers();
  const byId = new Map(authUsers.map((u) => [u.id, u]));

  const people: BoardPerson[] = [];
  const seen = new Set<string>();

  const push = (userId: string, email: string | null) => {
    if (!userId || seen.has(userId)) return;
    seen.add(userId);
    const auth = byId.get(userId);
    people.push({
      userId,
      email: auth?.email ?? email,
      name: personDisplayName(auth, email),
    });
  };

  if (ws?.ownerUserId) {
    const ownerAuth = byId.get(ws.ownerUserId);
    push(ws.ownerUserId, ownerAuth?.email ?? null);
  }

  const members = await access.db.listBoardMembers(boardId);
  for (const m of members) {
    push(m.userId, m.email);
  }

  return people;
}

export async function getBoardLockStatus(
  ctx: Ctx,
  boardId: string,
): Promise<BoardLock | null> {
  const access = await resolveBoardAccess(ctx, boardId);
  if (!access) return null;
  const lock = await ctx.db.getBoardLock(boardId);
  if (!lock) return null;
  if (ctx.userId && lock.userId === ctx.userId) return null;
  return lock;
}

/**
 * Short-lived bulk lock (ADR 0030 rev. 2). Taken ONLY while an import, Find
 * leads run or bulk delete is running, never just for having a board open.
 * Single-lead create/edit is never lock-bound: optimistic concurrency (lead
 * version + three-way merge) resolves overlaps. Another user's unexpired
 * lock → BoardLockedError (423). The same user re-acquiring refreshes it
 * (chunked imports). Expired rows are purged on every acquire.
 */
export async function acquireBulkLock(
  ctx: Ctx,
  boardId: string,
  kind: BulkLockKind,
  ttlMs: number,
): Promise<BulkLockHandle> {
  // Anonymous/demo contexts have no second user to coordinate with.
  if (!ctx.userId) return { lock: null, nested: false, release: async () => {} };
  const now = new Date();
  // Nested: this user already runs a DIFFERENT bulk action here (e.g. bulk
  // delete during their own import). Ride on that lock and never release it,
  // so the outer action keeps the board.
  const existing = await ctx.db.getBoardLock(boardId);
  if (
    existing &&
    existing.userId === ctx.userId &&
    (existing.kind ?? null) !== kind &&
    existing.expiresAt > now.toISOString()
  ) {
    return { lock: existing, nested: true, release: async () => {} };
  }
  const lock: BoardLock = {
    boardId,
    userId: ctx.userId,
    userName: ctx.userName,
    kind,
    lockedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + ttlMs).toISOString(),
  };
  const holder = await ctx.db.tryAcquireBoardLock(lock, now.toISOString());
  if (holder) {
    throw new BoardLockedError(holder.userId, holder.userName, holder.kind ?? kind);
  }
  return { lock, nested: false, release: () => releaseBulkLock(ctx, boardId) };
}

export interface BulkLockHandle {
  lock: BoardLock | null;
  /** True when riding on the same user's other bulk lock (release is a no-op). */
  nested: boolean;
  release: () => Promise<void>;
}

/** Heartbeat from the tab running an import / Find leads. */
export async function renewBulkLock(ctx: Ctx, boardId: string): Promise<boolean> {
  if (!ctx.userId) return false;
  return ctx.db.renewBoardLock(
    boardId,
    ctx.userId,
    new Date(Date.now() + BULK_LOCK_TTL_MS).toISOString(),
  );
}

/** Best-effort tombstones; never fails the delete itself. */
export async function recordDeletions(
  ctx: Ctx,
  rows: { entityType: DeletionEntityType; entityId: string; entityName?: string | null; boardId?: string | null }[],
): Promise<void> {
  if (rows.length === 0) return;
  const now = Date.now();
  const at = new Date(now).toISOString();
  try {
    await ctx.db.recordDeletions(
      rows.map((r) => ({
        entityType: r.entityType,
        entityId: r.entityId,
        entityName: r.entityName ?? null,
        boardId: r.boardId ?? null,
        deletedById: ctx.userId,
        deletedByName: ctx.userName ?? ctx.userEmail ?? null,
        deletedAt: at,
      })),
      new Date(now - DELETION_TTL_MS).toISOString(),
    );
  } catch {
    /* notices are cosmetic */
  }
}

/** Recent deletions by OTHER users, for the 10s refresh. */
export async function listRecentDeletions(
  ctx: Ctx,
  filter: { boardIds?: string[]; entityIds?: string[] },
): Promise<Deletion[]> {
  try {
    const rows = await ctx.db.listDeletions({
      ...filter,
      sinceIso: new Date(Date.now() - DELETION_TTL_MS).toISOString(),
    });
    return rows.filter((d) => !ctx.userId || d.deletedById !== ctx.userId);
  } catch {
    return [];
  }
}

export async function releaseBulkLock(ctx: Ctx, boardId: string): Promise<void> {
  if (!ctx.userId) return;
  try {
    await ctx.db.clearBoardLock(boardId, ctx.userId);
  } catch {
    // TTL is the fallback; never fail the bulk action over a release.
  }
}

/** Resolve a boardId or create by name — never invents a Default board. */
export async function resolveBoardId(
  ctx: Ctx,
  opts?: { boardId?: string | null; newBoardName?: string | null },
): Promise<string> {
  if (opts?.newBoardName?.trim()) {
    const created = await createBoard(ctx, opts.newBoardName);
    return created.id;
  }
  if (opts?.boardId) {
    const b = await ctx.db.getBoard(opts.boardId);
    if (b) return b.id;
  }
  throw new Error("Pick or create a board before adding leads");
}

/**
 * Resolve how many leads this run may return. Caps by platform hard max,
 * the plan’s monthly lead-credit quota, and remaining credits this period.
 * Throws QuotaError when nothing is left (or request exceeds monthly cap).
 */
async function resolveRunLeadLimit(
  ctx: Ctx,
  requested?: number | null,
): Promise<number> {
  const hardCap = env.maxLeadsPerRun();
  let planMonthlyCap = hardCap;
  let remaining = Number.POSITIVE_INFINITY;
  let planId: PlanId = "free";
  let used = 0;

  if (ctx.metered) {
    const ws = await ctx.db.getWorkspace(ctx.workspaceId);
    if (ws) {
      const fresh = await ensureUsageWindow(ctx.db, ws);
      const plan = getPlan(fresh.planId);
      planId = fresh.planId;
      if (fresh.planId === "insider") {
        // Shared Firecrawl API key = shared pool. Gate on raw credits > 0;
        // batch size still hard-capped (credits ≠ leads 1:1). Never invent a
        // fallback balance when the usage API is unreachable.
        const fc = await getFirecrawlRemainingCredits();
        used = (await sumInsiderSharedUsage(ctx.db)).leads;
        planMonthlyCap = hardCap;
        if (fc == null) {
          throw new QuotaError({
            kind: "leads",
            planId: "insider",
            limit: 0,
            used,
            message:
              "Firecrawl credits unavailable right now. Try again shortly.",
          });
        }
        remaining = fc;
      } else {
        planMonthlyCap = Math.min(hardCap, plan.leadCreditsPerMonth);
        used = fresh.leadsUsedThisMonth;
        remaining = plan.leadCreditsPerMonth - fresh.leadsUsedThisMonth;
      }
      if (remaining <= 0) {
        throw new QuotaError({
          kind: "leads",
          planId: fresh.planId,
          limit: planId === "insider" ? 0 : planMonthlyCap,
          used,
        });
      }
    }
  }

  const want =
    requested && requested > 0 ? Math.floor(requested) : Math.min(10, planMonthlyCap);
  if (planId !== "insider" && want > planMonthlyCap) {
    throw new QuotaError({
      kind: "leads",
      planId,
      limit: planMonthlyCap,
      used: 0,
      message: `Your plan allows up to ${planMonthlyCap} leads per month — pick a smaller batch or upgrade.`,
    });
  }

  // Insider remaining is FC credits (not lead slots) — only require credits > 0.
  if (planId === "insider") {
    return Math.max(1, Math.min(want, hardCap));
  }
  return Math.max(1, Math.min(want, planMonthlyCap, remaining, hardCap));
}

async function recordLeadUsage(ctx: Ctx, count: number): Promise<void> {
  // Track locally too so usage bars move in `npm run dev` (enforcement still
  // gated on ctx.metered in resolveRunLeadLimit).
  if (count <= 0) return;
  await ctx.db.incrementWorkspaceUsage(ctx.workspaceId, { leads: count });
}

/** TEMP developer helper — zero monthly lead/send + daily verify counters. */
export async function resetWorkspaceUsage(ctx: Ctx): Promise<void> {
  await ctx.db.updateWorkspace(ctx.workspaceId, {
    leadsUsedThisMonth: 0,
    sendsUsedThisMonth: 0,
    verifiesUsedToday: 0,
    updatedAt: nowIso(),
  });
}

/**
 * Admin helper — force a plan without Stripe. Optional `workspaceId` targets
 * another workspace (e.g. gift Insider to a friend).
 */
export async function setWorkspacePlanDev(
  ctx: Ctx,
  planId: PlanId,
  workspaceId?: string,
): Promise<void> {
  const id = workspaceId?.trim() || ctx.workspaceId;
  const existing = await ctx.db.getWorkspace(id);
  if (!existing) throw new NotFoundError("Workspace not found");
  await ctx.db.updateWorkspace(id, {
    planId,
    updatedAt: nowIso(),
  });
}

export async function createAndRunSearch(
  ctx: Ctx,
  input: CreateRunInput,
): Promise<Run> {
  const wsGate = await ctx.db.getWorkspace(ctx.workspaceId);
  // Demo data is offline sample leads — not live Find leads. Keep the Load
  // demo / tour seed path working when Search is paused or FC credits are down.
  if (wsGate && wsGate.findLeadsEnabled === false && !input.demo) {
    throw new ForbiddenError(
      "Find leads is disabled for this account. Contact support if you need it re-enabled.",
    );
  }
  // Quota + per-run cap BEFORE creating the run, so an over-limit request
  // doesn't leave a stray failed run behind and can surface a clean 402.
  const maxLeads = input.demo
    ? Math.min(Math.max(1, input.maxLeads ?? 8), 12)
    : await resolveRunLeadLimit(ctx, input.maxLeads);
  const searchInput: CreateRunInput = { ...input, maxLeads };
  const boardId = await resolveBoardId(ctx, { boardId: input.boardId });
  const searchLock = await acquireBulkLock(ctx, boardId, "search", SEARCH_LOCK_TTL_MS);
  try {

    const db = ctx.db;
    const run: Run = {
      id: newId("run"),
      workspaceId: ctx.workspaceId,
      boardId,
      niche: input.niche.trim(),
      location: input.location?.trim() || null,
      offerNotes: input.offerNotes?.trim() || null,
      senderName: input.senderName?.trim() || null,
      status: "running",
      mode: "demo",
      provider: "pending",
      leadCount: 0,
      error: null,
      createdAt: nowIso(),
      completedAt: null,
    };
    await db.createRun(run);

    try {
      const outcome = await runSearch(searchInput);

      // Cross-run dedupe: skip domains (and emails) already in this workspace.
      const prior = await db.listLeadDedupeIndex();
      const knownDomains = new Set(
        prior
          .map((l) => importDomainKey(l.website))
          .filter((d): d is string => !!d),
      );
      const knownEmails = new Set(
        prior.flatMap((l) => l.emails.map((e) => e.toLowerCase())),
      );
      const fresh = outcome.leads.filter((l) => {
        const d = importDomainKey(l.website);
        if (d && knownDomains.has(d)) return false;
        if (l.emails.some((e) => knownEmails.has(e.toLowerCase()))) return false;
        return true;
      });
      const dropped = outcome.leads.length - fresh.length;

      const { suggestCompanyType } = await import("@/lib/company-type");
      const leads: Lead[] = fresh.map((l) => ({
        id: newId("lead"),
        workspaceId: ctx.workspaceId,
        runId: run.id,
        boardId,
        company: sanitizeCompanyName(l.company),
        website: l.website,
        emails: l.emails,
        phones: l.phones,
        contactName: sanitizeContactName(l.contactName),
        location: l.location,
        aboutBlurb: l.aboutBlurb,
        companyType: suggestCompanyType(
          l.company,
          l.aboutBlurb,
          l.location,
          ...(l.tags ?? []),
        ),
        country: null,
        leadSource: "web",
        ownerName: null,
        emailThreadUrl: null,
        lastEmailAt: null,
        lastEmailSummary: null,
        tags: l.tags,
        fitScore: l.fitScore,
        fitReasons: l.fitReasons,
        sourceUrl: l.sourceUrl,
        status: "new",
        crmStage: "new",
        contactMethods: [],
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
        createdAt: nowIso(),
      }));
      await db.createLeads(leads);

      // Auto-draft only when Search explicitly selected an outreach profile.
      const shouldDraft = input.autoDraft === true;
      if (shouldDraft) {
        const now = nowIso();
        const wsForDraft = await db.getWorkspace(ctx.workspaceId);
        const boardForDraft = await db.getBoard(boardId);
        const boardProfile = profileFromWorkspaceJson(
          wsForDraft?.outreachProfilesJson,
          boardForDraft?.outreachProfileId,
        );
        const aiPersonalize = boardProfile
          ? Boolean(boardProfile.aiPersonalize)
          : Boolean(input.aiPersonalize);
        const drafts: Outreach[] = await mapPool(leads, 3, async (lead) => {
          const copy = boardProfile
            ? draftCopyForLead(boardProfile, lead)
            : {
                lang: outreachLangForLead(lead),
                offerNotes: input.offerNotes?.trim() || "",
                subjectTemplate: input.subjectTemplate?.trim() || "",
              };
          const draftOverrides = {
            signOff: boardProfile
              ? resolveSignature(boardProfile)
              : input.senderName?.trim() || null,
            offerNotes: copy.offerNotes,
            subjectTemplate: copy.subjectTemplate || undefined,
            forceLang: copy.lang,
            staticBody: aiPersonalize ? true : input.staticBody !== false,
            aiPersonalize,
          };
          let { subject, body } = generateDraft(lead, run, draftOverrides);
          if (aiPersonalize) {
            const varied = await personalizeDraftForLead({
              company: lead.company,
              contactName: lead.contactName,
              location: lead.location,
              aboutBlurb: lead.aboutBlurb,
              website: lead.website,
              lang: copy.lang,
              subject,
              body,
            });
            if (varied) {
              subject = varied.subject;
              body = varied.body;
            }
          }
          return {
            id: newId("out"),
            workspaceId: ctx.workspaceId,
            leadId: lead.id,
            runId: run.id,
            toEmail: lead.emails[0] ?? null,
            subject,
            body,
            status: "draft" as const,
            deliveryStatus: "unknown" as const,
            sentAt: null,
            error: null,
            createdAt: now,
            updatedAt: now,
          };
        });
        await Promise.all(drafts.map((d) => db.upsertOutreach(d)));
        await Promise.all(leads.map((l) => db.updateLead(l.id, { status: "queued" })));
      }

      // Enriched leads consume lead credits (1 credit = 1 lead — business-plan §6).
      // Demo samples are free / offline — don't burn plan or Insider counters.
      if (!input.demo) {
        await recordLeadUsage(ctx, leads.length);
      }

      const updated = await db.updateRun(run.id, {
        status: "complete",
        mode: outcome.mode,
        provider: outcome.provider,
        leadCount: leads.length,
        error:
          dropped > 0
            ? `Skipped ${dropped} duplicate domain/email already in workspace`
            : null,
        completedAt: nowIso(),
      });
      return updated ?? run;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await db.updateRun(run.id, {
        status: "failed",
        error: message,
        completedAt: nowIso(),
      });
      // Surface "no provider / use Load demo" as a clean client error, not a
      // successful 201 with an empty board wiping the previous run.
      if (err instanceof SearchUnavailableError) throw err;
      throw err instanceof Error ? err : new Error(message);
    }
  } finally {
    await searchLock.release();
  }
}

export async function clearBoard(ctx: Ctx): Promise<void> {
  await ctx.db.clearWorkspaceData();
}

export async function getRunWithLeads(
  ctx: Ctx,
  runId: string,
): Promise<{ run: Run; leads: LeadWithOutreach[] } | null> {
  const run = await ctx.db.getRun(runId);
  if (!run) return null;
  const leads = await persistCleanedLeadNames(
    ctx.db,
    await ctx.db.listLeads({ runId, columns: "card" }),
  );
  const withOutreach = await attachOutreach(ctx.db, leads, { slim: true, ctx });
  return { run, leads: withOutreach };
}

/** Leads sitting on the last in-conversation steps (contract + onboarding). */
export async function listLeadsInSteps(
  ctx: Ctx,
  boardId: string | null | undefined,
  steps: string[],
): Promise<LeadWithOutreach[]> {
  const clean = steps.filter((s) => s.trim().length > 0);
  if (clean.length === 0) return [];
  let db = ctx.db;
  const scoped = boardId && boardId !== "all" ? boardId : null;
  if (scoped) {
    const access = await resolveBoardAccess(ctx, scoped);
    if (!access) return [];
    db = access.db;
  }
  const leads = await db.listLeads({
    boardId: scoped ?? undefined,
    conversationSteps: clean,
    columns: "card",
  });
  return attachOutreach(db, leads, { slim: true, ctx });
}

/**
 * Studio board view. `boardId` null/"all" → all leads; otherwise filter.
 * Still returns the latest completed run for search-context chrome.
 */
export async function getLatestBoard(
  ctx: Ctx,
  boardId?: string | null,
  opts?: {
    includeLeads?: boolean;
    /** Cap rows returned (progressive hydrate). Omit for all. */
    leadLimit?: number;
    leadOffset?: number;
    /** Round-robin hydrate: N rows from each Pipeline/Outreach lane. */
    leadPerLane?: number;
    leadLaneOffset?: number;
    /** Background pages: skip run/summaries so paging stays cheap. */
    leadsOnly?: boolean;
  },
): Promise<{
  run: Run | null;
  leads: LeadWithOutreach[];
  /** Total leads matching the board filter (even when paged). */
  leadsTotal: number;
  /** True when more pages remain after this response. */
  leadsHasMore: boolean;
  /** DB truth for Pipeline column badges (not limited to loaded pages). */
  crmStageCounts: Record<CrmStage, number>;
  boards: BoardSummary[];
  activeBoardId: string | null;
  boardLock: BoardLock | null;
  /** Other users' recent deletions on the visible board(s) / requested board. */
  deletions: Deletion[];
}> {
  const emptyStageCounts = (): Record<CrmStage, number> => ({
    new: 0,
    contacted: 0,
    in_conversation: 0,
    closed: 0,
    not_interested: 0,
  });

  const toStageCounts = (
    byCrmStage: Record<string, number>,
  ): Record<CrmStage, number> => {
    const next = emptyStageCounts();
    for (const stage of Object.keys(next) as CrmStage[]) {
      next[stage] = Number(byCrmStage[stage] ?? 0) || 0;
    }
    return next;
  };

  const perLane =
    opts?.leadPerLane != null && opts.leadPerLane > 0
      ? Math.floor(opts.leadPerLane)
      : null;
  const laneOffset = Math.max(0, opts?.leadLaneOffset ?? 0);
  const offset = Math.max(0, opts?.leadOffset ?? 0);
  const limit = opts?.leadLimit;

  const listPagedLeads = (
    leadDb: LeadRepository,
    filter: { boardId: string } | undefined,
  ) =>
    perLane != null
      ? (() => {
          const laneFilters = LEAD_HYDRATE_LANES.map((lane) => ({
            ...filter,
            lane,
            limit: perLane,
            offset: laneOffset,
            columns: "card" as const,
          }));
          // D1: one batched round trip instead of one query per lane.
          return leadDb.listLeadsMany
            ? leadDb.listLeadsMany(laneFilters)
            : Promise.all(laneFilters.map((f) => leadDb.listLeads(f)));
        })().then((pages) => ({
          raw: uniqueById(pages.flat()),
          hasMore: pages.some((p) => p.length >= perLane),
        }))
      : leadDb
          .listLeads({
            ...filter,
            columns: "card",
            ...(limit != null ? { limit, offset } : {}),
          })
          .then((raw) => ({
            raw: uniqueById(raw),
            hasMore: false,
          }));

  // Background pages: skip chrome queries so Pipeline poll / two users
  // cannot starve the hydrate loop.
  if (opts?.leadsOnly) {
    const active = boardId && boardId !== "all" ? boardId : null;
    let leadDb = ctx.db;
    if (active) {
      const access = await resolveBoardAccess(ctx, active);
      if (access) leadDb = access.db;
    }
    const filter = active ? { boardId: active } : undefined;
    const [leadsTotal, listed] = await Promise.all([
      leadDb.countLeads(filter),
      listPagedLeads(leadDb, filter),
    ]);
    const leadsHasMore =
      perLane != null
        ? listed.hasMore
        : limit != null
          ? offset + listed.raw.length < leadsTotal
          : false;
    return {
      run: null,
      leads: await attachOutreach(leadDb, listed.raw, { slim: true, ctx }),
      leadsTotal,
      leadsHasMore,
      crmStageCounts: emptyStageCounts(),
      boards: [],
      activeBoardId: active,
      boardLock: null,
      deletions: [],
    };
  }

  // Summaries (sidebar) run alongside the lead queries instead of before them.
  const boardsP = ensureDefaultBoard(ctx).then(() => listBoardSummaries(ctx));
  boardsP.catch(() => undefined);

  // Resolve by id so a collaborator never lists their empty workspace when
  // someone else holds the lock (summaries must not gate the lead query).
  let leadDb = ctx.db;
  let active: string | null = null;
  if (boardId && boardId !== "all") {
    const access = await resolveBoardAccess(ctx, boardId);
    if (access) {
      active = boardId;
      leadDb = access.db;
    }
  }
  // Same rule as getBoardLockStatus, without re-resolving access.
  const boardLockP: Promise<BoardLock | null> = active
    ? ctx.db
        .getBoardLock(active)
        .then((lock) =>
          !lock || (ctx.userId && lock.userId === ctx.userId) ? null : lock,
        )
    : Promise.resolve(null);
  boardLockP.catch(() => undefined);
  // Board you're on deleted by someone else → its tombstone (only that row
  // when you no longer have access). Otherwise lead/board-clear tombstones
  // for the visible board(s), so an open drawer can say who deleted it.
  const requested = boardId && boardId !== "all" ? boardId : null;
  const deletionsP: Promise<Deletion[]> = (
    requested && !active
      ? listRecentDeletions(ctx, { entityIds: [requested] }).then((rows) =>
          rows.filter((d) => d.entityType === "board" && d.entityId === requested),
        )
      : active
        ? listRecentDeletions(ctx, { boardIds: [active] })
        : boardsP.then((bs) =>
            listRecentDeletions(ctx, { boardIds: bs.map((b) => b.id) }),
          )
  ).catch(() => []);

  const includeLeads = opts?.includeLeads !== false;
  const filter = active ? { boardId: active } : undefined;

  if (!includeLeads) {
    const [leadsTotal, summary, boards, boardLock] = await Promise.all([
      leadDb.countLeads(filter),
      leadDb.summarizeLeads(filter),
      boardsP,
      boardLockP,
    ]);
    return {
      run: null,
      leads: [],
      leadsTotal,
      leadsHasMore: false,
      crmStageCounts: toStageCounts(summary.byCrmStage),
      boards,
      activeBoardId: active,
      boardLock,
      deletions: await deletionsP,
    };
  }

  // Same fallback order as before, but the three lookups run concurrently.
  const runP = Promise.all([
    active
      ? leadDb.getLatestRun({ boardId: active, status: "complete" })
      : Promise.resolve(null),
    leadDb.getLatestRun({ status: "complete" }),
    leadDb.getLatestRun(),
  ]).then(([a, b, c]) => a ?? b ?? c ?? null);

  const listedWithOutreachP = listPagedLeads(leadDb, filter).then(
    async (listed) => ({
      listed,
      leads: await attachOutreach(leadDb, listed.raw, { slim: true, ctx }),
    }),
  );

  const [run, leadsTotal, summary, { listed, leads }, boards, boardLock] =
    await Promise.all([
      runP,
      leadDb.countLeads(filter),
      leadDb.summarizeLeads(filter),
      listedWithOutreachP,
      boardsP,
      boardLockP,
    ]);
  const leadsHasMore =
    perLane != null
      ? listed.hasMore
      : limit != null
        ? offset + listed.raw.length < leadsTotal
        : false;
  return {
    run,
    // Card list: no blurb/notes/body/journal text — drawer GET on open.
    // Subject stays for the Outreach send list.
    leads,
    leadsTotal,
    leadsHasMore,
    crmStageCounts: toStageCounts(summary.byCrmStage),
    boards,
    activeBoardId: active,
    boardLock,
    deletions: await deletionsP,
  };
}

export async function getDashboardStats(
  ctx: Ctx,
  boardId?: string | null,
): Promise<DashboardStats> {
  await ensureDefaultBoard(ctx);
  const boards = await listBoardSummaries(ctx);
  const active =
    boardId && boardId !== "all" && boards.some((b) => b.id === boardId)
      ? boardId
      : null;

  const filter = active ? { boardId: active } : undefined;
  const [leadSummary, outreachSummary, runs, funnel, mailboxRows] =
    await Promise.all([
      ctx.db.summarizeLeads(filter),
      ctx.db.summarizeOutreach(active),
      ctx.db.listRuns(),
      ctx.db.summarizeFunnel(active),
      ctx.db.listWorkspaceMailboxes(),
    ]);
  const day = (await import("@/lib/email/mailbox-pool")).madridDay();
  const { effectiveCap } = await import("@/lib/email/mailbox-pool");
  const counts = await ctx.db.mailboxSendCounts(
    day,
    mailboxRows.map((m) => m.id),
  );
  const mailboxHealth = mailboxRows.map((m) => ({
    id: m.id,
    profileId: m.profileId,
    fromEmail: m.fromEmail,
    kind: m.kind,
    sentToday: counts[m.id] ?? 0,
    effectiveCap: effectiveCap(m, day).cap,
    consecutiveErrors: m.consecutiveErrors ?? 0,
    pausedUntil: m.pausedUntil ?? null,
    lastError: m.lastError ?? null,
    lastSentAt: m.lastSentAt,
    enabled: m.enabled,
  }));

  const byCrmStage: Record<CrmStage, number> = {
    new: 0,
    contacted: 0,
    in_conversation: 0,
    closed: 0,
    not_interested: 0,
  };
  for (const [k, n] of Object.entries(leadSummary.byCrmStage)) {
    const stage = normalizeCrmStage(k);
    byCrmStage[stage] = (byCrmStage[stage] ?? 0) + n;
  }

  const engagement = await boardEngagementStats(ctx, active);
  const deliverability = await boardDeliverabilityStats(ctx, active);

  return {
    totalLeads: leadSummary.total,
    byCrmStage,
    byStatus: leadSummary.byStatus,
    sentCount: outreachSummary.sentCount,
    draftedCount: outreachSummary.draftedCount,
    boards,
    recentRuns: runs.slice(0, 8),
    avgFitScore: leadSummary.avgFitScore,
    activeBoardId: active,
    funnel,
    mailboxHealth,
    ...engagement,
    delivered: deliverability.delivered,
    bounced: deliverability.bounced,
    deferred: deliverability.deferred,
    complained: deliverability.complained,
    deliveryRate: deliverability.deliveryRate,
  };
}

async function attachOutreach(
  db: LeadRepository,
  leads: Lead[],
  opts?: { slim?: boolean; ctx?: Ctx },
): Promise<LeadWithOutreach[]> {
  const rows = await db.listOutreachByLeadIds(
    leads.map((l) => l.id),
    opts?.slim ? { omitBody: true } : undefined,
  );
  const byLead = pickCurrentOutreachFromMap(rows);
  const firstSent = new Map<string, string>();
  const repliedOutreach = new Map<string, string>();
  for (const row of rows) {
    const sent = row.sentAt?.trim();
    if (sent && (row.status === "sent" || row.status === "sending")) {
      const prev = firstSent.get(row.leadId);
      if (!prev || sent < prev) firstSent.set(row.leadId, sent);
    }
    if (row.deliveryStatus === "replied") {
      const stamp = row.updatedAt || row.sentAt || "";
      const prev = repliedOutreach.get(row.leadId);
      if (stamp && (!prev || stamp > prev)) repliedOutreach.set(row.leadId, stamp);
    }
  }
  const seen =
    opts?.ctx?.userId && leads.length > 0
      ? await db.listLeadNoteSeen(
          opts.ctx.userId,
          leads.map((l) => l.id),
        )
      : {};
  const viewer = {
    userId: opts?.ctx?.userId ?? null,
    userName: opts?.ctx?.userName ?? null,
  };
  const withSeen = (raw: Lead): Lead => {
    let reply = raw.lastReplyAt?.slice(0, 10) || null;
    for (const fu of raw.followUps ?? []) {
      if (!/^reply received\b/i.test(fu.note ?? "") && !/^re:\s/i.test(fu.note ?? "")) {
        continue;
      }
      const day = fu.date?.slice(0, 10);
      if (day && (!reply || day > reply)) reply = day;
    }
    if (!reply && repliedOutreach.has(raw.id)) {
      reply = raw.lastEmailAt?.slice(0, 10) || repliedOutreach.get(raw.id)?.slice(0, 10) || null;
    }
    const l: Lead = {
      ...raw,
      firstOutreachSentAt: firstSent.get(raw.id) ?? raw.firstOutreachSentAt ?? null,
      lastReplyAt: reply,
    };
    if (!opts?.ctx?.userId) return l;
    const lastSeenAt = seen[l.id] ?? null;
    return {
      ...l,
      notesLastSeenAt: lastSeenAt,
      unseenNote: leadHasUnseenNote(l.followUps, lastSeenAt, viewer),
    };
  };
  return leads.map((raw) => {
    const l = withSeen(raw);
    const outreach = byLead.get(l.id) ?? null;
    if (!opts?.slim) {
      return { ...l, outreach, detailLoaded: true };
    }
    // Card rows: drop the email body and fields the boards don't paint.
    // Subject stays — the Outreach send list shows it on each email row.
    return {
      ...l,
      aboutBlurb: null,
      notes: null,
      tags: l.tags ?? [],
      fitReasons: [],
      sourceUrl: "",
      emailThreadUrl: null,
      lastEmailSummary: null,
      followUps: slimFollowUpsForList(l.followUps ?? []),
      outreach: outreach
        ? {
            ...outreach,
            body: "",
            error: outreach.status === "failed" ? outreach.error : null,
          }
        : null,
      detailLoaded: false,
    };
  });
}

/** Resolve a lead in the caller's workspace or on a shared board. */
async function findLeadAccess(
  ctx: Ctx,
  leadId: string,
): Promise<{
  lead: Lead;
  db: LeadRepository;
  workspaceId: string;
  access: BoardMemberRole;
} | null> {
  const owned = await ctx.db.getLead(leadId);
  if (owned) {
    return {
      lead: owned,
      db: ctx.db,
      workspaceId: owned.workspaceId || ctx.workspaceId,
      access: "owner",
    };
  }
  if (!ctx.userId) return null;
  const sharedIds = await ctx.db.listBoardIdsForMember(ctx.userId);
  for (const bid of sharedIds) {
    const access = await resolveBoardAccess(ctx, bid);
    if (!access) continue;
    const found = await access.db.getLead(leadId);
    if (found) {
      return {
        lead: found,
        db: access.db,
        workspaceId: access.board.workspaceId,
        access: access.access,
      };
    }
  }
  return null;
}

/** Full lead + outreach for drawer / edit (not the slim board list). */
export async function getLeadWithOutreach(
  ctx: Ctx,
  leadId: string,
): Promise<LeadWithOutreach | null> {
  const found = await findLeadAccess(ctx, leadId);
  if (!found) return null;
  const { lead, db } = found;
  const [cleaned] = await persistCleanedLeadNames(db, [lead]);
  const [row] = await attachOutreach(db, [cleaned ?? lead], {
    slim: false,
    ctx,
  });
  return row ?? null;
}

/** Record that this user has opened the lead and seen its notes. */
export async function markLeadNotesSeen(
  ctx: Ctx,
  leadId: string,
): Promise<LeadWithOutreach | null> {
  const found = await findLeadAccess(ctx, leadId);
  if (!found) return null;
  if (ctx.userId) {
    await found.db.setLeadNoteSeen(ctx.userId, leadId, nowIso());
  }
  return getLeadWithOutreach(ctx, leadId);
}

/** Draft (or re-draft) outreach for a lead and move it into the approval queue. */
export async function draftOutreach(
  ctx: Ctx,
  leadId: string,
  overrides?: {
    signOff?: string | null;
    offerNotes?: string | null;
    subjectTemplate?: string | null;
    staticBody?: boolean;
    aiPersonalize?: boolean;
    forceLang?: OutreachLang;
  },
): Promise<Outreach | null> {
  const leadAccess = await findLeadAccess(ctx, leadId);
  if (!leadAccess) return null;
  if (leadAccess.access !== "owner" && leadAccess.access !== "editor") return null;
  const db = leadAccess.db;
  const lead = leadAccess.lead;
  const run = await db.getRun(lead.runId);
  if (!run) return null;

  // Board-linked outreach profile wins over client offerNotes / the workspace
  // "active" profile. Draft remaining used to send whatever profile was
  // selected in the tab (e.g. LUMIA copy onto the AKADEMO board).
  const ws = await db.getWorkspace(lead.workspaceId ?? leadAccess.workspaceId);
  const boardProfileId = await profileIdForLead(db, lead);
  const boardProfile = profileFromWorkspaceJson(
    ws?.outreachProfilesJson,
    boardProfileId,
  );

  let draftOverrides: {
    signOff?: string | null;
    offerNotes?: string | null;
    subjectTemplate?: string | null;
    staticBody?: boolean;
    aiPersonalize?: boolean;
    forceLang?: OutreachLang;
  };
  let aiPersonalize: boolean;
  let draftLang: OutreachLang;

  if (boardProfile) {
    draftLang = resolveDraftLang(boardProfile, lead);
    aiPersonalize = Boolean(boardProfile.aiPersonalize);
    draftOverrides = {
      signOff: resolveSignature(boardProfile),
      offerNotes: pitchForLang(boardProfile, draftLang, lead.companyType),
      subjectTemplate:
        subjectForLang(boardProfile, draftLang, lead.companyType) || undefined,
      forceLang: draftLang,
      staticBody: true,
      aiPersonalize,
    };
  } else {
    aiPersonalize = Boolean(overrides?.aiPersonalize);
    draftLang =
      overrides?.forceLang ?? outreachLangForLead(lead);
    draftOverrides = {
      ...overrides,
      forceLang: draftLang,
      staticBody: aiPersonalize ? true : overrides?.staticBody !== false,
      aiPersonalize,
    };
  }
  let { subject, body } = generateDraft(lead, run, draftOverrides);
  if (aiPersonalize) {
    const varied = await personalizeDraftForLead({
      company: lead.company,
      contactName: lead.contactName,
      location: lead.location,
      aboutBlurb: lead.aboutBlurb,
      website: lead.website,
      lang: draftLang,
      subject,
      body,
    });
    if (varied) {
      subject = varied.subject;
      body = varied.body;
    }
  }
  const existing = await db.getOutreachByLead(leadId);
  // Never touch an in-flight send. A sent row is kept as history; a new
  // draft is inserted so the lead can be emailed again (migration 0047).
  if (existing?.status === "sending" || existing?.status === "uncertain") {
    return existing;
  }
  const now = nowIso();
  const openExisting =
    existing && existing.status !== "sent" ? existing : null;

  const outreach: Outreach = openExisting
    ? {
        ...openExisting,
        subject,
        body,
        status: "draft",
        error: null,
        toEmail: lead.emails.find((e) => e.trim())?.trim() || openExisting.toEmail,
        updatedAt: now,
      }
    : {
        id: newId("out"),
        workspaceId: lead.workspaceId ?? leadAccess.workspaceId,
        leadId,
        runId: lead.runId,
        toEmail: lead.emails[0] ?? null,
        subject,
        body,
        status: "draft",
        deliveryStatus: "unknown",
        sentAt: null,
        error: null,
        createdAt: now,
        updatedAt: now,
      };

  await db.upsertOutreach(outreach);
  await db.updateLead(leadId, { status: "queued" });
  return outreach;
}

export async function editOutreach(
  ctx: Ctx,
  outreachId: string,
  patch: { subject?: string; body?: string; toEmail?: string | null },
): Promise<Outreach | null> {
  const existing = await ctx.db.getOutreach(outreachId);
  if (!existing) return null;
  // Preserve send audit trail — never rewrite in-flight or sent mail.
  if (
    existing.status === "sent" ||
    existing.status === "sending" ||
    existing.status === "uncertain"
  ) {
    return existing;
  }

  const nextPatch: Parameters<typeof ctx.db.updateOutreach>[1] = {
    ...patch,
    updatedAt: nowIso(),
  };
  // Recovery after verify undeliverable: new To → back to draft + restore lead email.
  const newTo = patch.toEmail?.trim();
  if (newTo && (existing.status === "rejected" || !existing.toEmail)) {
    if (existing.status === "rejected") {
      nextPatch.status = "draft";
    }
    nextPatch.error = null;
    const lead = await ctx.db.getLead(existing.leadId);
    if (lead) {
      const emails = lead.emails.some((e) => e.toLowerCase() === newTo.toLowerCase())
        ? lead.emails
        : [...lead.emails, newTo];
      await ctx.db.updateLead(lead.id, {
        emails,
        status: existing.status === "rejected" ? "queued" : lead.status,
      });
    }
  }

  return ctx.db.updateOutreach(outreachId, nextPatch);
}

export async function setOutreachDecision(
  ctx: Ctx,
  outreachId: string,
  decision: "approved" | "rejected",
): Promise<Outreach | null> {
  const db = ctx.db;
  const existing = await db.getOutreach(outreachId);
  if (!existing) return null;
  // Never reopen a sent/in-flight outreach (re-send must be a new draft path).
  if (
    existing.status === "sent" ||
    existing.status === "sending" ||
    existing.status === "uncertain"
  ) {
    return existing;
  }
  // Human approve / API reject only from draft | rejected | failed | approved.
  const allowedFrom = new Set(["draft", "rejected", "failed", "approved"]);
  if (!allowedFrom.has(existing.status)) return existing;

  let restoredTo: string | null | undefined;
  if (decision === "approved" && !existing.toEmail) {
    const lead = await db.getLead(existing.leadId);
    restoredTo = lead?.emails.find((e) => e.trim())?.trim() || null;
  }
  const outreach = await db.updateOutreach(outreachId, {
    status: decision,
    error: decision === "approved" ? null : existing.error,
    ...(restoredTo ? { toEmail: restoredTo } : {}),
    updatedAt: nowIso(),
  });
  if (outreach) {
    await db.updateLead(outreach.leadId, {
      status: decision === "approved" ? "approved" : "rejected",
    });
  }
  return outreach;
}

export interface SendOutcome {
  ok: boolean;
  outreach?: Outreach;
  /** Updated journal after send (includes dated "Email sent" note). */
  followUps?: FollowUp[];
  error?: string;
  rateLimited?: boolean;
  retryAfterMs?: number;
  /**
   * True when verify hard-failed (disposable / no-reply) and we stripped the
   * address + rejected the outreach. Soft Invalid never sets this.
   */
  undeliverableRemoved?: boolean;
  /**
   * Soft verify block — address kept, outreach stays approved. Client may
   * retry with skipVerify after the user confirms.
   */
  verifyBlocked?: boolean;
  canForce?: boolean;
  verifyReason?: string | null;
  /** Shared-board viewer (or other non-editor) tried to send. */
  forbidden?: boolean;
  /** Transport that delivered (or would have, for local demo). */
  provider?: "google" | "resend" | "maileroo" | "smtp" | "demo";
}

/**
 * Send a single drafted outreach. Enforces (in order):
 *  - atomic claim draft|approved|failed → sending (prevents double-send)
 *  - a valid recipient
 *  - email verify (optional) — soft-block on Invalid, strip only hard junk
 *  - monthly send quota (metered workspaces only) — throws QuotaError → 402
 *  - rate limiting
 * Human gate is the per-lead Send click (ADR 0029) — no separate Approve step.
 */
async function findOutreachAccess(
  ctx: Ctx,
  outreachId: string,
): Promise<{
  outreach: Outreach;
  db: LeadRepository;
  workspaceId: string;
  access: BoardMemberRole;
} | null> {
  const owned = await ctx.db.getOutreach(outreachId);
  if (owned) {
    return {
      outreach: owned,
      db: ctx.db,
      workspaceId: owned.workspaceId || ctx.workspaceId,
      access: "owner",
    };
  }
  if (!ctx.userId) return null;
  const sharedIds = await ctx.db.listBoardIdsForMember(ctx.userId);
  for (const bid of sharedIds) {
    const access = await resolveBoardAccess(ctx, bid);
    if (!access) continue;
    const found = await access.db.getOutreach(outreachId);
    if (found) {
      return {
        outreach: found,
        db: access.db,
        workspaceId: access.board.workspaceId,
        access: access.access,
      };
    }
  }
  return null;
}

export async function sendApprovedOutreach(
  ctx: Ctx,
  outreachId: string,
  opts?: { skipVerify?: boolean; queue?: boolean; drain?: boolean },
): Promise<SendOutcome> {
  const access = await findOutreachAccess(ctx, outreachId);
  if (!access) return { ok: false, error: "Outreach not found" };
  if (access.access !== "owner" && access.access !== "editor") {
    return { ok: false, error: "Forbidden", forbidden: true };
  }
  if (apiKeySendBlocked(ctx)) {
    return {
      ok: false,
      error: "API keys cannot send email.",
      forbidden: true,
    };
  }
  if (!opts?.drain) {
    const lead = access.outreach
      ? await access.db.getLead(access.outreach.leadId)
      : null;
    const ws = await access.db.getWorkspace(access.workspaceId);
    const profile = profileFromWorkspaceJson(
      ws?.outreachProfilesJson,
      lead ? await profileIdForLead(access.db, lead) : null,
    );
    if (profile?.sendWindowEnabled) {
      const when = nextScheduledSendAt();
      const queued = await access.db.updateOutreach(outreachId, {
        scheduledFor: when.toISOString(),
        updatedAt: nowIso(),
      });
      return {
        ok: true,
        outreach: queued ?? access.outreach,
      };
    }
  }
  const scoped: Ctx = {
    ...ctx,
    db: access.db,
    workspaceId: access.workspaceId,
  };
  const db = scoped.db;
  const existingBefore = access.outreach;
  if (existingBefore && isAmbiguousProviderSent(existingBefore)) {
    return {
      ok: false,
      error: AMBIGUOUS_SEND_ERROR,
      outreach: existingBefore,
    };
  }
  const claimed = await db.claimOutreachForSend(outreachId);
  if (!claimed) {
    const existing = existingBefore ?? (await db.getOutreach(outreachId));
    if (!existing) return { ok: false, error: "Outreach not found" };
    if (existing.status === "sent") {
      return { ok: false, error: "Already sent", outreach: existing };
    }
    if (existing.status === "sending") {
      return { ok: false, error: "Send already in progress", outreach: existing };
    }
    if (existing.status === "uncertain") {
      return { ok: false, error: AMBIGUOUS_SEND_ERROR, outreach: existing };
    }
    return { ok: false, error: "Outreach is not ready to send" };
  }

  // Second guard against double-sends: the status claim above re-opens a
  // "sending" row after 2 min (crash recovery), which could overlap a slow
  // in-flight send. The idempotency key is held for the whole send (expires
  // after 10 min if a worker dies); once sent, status "sent" blocks re-claims.
  const sendKey = `send:${outreachId}`;
  if (!(await db.claimIdempotencyKey(sendKey, "send", 10 * 60_000))) {
    const latest = await db.getOutreach(outreachId);
    if (latest?.status === "sent") {
      return { ok: false, error: "Already sent", outreach: latest };
    }
    return { ok: false, error: "Send already in progress", outreach: latest ?? undefined };
  }
  try {
    return await sendClaimedOutreach(scoped, outreachId, claimed, opts);
  } finally {
    await db.releaseIdempotencyKey(sendKey).catch(() => undefined);
  }
}

async function sendClaimedOutreach(
  ctx: Ctx,
  outreachId: string,
  claimed: Outreach,
  opts?: { skipVerify?: boolean },
): Promise<SendOutcome> {
  const db = ctx.db;
  const releaseClaim = async (error?: string | null) => {
    await db.updateOutreach(outreachId, {
      status: "approved",
      error: error ?? null,
      updatedAt: nowIso(),
    });
  };

  const outreach = claimed;
  if (isAmbiguousProviderSent(outreach)) {
    await db.updateOutreach(outreachId, {
      status: "sending",
      error: AMBIGUOUS_SEND_ERROR,
      updatedAt: nowIso(),
    });
    return { ok: false, error: AMBIGUOUS_SEND_ERROR, outreach };
  }
  const subjectIssue = outreachSubjectIssue(outreach.subject);
  if (subjectIssue) {
    await releaseClaim(subjectIssue);
    return { ok: false, error: subjectIssue };
  }
  const leadForLang = await db.getLead(outreach.leadId);
  if (leadForLang) {
    const wsForLang = await db.getWorkspace(
      leadForLang.workspaceId ?? ctx.workspaceId,
    );
    const boardProfileId = await profileIdForLead(db, leadForLang);
    const boardProfile = profileFromWorkspaceJson(
      wsForLang?.outreachProfilesJson,
      boardProfileId,
    );
    const langIssue = outreachLangMismatchIssue(
      { subject: outreach.subject, body: outreach.body },
      leadForLang,
      { routing: boardProfile ? profileLangRouting(boardProfile) : "default" },
    );
    if (langIssue) {
      await releaseClaim(langIssue);
      return { ok: false, error: langIssue };
    }
  }
  // Prior verify hard-cleanups (or a re-added CRM email) can leave outreach.To
  // empty while the lead still has an address — heal before failing the send.
  let toEmail = outreach.toEmail?.trim() ?? "";
  if (!toEmail) {
    const lead = await db.getLead(outreach.leadId);
    toEmail = lead?.emails.find((e) => e.trim())?.trim() ?? "";
    if (!toEmail) {
      await releaseClaim("No recipient email on this lead");
      return { ok: false, error: "No recipient email on this lead" };
    }
    await db.updateOutreach(outreachId, {
      toEmail,
      error: null,
      updatedAt: nowIso(),
    });
  }

  const parsedTo = parseRecipientEmail(toEmail);
  if (!parsedTo) {
    const lead = await db.getLead(outreach.leadId);
    if (lead) {
      await db.updateLead(lead.id, { emails: sanitizeEmailList(lead.emails) });
    }
    await db.updateOutreach(outreachId, {
      status: "rejected",
      toEmail: null,
      error: "invalid_email_removed",
      updatedAt: nowIso(),
    });
    return {
      ok: false,
      undeliverableRemoved: true,
      error:
        "That address isn't a real email (needs name@example.com). We removed it from this lead.",
    };
  }
  if (parsedTo !== toEmail) {
    toEmail = parsedTo;
    await db.updateOutreach(outreachId, {
      toEmail,
      error: null,
      updatedAt: nowIso(),
    });
  }

  // List hygiene — verify at send only (not on enrich). Per-board flag (ADR 0025).
  const wsForVerify = await db.getWorkspace(ctx.workspaceId);
  const leadForVerify = await db.getLead(outreach.leadId);
  const boardForVerify = leadForVerify?.boardId
    ? ((await db.getBoard(leadForVerify.boardId)) ??
      (await ctx.db.getBoardAnywhere(leadForVerify.boardId)))
    : null;
  const verifyOn =
    !opts?.skipVerify &&
    (boardForVerify
      ? boardForVerify.emailVerifyEnabled !== false
      : wsForVerify?.emailVerifyEnabled !== false);
  if (verifyOn && wsForVerify) {
    const verifyWs = await ensureVerifyWindow(db, wsForVerify);
    const plan = getPlan(verifyWs.planId);
    const hasVerifyProvider = Boolean(env.myEmailVerifierKey());
    const cached = getCachedVerify(toEmail);
    const verifyLimit =
      verifyWs.planId === "insider"
        ? INSIDER_SHARED_POOL.verifiesPerDay
        : plan.verifiesPerDay;
    const verifyUsed =
      verifyWs.planId === "insider"
        ? (await sumInsiderSharedUsage(db)).verifies
        : verifyWs.verifiesUsedToday;
    if (hasVerifyProvider && !cached && verifyUsed >= verifyLimit) {
      await releaseClaim();
      throw new QuotaError({
        kind: "verifies",
        planId: verifyWs.planId,
        limit: verifyLimit,
        used: verifyUsed,
      });
    }

    const verified = await verifyEmail(toEmail);
    if (verified.billed) {
      await db.incrementWorkspaceUsage(ctx.workspaceId, { verifies: 1 });
    } else if (isVerifyProviderFailure(verified)) {
      // Toggle on but live check never completed — do not fail-open silently.
      clearCachedVerify(toEmail);
      const detail = verified.reason?.trim() || "unknown";
      await releaseClaim(`verify_provider_failed:${detail}`);
      const authish = /invalid api key|unauthorized|user not found/i.test(detail);
      const networkish =
        /verify_timeout|verify_network|verify_error|verify_http_/i.test(detail);
      return {
        ok: false,
        error:
          verified.provider === "heuristic"
            ? "Email verify is on but MYEMAILVERIFIER_API_KEY is not set on the server."
            : authish
              ? `MyEmailVerifier rejected the API key (${detail}). Update the Wrangler secret MYEMAILVERIFIER_API_KEY from your MEV dashboard, or turn verify off in Settings → Sending.`
              : networkish
                ? `MyEmailVerifier request failed (${detail}). Usually a timeout or network blip between our server and MEV — not your credits. Retry send, or turn verify off in Settings → Sending.`
                : `MyEmailVerifier failed (${detail}). Check credits/account at myemailverifier.com, or turn verify off in Settings → Sending.`,
      };
    }
    if (!verified.okToSend) {
      // Hard junk only — disposable / no-reply / empty. Soft Invalid keeps the
      // address (MEV false-positives on info@ + greylisted SMBs are common).
      if (verified.hardFail) {
        const lead = await db.getLead(outreach.leadId);
        const bad = toEmail.toLowerCase();
        if (lead) {
          const emails = lead.emails.filter((e) => e.toLowerCase() !== bad);
          await db.updateLead(lead.id, { emails, status: "rejected" });
        }
        await db.updateOutreach(outreachId, {
          status: "rejected",
          toEmail: null,
          error: "invalid_email_removed",
          updatedAt: nowIso(),
        });
        return {
          ok: false,
          undeliverableRemoved: true,
          error:
            "That email isn't real or can't receive mail. We removed it from this lead and took them out of Outreach — they're still under Leads without that address.",
        };
      }

      const detail = verified.reason?.trim() || "marked undeliverable";
      await releaseClaim(`verify_blocked:${detail}`);
      return {
        ok: false,
        verifyBlocked: true,
        canForce: true,
        verifyReason: verified.reason,
        error: `Verifier isn't sure ${toEmail} can receive mail (${detail}). Soft checks false-positive often — you can send anyway if you trust it.`,
      };
    }
  } else if (opts?.skipVerify) {
    // Force path — drop a soft-block cache entry so a later normal send rechecks.
    clearCachedVerify(toEmail);
  }

  let monthlySendQuota: {
    planId: ReturnType<typeof getPlan>["id"];
    limit: number;
    used: number;
  } | null = null;
  if (ctx.metered) {
    const ws = await db.getWorkspace(ctx.workspaceId);
    if (ws) {
      const fresh = await ensureUsageWindow(db, ws);
      const plan = getPlan(fresh.planId);
      // Insider = BYO sender — no platform send quota.
      if (!plan.unlimitedSends) {
        monthlySendQuota = {
          planId: fresh.planId,
          limit: plan.sendsPerMonth,
          used: fresh.sendsUsedThisMonth,
        };
      }
    }
  }

  const rate = await checkSendRate(db, outreachId);
  if (!rate.allowed) {
    await releaseClaim();
    return {
      ok: false,
      rateLimited: true,
      retryAfterMs: rate.retryAfterMs,
      error: `Rate limit reached (${rate.limit}/min). Try again shortly.`,
    };
  }

  const wsForEmail = await ensureProfileSendSettingsMigrated(ctx);
  const cleanBody = stripLegacyCompliance(outreach.body);
  const leadForProfile = await db.getLead(outreach.leadId);
  const boardProfileId = leadForProfile
    ? await profileIdForLead(db, leadForProfile)
    : null;
  const sendIdentity = wsForEmail
    ? resolveSendIdentity(wsForEmail, boardProfileId)
    : undefined;
  const boardForSend = leadForProfile?.boardId
    ? ((await db.getBoard(leadForProfile.boardId)) ??
      (await ctx.db.getBoardAnywhere(leadForProfile.boardId)))
    : null;
  const followUpSend = isBoardFollowUp(outreach);
  if (followUpSend) {
    const skip = await followUpSkipForLead(ctx, outreach, leadForProfile, boardForSend);
    if (skip) {
      await cancelFollowUpSequence(ctx, outreach.leadId);
      await releaseClaim(followUpSkipMessage(skip));
      return { ok: false, error: followUpSkipMessage(skip) };
    }
  }
  const capBlock = await dailyCapBlock(ctx, {
    board: boardForSend,
    profileId: boardProfileId,
    followUpSend,
  });
  if (capBlock) {
    await releaseClaim(capBlock);
    return { ok: false, error: capBlock };
  }
  const parent = followUpSend
    ? await firstSentOutreach(db, outreach.leadId)
    : null;
  const thread = parent
    ? followUpThreadHeaders(parent)
    : {
        inReplyTo: outreach.inReplyTo ?? null,
        references: outreach.referencesHeader ?? null,
      };
  const rfcId = rfcMessageIdForSend({
    outreachId,
    fromEmail: sendIdentity?.fromEmail ?? null,
  });
  const sendSubject =
    followUpSend && parent
      ? followUpSubject(parent.subject)
      : outreach.subject;
  const sendInput = {
    to: toEmail,
    subject: sendSubject,
    body: cleanBody,
    signatureUtm: followUpSend
      ? null
      : await boardSignatureUtm(db, leadForProfile),
    tags: [
      { name: "hermes_ws", value: ctx.workspaceId.slice(0, 256) },
      { name: "hermes_outreach", value: outreachId.slice(0, 256) },
      // Back-compat for in-flight sends / older webhook configs
      { name: "leadify_ws", value: ctx.workspaceId.slice(0, 256) },
      { name: "leadify_outreach", value: outreachId.slice(0, 256) },
    ],
    tracking: followUpSend
      ? false
      : await boardOpenTrackingEnabled(db, leadForProfile),
    followUp: followUpSend,
    headers: {
      "Message-ID": rfcId,
      ...(thread.inReplyTo ? { "In-Reply-To": thread.inReplyTo } : {}),
      ...(thread.references ? { References: thread.references } : {}),
    },
  };

  // Mailbox pool (SMTP, rotation + daily caps). When a profile has one, cold
  // sends never touch Resend — no fallback.
  const poolProfile = await sendProfileFor(ctx, boardProfileId);
  const reservation = await reserveMailboxForSend(
    ctx,
    poolProfile.profileId,
    outreach.leadId,
  );
  if (reservation.pool && !reservation.ok) {
    await releaseClaim(reservation.error);
    return { ok: false, error: reservation.error };
  }
  const poolMailbox = reservation.pool && reservation.ok ? reservation : null;
  // Resend (pool member or no pool) still uses the monthly plan meter.
  // SMTP pool sends are BYO and skip it. No automatic fallback.
  if (
    monthlySendQuota &&
    monthlySendQuota.used >= monthlySendQuota.limit &&
    !skipMonthlySendMeter(poolMailbox?.mailbox)
  ) {
    if (poolMailbox) {
      await db
        .releaseMailboxSend(poolMailbox.mailbox.id, poolMailbox.day)
        .catch(() => undefined);
    }
    await releaseClaim();
    throw new QuotaError({
      kind: "sends",
      planId: monthlySendQuota.planId,
      limit: monthlySendQuota.limit,
      used: monthlySendQuota.used,
    });
  }
  let poolMaybeDelivered = false;
  let slotHeld = Boolean(poolMailbox);
  const releaseSlotIfSafe = async () => {
    if (!poolMailbox || !slotHeld || poolMaybeDelivered) return;
    slotHeld = false;
    await db
      .releaseMailboxSend(poolMailbox.mailbox.id, poolMailbox.day)
      .catch(() => undefined);
  };
  const useSmtp =
    poolMailbox &&
    mailboxKind(poolMailbox.mailbox.kind) === "smtp" &&
    poolMailbox.creds;
  let result: Awaited<ReturnType<typeof sendEmail>> & { maybeDelivered?: boolean };
  try {
    result = useSmtp && poolMailbox
      ? await sendViaMailbox(
          sendInput,
          poolMailbox.creds!,
          poolProfile.replyTo || env.replyTo() || null,
        ).then((r) => {
          poolMaybeDelivered = Boolean(r.maybeDelivered);
          return r;
        })
      : await sendEmail(sendInput, sendIdentity);
  } catch (err) {
    await releaseSlotIfSafe();
    await releaseClaim(err instanceof Error ? err.message : "Send failed");
    throw err;
  }
  if (poolMailbox && !result.ok && !poolMaybeDelivered) {
    await releaseSlotIfSafe();
  }
  if (poolMailbox) {
    await recordMailboxSendResult(
      ctx,
      poolMailbox.mailbox.id,
      Boolean(result.ok),
      result.ok ? null : result.error,
    ).catch(() => undefined);
  }

  // Production (metered): never treat demo/no-transport as a real send.
  if (result.ok && result.provider === "demo" && ctx.metered) {
    const msg =
      "No email transport configured. Add Resend, Maileroo, or SMTP in Settings → Easy.";
    await releaseSlotIfSafe();
    const updated = await db.updateOutreach(outreachId, {
      status: "failed",
      error: msg,
      updatedAt: nowIso(),
    });
    return {
      ok: false,
      outreach: updated ?? undefined,
      error: msg,
      provider: "demo",
    };
  }

  if (result.ok) {
    const updated = await db.updateOutreach(outreachId, {
      status: "sent",
      deliveryStatus: "sent",
      sentAt: nowIso(),
      error: null,
      ...(poolMailbox
        ? {
            mailboxId: poolMailbox.mailbox.id,
            mailboxEmail: poolMailbox.mailbox.fromEmail,
          }
        : {}),
      scheduledFor: null,
      messageId: result.id ?? outreach.messageId ?? null,
      rfcMessageId:
        result.provider === "smtp" && result.id
          ? result.id
          : rfcId,
      subject: sendSubject,
      inReplyTo: thread.inReplyTo,
      referencesHeader: thread.references,
      updatedAt: nowIso(),
    });
    const lead = leadForProfile ?? (await db.getLead(outreach.leadId));
    const crmPatch: Partial<Lead> = { status: "sent" };
    if (lead) {
      const attr = firstContactAttribution(
        ctx,
        lead,
        lead.crmStage === "new" ? "contacted" : lead.crmStage,
      );
      const actor =
        attr?.contactedByName?.trim() ||
        lead.contactedByName?.trim() ||
        ctx.userName?.trim() ||
        ctx.userEmail?.trim() ||
        null;
      const sentAtIso = nowIso();
      Object.assign(
        crmPatch,
        crmFieldsAfterEmailSent(lead, {
          toEmail,
          subject: outreach.subject,
          sentAtIso,
          actorName: actor,
        }),
      );
      Object.assign(
        crmPatch,
        emailThreadPatchForEvent(lead, {
          kind: "sent",
          at: sentAtIso,
          detail: outreach.subject,
          appUrl: env.appUrl(),
        }) ?? {},
      );
      if (attr) Object.assign(crmPatch, attr);
    }
    await db.updateLead(outreach.leadId, crmPatch);
    await advanceLeadContactedStep(ctx, outreach.leadId, "sent").catch((err) =>
      console.error("[contacted-step] send advance failed", err),
    );
    if (!skipMonthlySendMeter(poolMailbox?.mailbox)) {
      await db.incrementWorkspaceUsage(ctx.workspaceId, { sends: 1 });
    }
    if ((outreach.sequenceStep ?? 0) === 0) {
      await enqueueBoardFollowUp(ctx, updated ?? outreach, lead).catch((err) =>
        console.error("[board-follow-up] enqueue failed", err),
      );
      await enqueueFollowUpDrafts(ctx, updated ?? outreach, lead).catch((err) =>
        console.error("[follow-up-sequence] enqueue failed", err),
      );
    }
    return {
      ok: true,
      outreach: updated ?? undefined,
      followUps: crmPatch.followUps,
      provider: result.provider,
    };
  }

  // Ambiguous SMTP delivery: persist uncertain so claimOutreachForSend cannot
  // auto-retry and double-send. The daily slot stays consumed.
  if (poolMaybeDelivered || result.maybeDelivered) {
    const updated = await db.updateOutreach(outreachId, {
      status: "uncertain",
      error: AMBIGUOUS_SEND_ERROR,
      updatedAt: nowIso(),
    });
    return {
      ok: false,
      outreach: updated ?? undefined,
      error: AMBIGUOUS_SEND_ERROR,
      provider: result.provider,
    };
  }

  // Transport error — mark failed so Email Status is honest; Send retries.
  const updated = await db.updateOutreach(outreachId, {
    status: "failed",
    error: result.error ?? "Unknown send error",
    updatedAt: nowIso(),
  });
  if (updated) {
    await db.updateLead(outreach.leadId, { status: "failed" });
  }
  return {
    ok: false,
    outreach: updated ?? undefined,
    error: result.error,
    provider: result.provider,
  };
}

/**
 * Send a one-off test message to verify workspace transport (Settings).
 * Explicit user action — not outreach, so no approved-outreach gate.
 * Does not consume monthly send quota; still uses the send rate window.
 */
export type TestSendRequest = {
  boardId?: string | null;
  profileId?: string | null;
};

export type PreparedTestSend =
  | {
      ok: true;
      to: string;
      boardId: string | null;
      profileId: string;
      provider: "resend" | "maileroo" | "smtp";
      fromName: string | null;
      fromEmail: string | null;
      replyTo: string | null;
      subject: string;
      body: string;
    }
  | { ok: false; error: string };

/**
 * Resolve the board/profile Test Send will use, including pitch + provider.
 * Does not send. Used by sendTestEmail and unit tests.
 */
export async function prepareTestSend(
  ctx: Ctx,
  toRaw: string,
  req: TestSendRequest = {},
): Promise<PreparedTestSend> {
  if (apiKeySendBlocked(ctx)) {
    return { ok: false, error: "API keys cannot send email." };
  }
  const to = parseRecipientEmail(toRaw);
  if (!to) {
    return { ok: false, error: "Enter a valid email address" };
  }

  const ws = await ensureProfileSendSettingsMigrated(ctx);
  const boards = await ctx.db.listBoards();
  const target = resolveTestSendTarget({
    boards,
    knownProfileIds: profileIdsFromJson(ws?.outreachProfilesJson),
    boardId: req.boardId,
    profileId: req.profileId,
  });
  if (!target.ok) return target;

  const testPool = await sendProfileFor(ctx, target.profileId);
  if (
    testPool.profileId &&
    (await ctx.db.listMailboxes(testPool.profileId)).length > 0
  ) {
    return {
      ok: false,
      error:
        "This profile sends through its mailbox pool. Use the Test button on a mailbox in Settings → Sending → Mailbox pool.",
    };
  }

  const resolved = ws
    ? resolveProfileSendSettings(ws, target.profileId)
    : null;
  const rendered = renderTestPitchFromWorkspaceJson(
    ws?.outreachProfilesJson,
    target.profileId,
    ctx.workspaceId,
  );
  return {
    ok: true,
    to,
    boardId: target.boardId,
    profileId: target.profileId,
    provider: resolved?.settings.easyEmailProvider ?? "resend",
    fromName: resolved?.settings.fromName ?? null,
    fromEmail: resolved?.settings.fromEmail ?? null,
    replyTo: resolved?.settings.replyTo ?? null,
    subject: rendered.subject,
    body: rendered.body,
  };
}

export async function sendTestEmail(
  ctx: Ctx,
  toRaw: string,
  req: TestSendRequest = {},
): Promise<{
  ok: boolean;
  provider?: "google" | "resend" | "maileroo" | "smtp" | "demo";
  error?: string;
  demo?: boolean;
}> {
  const prepared = await prepareTestSend(ctx, toRaw, req);
  if (!prepared.ok) return prepared;

  const rate = await checkSendRate(ctx.db);
  if (!rate.allowed) {
    return {
      ok: false,
      error: `Rate limit reached (${rate.limit}/min). Try again shortly.`,
    };
  }

  const ws = await ensureProfileSendSettingsMigrated(ctx);
  const sendIdentity = ws
    ? resolveSendIdentity(ws, prepared.profileId)
    : undefined;
  const result = await sendEmail(
    {
      to: prepared.to,
      subject: prepared.subject,
      body: prepared.body,
      tags: [
        { name: "hermes_ws", value: ctx.workspaceId.slice(0, 256) },
        { name: "hermes_test", value: "1" },
      ],
    },
    sendIdentity,
  );

  if (result.ok && result.provider === "demo") {
    if (ctx.metered) {
      return {
        ok: false,
        provider: "demo",
        error:
          "No email transport configured. Add Resend, Maileroo, or SMTP in Settings → Easy.",
      };
    }
    return {
      ok: true,
      provider: "demo",
      demo: true,
    };
  }

  if (!result.ok) {
    return {
      ok: false,
      provider: result.provider,
      error: result.error ?? "Send failed",
    };
  }

  return { ok: true, provider: result.provider };
}

/**
 * Import dedupe key — company name only.
 * Domain/email matching uses `@/lib/import-dedupe` (directory hosts skipped).
 */
function companyKey(name: string | null | undefined): string | null {
  if (!name) return null;
  const trimmed = name.trim();
  if (!trimmed || /^unknown company$/i.test(trimmed)) return null;
  const key = trimmed
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, "");
  return key.length >= 2 ? key : null;
}

/** Rank delivery outcomes so webhooks don't clobber a stronger signal. */
function deliveryRank(s: DeliveryStatus): number {
  switch (s) {
    case "replied":
      return 4;
    case "bounced":
      return 3;
    case "delivered":
      return 2;
    case "deferred":
    case "sent":
      return 1;
    default:
      return 0;
  }
}

/** Decode leftover `%20` prefixes / encoded spaces so bounce matching is exact. */
function normalizeBounceAddr(raw: string | null | undefined): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return "";
  let decoded = trimmed;
  try {
    decoded = decodeURIComponent(trimmed);
  } catch {
    decoded = trimmed.replace(/%20/gi, " ");
  }
  return decoded.trim().toLowerCase();
}

function emailsWithoutBounced(emails: string[], bouncedAddr: string): string[] {
  if (bouncedAddr) {
    const next = emails.filter((e) => normalizeBounceAddr(e) !== bouncedAddr);
    if (next.length !== emails.length) return next;
  }
  // Unknown recipient + a single leftover address: that address is the bounce.
  if (emails.length === 1) return [];
  return emails;
}

/** Manual delivery outcome stub (bounce / reply). Webhooks call the same path. */
export async function setOutreachDeliveryStatus(
  ctx: Ctx,
  outreachId: string,
  deliveryStatus: DeliveryStatus,
  opts?: { reason?: string | null; at?: string },
): Promise<Outreach | null> {
  const existing = await ctx.db.getOutreach(outreachId);
  if (!existing) return null;
  const prev = existing.deliveryStatus ?? "unknown";
  // Don't let "delivered" overwrite bounce/reply.
  if (deliveryRank(deliveryStatus) < deliveryRank(prev)) {
    return existing;
  }

  const at = opts?.at ?? nowIso();
  const reason = opts?.reason?.trim() || null;
  const outreachPatch: Partial<Outreach> = {};
  if (deliveryStatus !== prev) {
    outreachPatch.deliveryStatus = deliveryStatus;
    outreachPatch.updatedAt = at;
  }
  if (deliveryStatus === "delivered" && !existing.deliveredAt) {
    outreachPatch.deliveredAt = at;
    outreachPatch.updatedAt = at;
  }
  if (deliveryStatus === "deferred") {
    outreachPatch.deferredAt = at;
    if (reason) outreachPatch.deferredReason = reason;
    outreachPatch.updatedAt = at;
  }
  if (deliveryStatus === "bounced" && reason) {
    outreachPatch.bounceReason = reason;
    outreachPatch.updatedAt = at;
  }

  // Bounce: address never landed — drop it, undo Contacted. Not a follow-up.
  // Idempotent: already-bounced rows from before strip-on-bounce still get cleaned.
  if (deliveryStatus === "bounced") {
    const firstBounce = prev !== "bounced";
    const lead = await ctx.db.getLead(existing.leadId);
    if (lead) {
      const patch: Partial<Lead> = {};
      const bouncedAddr = normalizeBounceAddr(existing.toEmail);
      const nextEmails = emailsWithoutBounced(lead.emails, bouncedAddr);
      if (nextEmails.join("\0") !== lead.emails.join("\0")) {
        patch.emails = nextEmails;
      }
      const nextTo = nextEmails.find((e) => e.trim())?.trim() ?? null;
      const currentTo = existing.toEmail?.trim() || null;
      if (currentTo !== nextTo) {
        outreachPatch.toEmail = nextTo;
        outreachPatch.updatedAt = nowIso();
      }
      const methods = lead.contactMethods ?? [];
      const withoutEmail = methods.filter((m) => m !== "email");
      if (withoutEmail.length !== methods.length) {
        patch.contactMethods = withoutEmail;
      }
      // Send path moves new → contacted; bounce means that contact didn't happen.
      if (firstBounce && lead.crmStage === "contacted" && withoutEmail.length === 0) {
        patch.crmStage = "new";
      }
      const withoutBounceNotes = (lead.followUps ?? []).filter(
        (f) => !f.note.trim().toLowerCase().startsWith("email bounced"),
      );
      if (withoutBounceNotes.length !== (lead.followUps ?? []).length) {
        patch.followUps = withoutBounceNotes;
      }
      if (Object.keys(patch).length > 0) {
        await ctx.db.updateLead(existing.leadId, patch);
      }
    }
    await cancelFollowUpSequence(ctx, existing.leadId);
  }

  let outreach: Outreach | null = existing;
  if (Object.keys(outreachPatch).length > 0) {
    outreach = await ctx.db.updateOutreach(outreachId, outreachPatch);
    if (!outreach) return null;
  }

  // Reply webhook / manual: park lead in In Conversation (Pipeline highlights these).
  if (deliveryStatus === "replied") {
    await markBoardReplyInbound(ctx, outreachId);
    const lead = await ctx.db.getLead(outreach.leadId);
    if (
      lead &&
      lead.crmStage !== "closed" &&
      lead.crmStage !== "not_interested"
    ) {
      const patch: Partial<Lead> = {};
      if (lead.crmStage !== "in_conversation") {
        patch.crmStage = "in_conversation";
      }
      if (!lead.contactMethods.includes("email")) {
        patch.contactMethods = [...lead.contactMethods, "email"];
      }
      const today = nowIso().slice(0, 10);
      const existingFu = lead.followUps ?? [];
      const hasReplyNote = existingFu.some(
        (f) => f.note.trim().toLowerCase() === "reply received" && f.date === today,
      );
      if (!hasReplyNote) {
        patch.followUps = [
          withFollowUpAuthor(
            {
              id: newId("fu"),
              date: today,
              note: "Reply received",
              done: false,
              kind: "follow_up",
            },
            ctx.userName?.trim() || ctx.userEmail?.trim() || null,
          ),
          ...existingFu,
        ];
      }
      Object.assign(
        patch,
        conversationStepPatch(lead, patch, today),
      );
      if (Object.keys(patch).length > 0) {
        await ctx.db.updateLead(outreach.leadId, patch);
      }
    }
    await cancelFollowUpSequence(ctx, outreach.leadId);
  }

  const threadKind = emailThreadKindFromDelivery(deliveryStatus);
  if (threadKind && outreach) {
    await applyLeadEmailThreadEvent(ctx, outreach.leadId, {
      kind: threadKind,
      at,
      detail:
        threadKind === "bounced"
          ? reason
          : threadKind === "replied"
            ? outreach.subject
            : threadKind === "deferred"
              ? reason
              : null,
    });
  }

  return outreach;
}

function emailThreadKindFromDelivery(
  status: DeliveryStatus,
): EmailThreadEventKind | null {
  if (status === "replied") return "replied";
  if (status === "bounced") return "bounced";
  if (status === "delivered") return "delivered";
  if (status === "deferred") return "deferred";
  if (status === "sent") return "sent";
  return null;
}

async function applyLeadEmailThreadEvent(
  ctx: Ctx,
  leadId: string,
  event: {
    kind: EmailThreadEventKind;
    at: string;
    detail?: string | null;
  },
): Promise<void> {
  const lead = await ctx.db.getLead(leadId);
  if (!lead) return;
  const patch = emailThreadPatchForEvent(lead, {
    ...event,
    appUrl: env.appUrl(),
  });
  if (patch) await ctx.db.updateLead(leadId, patch);
}

async function boardOpenTrackingEnabled(
  db: LeadRepository,
  lead: Lead | null,
): Promise<boolean> {
  if (!lead?.boardId) return true;
  const board =
    (await db.getBoard(lead.boardId)) ??
    (await db.getBoardAnywhere(lead.boardId));
  return board?.openTrackingEnabled !== false;
}

async function boardSignatureUtm(
  db: LeadRepository,
  lead: Lead | null,
): Promise<{ websiteUrl: string; campaign: string; leadId: string } | null> {
  if (!lead?.boardId) return null;
  const board =
    (await db.getBoard(lead.boardId)) ??
    (await db.getBoardAnywhere(lead.boardId));
  if (!board?.signatureUtmEnabled) return null;
  const websiteUrl = board.signatureWebsiteUrl?.trim();
  if (!websiteUrl) return null;
  return {
    websiteUrl,
    campaign: boardCampaignSlug(board.name, board.id),
    leadId: lead.id,
  };
}

async function leadBoardUsesContactedSubstages(
  ctx: Ctx,
  boardId: string | null,
): Promise<boolean> {
  if (!boardId) return false;
  const board =
    (await ctx.db.getBoard(boardId)) ?? (await ctx.db.getBoardAnywhere(boardId));
  if (!board) return false;
  const provider = await providerForBoard(ctx, boardId);
  return boardUsesContactedSubstages({
    openTrackingAvailable: outreachTracksOpens(provider),
    openTrackingEnabled: board.openTrackingEnabled,
  });
}

/** Move a contacted lead forward. Never moves backwards. No-op off tracking boards. */
export async function advanceLeadContactedStep(
  ctx: Ctx,
  leadId: string,
  next: "sent" | "opened" | "clicked",
): Promise<void> {
  const lead = await ctx.db.getLead(leadId);
  if (!lead || lead.crmStage !== "contacted") return;
  if (!(await leadBoardUsesContactedSubstages(ctx, lead.boardId))) return;
  const advanced = advanceContactedStep(lead.contactedStep, next);
  if (!advanced) return;
  await ctx.db.updateLead(leadId, { contactedStep: advanced });
}

const contactedBackfillDone = new Set<string>();

/**
 * Fill empty Contacted substages from stored sends, real opens, and clicks.
 * Idempotent: a lead that already has a step is left alone, so a manual drag wins.
 */
export async function backfillContactedSteps(
  db: Ctx["db"],
  workspaceId: string,
): Promise<number> {
  if (contactedBackfillDone.has(workspaceId)) return 0;
  const ctx: Ctx = {
    db,
    workspaceId,
    metered: false,
    userId: null,
    userEmail: null,
    userName: null,
    scopeToWorkspace: () => db,
  };
  const boards = await db.listBoards();
  const tracking = new Set<string>();
  for (const board of boards) {
    if (await leadBoardUsesContactedSubstages(ctx, board.id)) tracking.add(board.id);
  }
  // Leave the workspace unmarked when no board tracks yet, so turning
  // Maileroo tracking on later still fills empty contacted steps.
  if (tracking.size === 0) return 0;
  const leads = (await db.listLeads()).filter(
    (lead) =>
      lead.crmStage === "contacted" &&
      !lead.contactedStep &&
      lead.boardId &&
      tracking.has(lead.boardId),
  );
  if (leads.length === 0) {
    contactedBackfillDone.add(workspaceId);
    return 0;
  }
  const rows = await db.listOutreachByLeadIds(leads.map((lead) => lead.id));
  const byLead = new Map<string, typeof rows>();
  for (const row of rows) {
    const list = byLead.get(row.leadId) ?? [];
    list.push(row);
    byLead.set(row.leadId, list);
  }
  let updated = 0;
  for (const lead of leads) {
    const step = contactedStepFromOutreach(byLead.get(lead.id) ?? []);
    await db.updateLead(lead.id, { contactedStep: step });
    updated += 1;
  }
  contactedBackfillDone.add(workspaceId);
  return updated;
}

async function providerForBoard(
  ctx: Ctx,
  boardId: string | null,
): Promise<string | null> {
  const ws = await ctx.db.getWorkspace(ctx.workspaceId);
  if (!ws) return null;
  let profileId: string | null = null;
  if (boardId) {
    const board =
      (await ctx.db.getBoard(boardId)) ??
      (await ctx.db.getBoardAnywhere(boardId));
    profileId = board?.outreachProfileId?.trim() || null;
  }
  const { settings } = resolveProfileSendSettings(ws, profileId);
  return settings.easyEmailProvider;
}

export async function boardEngagementStats(
  ctx: Ctx,
  boardId: string | null,
): Promise<ReturnType<typeof computeEngagementStats>> {
  const provider = await providerForBoard(ctx, boardId);
  const trackingAvailable = outreachTracksOpens(provider);
  const leads = await ctx.db.listLeads(boardId ? { boardId } : undefined);
  const rows = await ctx.db.listOutreachByLeadIds(leads.map((l) => l.id));
  return computeEngagementStats(rows, trackingAvailable);
}

export async function boardDeliverabilityStats(
  ctx: Ctx,
  boardId: string | null,
): Promise<ReturnType<typeof computeDeliverabilityStats>> {
  const leads = await ctx.db.listLeads(boardId ? { boardId } : undefined);
  const rows = await ctx.db.listOutreachByLeadIds(leads.map((l) => l.id));
  return computeDeliverabilityStats(rows);
}

/**
 * Apply one Maileroo webhook event to an outreach row.
 * Duplicate `eventId`s are ignored so retries do not double-count opens/clicks.
 */
export async function applyMailerooOutreachEvent(
  ctx: Ctx,
  outreachId: string,
  mapped: MailerooMappedEvent,
  opts: {
    eventId: string;
    eventType: string;
    at: string;
    ip?: string | null;
    userAgent?: string | null;
    reason?: string | null;
    rfcMessageId?: string | null;
  },
): Promise<{ outreach: Outreach | null; duplicate: boolean }> {
  const existing = await ctx.db.getOutreach(outreachId);
  if (!existing) return { outreach: null, duplicate: false };
  const rfc = opts.rfcMessageId?.trim();
  if (rfc && rfc.includes("@") && existing.rfcMessageId !== rfc) {
    await ctx.db.updateOutreach(outreachId, {
      rfcMessageId: rfc.startsWith("<") ? rfc : `<${rfc}>`,
      updatedAt: opts.at,
    });
    const drafts = await ctx.db.listOpenSequenceDrafts(existing.leadId);
    const thread = followUpThreadHeaders({
      rfcMessageId: rfc,
      messageId: existing.messageId,
      referencesHeader: existing.referencesHeader,
    });
    for (const draft of drafts) {
      await ctx.db.updateOutreach(draft.id, {
        inReplyTo: thread.inReplyTo,
        referencesHeader: thread.references,
        updatedAt: opts.at,
      });
    }
  }

  const claimed = await ctx.db.claimWebhookEvent(
    opts.eventId,
    outreachId,
    opts.eventType,
    opts.at,
  );
  if (!claimed) return { outreach: existing, duplicate: true };

  if (mapped.kind === "complaint") {
    const outreach = await ctx.db.updateOutreach(outreachId, {
      complainedAt: existing.complainedAt ?? opts.at,
      updatedAt: opts.at,
    });
    if (outreach) {
      await applyLeadEmailThreadEvent(ctx, outreach.leadId, {
        kind: "complained",
        at: opts.at,
      });
    }
    return { outreach, duplicate: false };
  }

  if (mapped.kind === "delivery") {
    const outreach = await setOutreachDeliveryStatus(
      ctx,
      outreachId,
      mapped.delivery,
      { reason: opts.reason, at: opts.at },
    );
    return { outreach, duplicate: false };
  }

  const at = opts.at;
  const patch: Partial<Outreach> = { updatedAt: at };
  if (mapped.kind === "open") {
    patch.openCount = (existing.openCount ?? 0) + 1;
    if (!existing.firstOpenedAt) patch.firstOpenedAt = at;
    patch.lastOpenedAt = at;
    const ip = opts.ip?.trim() || null;
    const userAgent = opts.userAgent?.trim() || null;
    if (ip) patch.lastOpenIp = ip;
    if (userAgent) patch.lastOpenUserAgent = userAgent;
    const classified = classifyOpen({
      ip,
      userAgent,
      openedAt: at,
      deliveredAt: existing.deliveredAt,
      sentAt: existing.sentAt,
    });
    patch.lastOpenAutomatic = classified.automatic;
    if (!classified.automatic) {
      patch.realOpenCount = (existing.realOpenCount ?? 0) + 1;
    }
  } else {
    patch.clickCount = (existing.clickCount ?? 0) + 1;
    if (!existing.firstClickedAt) patch.firstClickedAt = at;
  }
  // An open or click means the message landed.
  if (
    existing.deliveryStatus === "unknown" ||
    existing.deliveryStatus === "sent" ||
    existing.deliveryStatus === "deferred"
  ) {
    patch.deliveryStatus = "delivered";
    if (!existing.deliveredAt) patch.deliveredAt = at;
  }
  const outreach = await ctx.db.updateOutreach(outreachId, patch);
  if (outreach) {
    await applyLeadEmailThreadEvent(ctx, outreach.leadId, {
      kind: mapped.kind === "click" ? "clicked" : "opened",
      at,
    });
    if (mapped.kind === "click") {
      await advanceLeadContactedStep(ctx, outreach.leadId, "clicked").catch(
        (err) => console.error("[contacted-step] click advance failed", err),
      );
    } else if (patch.lastOpenAutomatic === false) {
      await advanceLeadContactedStep(ctx, outreach.leadId, "opened").catch(
        (err) => console.error("[contacted-step] open advance failed", err),
      );
    }
  }
  return { outreach, duplicate: false };
}

/** Record a spam complaint without treating it as a bounce. */
export async function markOutreachComplaint(
  ctx: Ctx,
  outreachId: string,
  at?: string,
): Promise<Outreach | null> {
  const existing = await ctx.db.getOutreach(outreachId);
  if (!existing) return null;
  const when = at ?? nowIso();
  const updated = await ctx.db.updateOutreach(outreachId, {
    complainedAt: existing.complainedAt ?? when,
    updatedAt: when,
  });
  if (updated) {
    await applyLeadEmailThreadEvent(ctx, updated.leadId, {
      kind: "complained",
      at: when,
    });
  }
  await cancelFollowUpSequence(ctx, existing.leadId);
  return updated;
}

function resolveSendIdentity(ws: Workspace, profileId?: string | null) {
  const { settings } = resolveProfileSendSettings(ws, profileId);
  return profileSendSettingsToWorkspaceEmail(settings);
}

/** Board-linked profile for a lead, else null (caller falls back to active). */
async function profileIdForLead(
  db: LeadRepository,
  lead: Lead,
): Promise<string | null> {
  if (!lead.boardId) return null;
  const board =
    (await db.getBoard(lead.boardId)) ??
    (await db.getBoardAnywhere(lead.boardId));
  return board?.outreachProfileId?.trim() || null;
}

/** Persist one-time legacy → per-profile seed when the map is empty. */
async function ensureProfileSendSettingsMigrated(
  ctx: Ctx,
): Promise<Workspace | null> {
  const existing = await ctx.db.getWorkspace(ctx.workspaceId);
  if (!existing) return null;
  const seeded = migrateLegacySendSettingsIfNeeded(existing);
  if (!seeded) return existing;
  return (
    (await ctx.db.updateWorkspace(ctx.workspaceId, {
      profileSendSettingsJson: seeded,
      updatedAt: nowIso(),
    })) ?? existing
  );
}

function mergeProfileSendPatch(
  base: ProfileSendSettings,
  patch: {
    fromName?: string | null;
    fromEmail?: string | null;
    replyTo?: string | null;
    physicalAddress?: string | null;
    resendApiKey?: string | null;
    mailerooApiKey?: string | null;
    smtpHost?: string | null;
    smtpPort?: number | null;
    smtpUser?: string | null;
    smtpPass?: string | null;
    easyEmailProvider?: EasyEmailProvider;
    preferredSendPath?: "easy" | null;
  },
): ProfileSendSettings {
  const next = { ...base };
  if (patch.fromName !== undefined) next.fromName = patch.fromName;
  if (patch.fromEmail !== undefined) next.fromEmail = patch.fromEmail;
  if (patch.replyTo !== undefined) next.replyTo = patch.replyTo;
  if (patch.physicalAddress !== undefined) {
    next.physicalAddress = patch.physicalAddress;
  }
  if (patch.easyEmailProvider !== undefined) {
    next.easyEmailProvider = patch.easyEmailProvider;
  }
  if (patch.preferredSendPath !== undefined) {
    next.preferredSendPath = patch.preferredSendPath === "easy" ? "easy" : null;
  }
  if (patch.resendApiKey !== undefined) next.resendApiKey = patch.resendApiKey;
  if (patch.mailerooApiKey !== undefined) {
    next.mailerooApiKey = patch.mailerooApiKey;
  }
  if (patch.smtpHost !== undefined) next.smtpHost = patch.smtpHost;
  if (patch.smtpPort !== undefined) next.smtpPort = patch.smtpPort;
  if (patch.smtpUser !== undefined) next.smtpUser = patch.smtpUser;
  if (patch.smtpPass !== undefined) next.smtpPass = patch.smtpPass;
  return next;
}

/** Public send settings for Settings UI (active profile or explicit id). */
export async function getPublicProfileSendSettings(
  ctx: Ctx,
  profileId?: string | null,
): Promise<{
  profileId: string | null;
  send: PublicProfileSendSettings;
  sendByProfile: Record<string, PublicProfileSendSettings>;
  outreachProfilesJson: string | null;
}> {
  let ws = await ensureProfileSendSettingsMigrated(ctx);
  if (!ws) {
    return {
      profileId: null,
      send: toPublicProfileSendSettings(emptyProfileSendSettings()),
      sendByProfile: {},
      outreachProfilesJson: null,
    };
  }
  let map = parseProfileSendSettingsMap(ws.profileSendSettingsJson);
  const requested =
    (profileId && profileId.trim()) ||
    activeProfileIdFromJson(ws.outreachProfilesJson);
  // Persist an empty shell so later saves don't fall through to legacy.
  if (requested && !map[requested] && Object.keys(map).length > 0) {
    map = { ...map, [requested]: emptyProfileSendSettings() };
    const saved = await ctx.db.updateWorkspace(ctx.workspaceId, {
      profileSendSettingsJson: serializeProfileSendSettingsMap(map),
      updatedAt: nowIso(),
    });
    if (saved) {
      ws = saved;
      map = parseProfileSendSettingsMap(ws.profileSendSettingsJson);
    }
  }
  const sendByProfile: Record<string, PublicProfileSendSettings> = {};
  for (const [id, settings] of Object.entries(map)) {
    sendByProfile[id] = toPublicProfileSendSettings(settings);
  }
  const resolved = resolveProfileSendSettings(ws, profileId);
  // Include resolved even when still on legacy fallback (not yet in map).
  if (resolved.profileId && !sendByProfile[resolved.profileId]) {
    sendByProfile[resolved.profileId] = toPublicProfileSendSettings(
      resolved.settings,
    );
  }
  return {
    profileId: resolved.profileId,
    send: toPublicProfileSendSettings(resolved.settings),
    sendByProfile,
    outreachProfilesJson: ws.outreachProfilesJson,
  };
}

/** Update per-profile (or legacy) email sending identity. */
export async function updateWorkspaceEmailSettings(
  ctx: Ctx,
  patch: {
    profileId?: string | null;
    /** Drop send settings for a deleted outreach profile. */
    removeProfileSendSettings?: string | null;
    /** Ensure an empty send-settings shell exists for a new profile. */
    ensureProfileSendSettings?: string | null;
    fromName?: string | null;
    fromEmail?: string | null;
    replyTo?: string | null;
    physicalAddress?: string | null;
    resendApiKey?: string | null;
    mailerooApiKey?: string | null;
    smtpHost?: string | null;
    smtpPort?: number | null;
    smtpUser?: string | null;
    smtpPass?: string | null;
    easyEmailProvider?: EasyEmailProvider;
    preferredSendPath?: "easy" | null;
    emailVerifyEnabled?: boolean;
    outreachProfilesJson?: string | null;
  },
): Promise<{ emailVerifyEnabled: boolean }> {
  const existing = await ensureProfileSendSettingsMigrated(ctx);
  if (!existing) {
    throw new NotFoundError(
      "Workspace not found — sign in again, then re-save Settings.",
    );
  }

  const nextPatch: Partial<Workspace> = {
    updatedAt: nowIso(),
  };

  if (patch.emailVerifyEnabled !== undefined) {
    nextPatch.emailVerifyEnabled = patch.emailVerifyEnabled;
  }
  if (patch.outreachProfilesJson !== undefined) {
    nextPatch.outreachProfilesJson = patch.outreachProfilesJson;
  }

  const map = parseProfileSendSettingsMap(existing.profileSendSettingsJson);
  let mapDirty = false;

  if (patch.removeProfileSendSettings?.trim()) {
    const rid = patch.removeProfileSendSettings.trim();
    if (rid in map) {
      delete map[rid];
      mapDirty = true;
    }
  }

  if (patch.ensureProfileSendSettings?.trim()) {
    const eid = patch.ensureProfileSendSettings.trim();
    if (!(eid in map)) {
      map[eid] = emptyProfileSendSettings();
      mapDirty = true;
    }
  }

  const sendFieldTouched =
    patch.fromName !== undefined ||
    patch.fromEmail !== undefined ||
    patch.replyTo !== undefined ||
    patch.physicalAddress !== undefined ||
    patch.resendApiKey !== undefined ||
    patch.mailerooApiKey !== undefined ||
    patch.smtpHost !== undefined ||
    patch.smtpPort !== undefined ||
    patch.smtpUser !== undefined ||
    patch.smtpPass !== undefined ||
    patch.easyEmailProvider !== undefined ||
    patch.preferredSendPath !== undefined;

  const targetProfileId =
    (patch.profileId && patch.profileId.trim()) ||
    activeProfileIdFromJson(
      patch.outreachProfilesJson !== undefined
        ? patch.outreachProfilesJson
        : existing.outreachProfilesJson,
    );

  if (sendFieldTouched) {
    if (!targetProfileId) {
      // No profiles yet — keep writing legacy workspace columns only.
      if (patch.fromName !== undefined) nextPatch.fromName = patch.fromName;
      if (patch.fromEmail !== undefined) nextPatch.fromEmail = patch.fromEmail;
      if (patch.replyTo !== undefined) nextPatch.replyTo = patch.replyTo;
      if (patch.physicalAddress !== undefined) {
        nextPatch.physicalAddress = patch.physicalAddress;
      }
      if (patch.easyEmailProvider !== undefined) {
        nextPatch.easyEmailProvider = patch.easyEmailProvider;
      }
      if (patch.preferredSendPath !== undefined) {
        nextPatch.preferredSendPath =
          patch.preferredSendPath === "easy" ? "easy" : null;
      }
      if (patch.resendApiKey !== undefined) {
        nextPatch.resendApiKey = patch.resendApiKey;
      }
      if (patch.mailerooApiKey !== undefined) {
        nextPatch.mailerooApiKey = patch.mailerooApiKey;
      }
      if (patch.smtpHost !== undefined) nextPatch.smtpHost = patch.smtpHost;
      if (patch.smtpPort !== undefined) nextPatch.smtpPort = patch.smtpPort;
      if (patch.smtpUser !== undefined) nextPatch.smtpUser = patch.smtpUser;
      if (patch.smtpPass !== undefined) nextPatch.smtpPass = patch.smtpPass;
    } else {
      const base =
        map[targetProfileId] ??
        resolveProfileSendSettings(existing, targetProfileId).settings;
      const merged = mergeProfileSendPatch(base, patch);
      map[targetProfileId] = merged;
      mapDirty = true;

      // Mirror active profile into legacy columns for older readers / admin.
      const activeId = activeProfileIdFromJson(
        patch.outreachProfilesJson !== undefined
          ? patch.outreachProfilesJson
          : existing.outreachProfilesJson,
      );
      if (!activeId || activeId === targetProfileId) {
        nextPatch.fromName = merged.fromName;
        nextPatch.fromEmail = merged.fromEmail;
        nextPatch.replyTo = merged.replyTo;
        nextPatch.physicalAddress = merged.physicalAddress;
        nextPatch.easyEmailProvider = merged.easyEmailProvider;
        nextPatch.preferredSendPath = merged.preferredSendPath;
        nextPatch.resendApiKey = merged.resendApiKey;
        nextPatch.mailerooApiKey = merged.mailerooApiKey;
        nextPatch.smtpHost = merged.smtpHost;
        nextPatch.smtpPort = merged.smtpPort;
        nextPatch.smtpUser = merged.smtpUser;
        nextPatch.smtpPass = merged.smtpPass;
      }
    }
  }

  if (mapDirty) {
    nextPatch.profileSendSettingsJson = serializeProfileSendSettingsMap(map);
  }

  // Clearing Resend key also drops webhook credentials on that profile +
  // mirrored workspace columns when the active key is cleared.
  if (patch.resendApiKey === null) {
    if (targetProfileId && map[targetProfileId]) {
      map[targetProfileId] = {
        ...map[targetProfileId]!,
        resendWebhookId: null,
        resendWebhookSecret: null,
      };
      mapDirty = true;
      nextPatch.profileSendSettingsJson =
        serializeProfileSendSettingsMap(map);
    }
    if (nextPatch.resendApiKey === null) {
      nextPatch.resendWebhookId = null;
      nextPatch.resendWebhookSecret = null;
    }
  }

  const profileForWebhook = targetProfileId ? map[targetProfileId] : null;
  const keyForWebhook =
    patch.resendApiKey === null
      ? ""
      : typeof patch.resendApiKey === "string" && patch.resendApiKey.trim()
        ? patch.resendApiKey.trim()
        : profileForWebhook?.resendApiKey?.trim() ||
          existing.resendApiKey?.trim() ||
          "";
  if (keyForWebhook) {
    try {
      const { ensureResendDeliveryWebhook } = await import(
        "@/lib/email/resend-webhooks"
      );
      const ensured = await ensureResendDeliveryWebhook(keyForWebhook, {
        existingId:
          profileForWebhook?.resendWebhookId ?? existing.resendWebhookId,
        existingSecret:
          profileForWebhook?.resendWebhookSecret ??
          existing.resendWebhookSecret,
      });
      if (ensured) {
        // Mirror onto workspace for older readers / platform fallback path.
        nextPatch.resendWebhookId = ensured.id;
        nextPatch.resendWebhookSecret = ensured.signingSecret;
        if (targetProfileId) {
          const base =
            map[targetProfileId] ??
            resolveProfileSendSettings(existing, targetProfileId).settings;
          map[targetProfileId] = {
            ...base,
            resendWebhookId: ensured.id,
            resendWebhookSecret: ensured.signingSecret,
          };
          mapDirty = true;
          nextPatch.profileSendSettingsJson =
            serializeProfileSendSettingsMap(map);
        }
      }
    } catch (err) {
      console.error("[updateWorkspaceEmailSettings] resend webhook ensure", err);
    }
  }

  const updated = await ctx.db.updateWorkspace(ctx.workspaceId, nextPatch);
  if (!updated) {
    throw new NotFoundError(
      "Workspace not found — sign in again, then re-save Settings.",
    );
  }
  return {
    emailVerifyEnabled: updated.emailVerifyEnabled !== false,
  };
}

/** Permanently remove a lead and its outreach. */
export async function deleteLead(ctx: Ctx, leadId: string): Promise<boolean> {
  const found = await findLeadAccess(ctx, leadId);
  if (!found) return false;
  const ok = await found.db.deleteLead(leadId);
  if (ok) {
    await recordDeletions(ctx, [
      {
        entityType: "lead",
        entityId: leadId,
        entityName: found.lead.company ?? null,
        boardId: found.lead.boardId ?? null,
      },
    ]);
  }
  return ok;
}

/**
 * Bulk-delete leads. Also aborts any in-flight import runs so a leftover CSV
 * upload can’t recreate rows after the user cleared the board.
 */
export async function deleteLeads(
  ctx: Ctx,
  leadIds: string[],
): Promise<{ deleted: number }> {
  const ids = [...new Set(leadIds.map((id) => id.trim()).filter(Boolean))];
  if (ids.length === 0) return { deleted: 0 };
  const byDb = new Map<LeadRepository, string[]>();
  const foundLeads = new Map<string, Lead>();
  const boardIds = new Set<string>();
  for (const id of ids) {
    const found = await findLeadAccess(ctx, id);
    if (!found) continue;
    foundLeads.set(id, found.lead);
    // Bulk (2+) deletes stay behind the board lock; a single delete never does.
    if (ids.length > 1) boardIds.add(found.lead.boardId);
    const list = byDb.get(found.db) ?? [];
    list.push(id);
    byDb.set(found.db, list);
  }
  const locked: BulkLockHandle[] = [];
  try {
    for (const boardId of boardIds) {
      locked.push(await acquireBulkLock(ctx, boardId, "delete", DELETE_LOCK_TTL_MS));
    }
    // Don't abort the user's own import when the delete rides on its lock.
    if (!locked.some((h) => h.nested)) await cancelRunningImportRuns(ctx);
    let deleted = 0;
    for (const [db, chunkIds] of byDb) {
      deleted += await db.deleteLeads(chunkIds);
    }
    await recordDeletions(
      ctx,
      [...foundLeads.values()].map((l) => ({
        entityType: "lead" as const,
        entityId: l.id,
        entityName: l.company ?? null,
        boardId: l.boardId ?? null,
      })),
    );
    return { deleted };
  } finally {
    for (const h of locked) await h.release();
  }
}

/**
 * Delete every lead on a board (set-based). Prefer this for “select all” /
 * clear-board so the client never POSTs thousands of ids (API max 500 → 400).
 */
export async function clearBoardLeads(
  ctx: Ctx,
  boardId: string,
): Promise<{ deleted: number }> {
  const access = await resolveBoardAccess(ctx, boardId);
  if (!access) throw new Error("Board not found");
  const lock = await acquireBulkLock(ctx, boardId, "delete", DELETE_LOCK_TTL_MS);
  try {
    if (!lock.nested) await cancelRunningImportRuns(ctx);
    const deleted = await access.db.deleteLeadsByBoard(boardId);
    await recordDeletions(ctx, [
      { entityType: "board_leads", entityId: boardId, boardId },
    ]);
    return { deleted };
  } finally {
    await lock.release();
  }
}

/** Mark every running import as failed so late chunks stop writing. */
export async function cancelRunningImportRuns(ctx: Ctx): Promise<number> {
  const runs = await ctx.db.listRuns();
  let n = 0;
  for (const r of runs) {
    if (r.provider !== "import" || r.status !== "running") continue;
    await ctx.db.updateRun(r.id, {
      status: "failed",
      error: "Cancelled — leads were deleted while import was still running",
      completedAt: nowIso(),
    });
    n++;
  }
  return n;
}

/** User cancelled the import modal — stop accepting further chunks. */
export async function cancelImportRun(
  ctx: Ctx,
  runId: string,
): Promise<{ ok: true }> {
  const existing = await ctx.db.getRun(runId);
  if (
    !existing ||
    existing.workspaceId !== ctx.workspaceId ||
    existing.provider !== "import"
  ) {
    return { ok: true };
  }
  if (existing.status === "running") {
    await ctx.db.updateRun(existing.id, {
      status: "failed",
      error: "Cancelled by user",
      completedAt: nowIso(),
    });
  }
  return { ok: true };
}

/** Soft niche context from the workspace’s active outreach pitch (for fit). */
function pitchContextFromWorkspace(ws: Workspace | null): string | null {
  const raw = ws?.outreachProfilesJson?.trim();
  if (!raw) return null;
  try {
    const store = JSON.parse(raw) as {
      profiles?: Array<{
        id: string;
        pitches?: Partial<Record<string, string>>;
      }>;
      activeId?: string | null;
    };
    const profiles = store.profiles ?? [];
    const active =
      profiles.find((p) => p.id === store.activeId) ?? profiles[0] ?? null;
    if (!active?.pitches) return null;
    const texts = Object.values(active.pitches)
      .map((t) => (typeof t === "string" ? t : ""))
      .filter((t) => t.trim().length > 0);
    return texts.length ? texts.join(" ") : null;
  } catch {
    return null;
  }
}

/** Update user-managed CRM fields on a lead (stage, contact method, notes, follow-ups). */
export async function updateLeadCrm(
  ctx: Ctx,
  leadId: string,
  patch: {
    crmStage?: CrmStage;
    contactMethods?: ContactMethod[];
    notes?: string | null;
    companyType?: string | null;
    company?: string;
    website?: string | null;
    emails?: string[];
    phones?: string[];
    contactName?: string | null;
    location?: string | null;
    aboutBlurb?: string | null;
    followUps?: FollowUp[];
    customFields?: Record<string, string>;
    waitingOnUs?: boolean;
    demoDone?: boolean;
    conversationStep?: ConversationStep | null;
    conversationStepAt?: string | null;
    contactedStep?: import("@/lib/types").ContactedStep | null;
    leadTree?: string[];
    tags?: string[];
    country?: string | null;
    leadSource?: Lead["leadSource"];
    ownerName?: Lead["ownerName"];
    emailThreadUrl?: string | null;
    lastEmailAt?: string | null;
    lastEmailSummary?: string | null;
    nextAction?: string | null;
    nextActionDue?: string | null;
  },
  concurrency?: LeadEditConcurrency,
): Promise<Lead | null> {
  // Simultaneous editing: three-way merge against what this client started
  // from, then compare-and-set on the lead's version. A concurrent write in
  // between just re-reads and re-merges (bounded retries).
  for (let attempt = 0; attempt < 4; attempt++) {
    const found = await findLeadAccess(ctx, leadId);
    if (!found) return null;
    const { lead } = found;
    let merged: typeof patch = patch;
    if (concurrency?.base && !concurrency.force) {
      const { apply, conflicts } = mergeLeadPatch(
        lead as unknown as Record<string, unknown>,
        concurrency.base,
        patch as Record<string, unknown>,
      );
      if (conflicts.length > 0) {
        throw new LeadConflictError(conflicts, lead, lead.updatedByName ?? null);
      }
      merged = apply as typeof patch;
    }
    // Idempotent: a repeated stage move / duplicate click that changes
    // nothing is a no-op (no re-stamped attribution, journal or tasks).
    const cur = lead as unknown as Record<string, unknown>;
    const changes = Object.entries(merged as Record<string, unknown>).filter(
      ([k, v]) => v !== undefined && !sameValue(cur[k], v),
    );
    if (changes.length === 0) return lead;
    const res = await applyLeadCrmPatch(ctx, found, merged, lead.version ?? 0);
    if (res !== false) {
      if (res) await syncActivationFollowUps(found.db, lead, res);
      return res;
    }
  }
  const latest = await findLeadAccess(ctx, leadId);
  if (!latest) return null;
  throw new LeadConflictError([], latest.lead, latest.lead.updatedByName ?? null);
}

/**
 * When the lead's activation date is set or changed, (re)write its post-sale
 * follow-up tasks. Ids are deterministic per lead + follow-up, so re-entering
 * the date moves the existing tasks instead of duplicating them.
 */
export async function syncActivationFollowUps(
  db: Pick<LeadRepository, "upsertHighlightTask">,
  before: Pick<Lead, "customFields">,
  after: Pick<Lead, "id" | "boardId" | "company" | "customFields">,
): Promise<number> {
  const date = activationDateOf(after.customFields);
  if (!date || date === activationDateOf(before.customFields)) return 0;
  const dates = followUpDates(date);
  const now = nowIso();
  for (const f of FOLLOW_UP_PLAN) {
    await db.upsertHighlightTask({
      id: followUpTaskId(after.id, f.key),
      workspaceId: "",
      boardId: after.boardId ?? null,
      title: `${f.label} · ${after.company}`,
      ownerUserId: null,
      ownerName: null,
      assignees: [],
      deadline: dates[f.key],
      status: "todo",
      leadId: after.id,
      contactId: null,
      journalFollowUpId: null,
      highlight: true,
      createdAt: now,
      updatedAt: now,
    });
  }
  return FOLLOW_UP_PLAN.length;
}

export type LeadEditConcurrency = {
  /** Values of the patched fields as this client last saw them. */
  base?: Record<string, unknown>;
  /** "Keep yours": overwrite whatever is stored now. */
  force?: boolean;
};

async function applyLeadCrmPatch(
  ctx: Ctx,
  found: NonNullable<Awaited<ReturnType<typeof findLeadAccess>>>,
  patch: Parameters<typeof updateLeadCrm>[2],
  expectedVersion: number,
): Promise<Lead | null | false> {
  const { lead, db } = found;
  const leadId = lead.id;

  const next: typeof patch & {
    fitScore?: number;
    fitReasons?: string[];
    contactedByUserId?: string | null;
    contactedByName?: string | null;
  } = { ...patch };
  if (next.emails) {
    next.emails = sanitizeEmailList(next.emails);
  }
  if (next.customFields) {
    next.customFields = preserveCreatorStamp(lead.customFields, next.customFields);
  }
  if (next.company !== undefined) {
    next.company = sanitizeCompanyName(next.company);
  }
  if (next.tags !== undefined) next.tags = parseTags(next.tags);
  if (next.country !== undefined) next.country = parseCountry(next.country);
  if (next.leadSource !== undefined) {
    next.leadSource = parseLeadSource(next.leadSource);
  }
  if (next.ownerName !== undefined) {
    next.ownerName = parseLeadOwner(next.ownerName);
  }
  if (next.emailThreadUrl !== undefined) {
    next.emailThreadUrl = parseHttpUrl(next.emailThreadUrl, "emailThreadUrl");
  }
  if (next.lastEmailAt !== undefined) {
    next.lastEmailAt = parseIsoDate(next.lastEmailAt, "lastEmailAt");
  }
  if (next.lastEmailSummary !== undefined) {
    const summary = next.lastEmailSummary?.trim() || null;
    if (summary && summary.length > 280) {
      throw new Error("lastEmailSummary must be 280 characters or fewer");
    }
    next.lastEmailSummary = summary;
  }
  if (next.aboutBlurb !== undefined && next.aboutBlurb && next.aboutBlurb.length > 2000) {
    throw new Error("aboutBlurb must be 2000 characters or fewer");
  }
  if (
    next.nextAction !== undefined ||
    next.nextActionDue !== undefined
  ) {
    next.followUps = applyNextAction(next.followUps ?? lead.followUps ?? [], {
      nextAction: next.nextAction,
      nextActionDue: next.nextActionDue,
    });
  }
  const stageAfter = next.crmStage ?? lead.crmStage;
  const stepAfter =
    stageAfter === "contacted"
      ? next.contactedStep !== undefined
        ? next.contactedStep
        : lead.contactedStep
      : next.conversationStep !== undefined
        ? next.conversationStep
        : lead.conversationStep;
  if (
    next.conversationStep !== undefined ||
    next.contactedStep !== undefined ||
    next.crmStage !== undefined
  ) {
    assertSubstageForStage(stageAfter, stepAfter);
  }
  if (
    stageAfter === "contacted" &&
    next.contactedStep === undefined &&
    !lead.contactedStep &&
    (await leadBoardUsesContactedSubstages(ctx, lead.boardId))
  ) {
    next.contactedStep = "sent";
  }

  const stageAfterPreview =
    patch.crmStage ?? lead.crmStage;
  // Attribution first so journal notes can include the actor name.
  const attr = firstContactAttribution(
    ctx,
    lead,
    patch.contactMethods &&
      !contactMethodsEqual(patch.contactMethods, lead.contactMethods) &&
      !patch.crmStage &&
      lead.crmStage === "new"
      ? "contacted"
      : stageAfterPreview,
  );
  if (attr) {
    next.contactedByUserId = attr.contactedByUserId;
    next.contactedByName = attr.contactedByName;
  }
  const actorName =
    attr?.contactedByName?.trim() ||
    lead.contactedByName?.trim() ||
    ctx.userName?.trim() ||
    ctx.userEmail?.trim() ||
    null;

  // Journal only channels that were just added. Phone/email logs are written
  // in the drawer so we don't invent a "Contacted via …" line here.
  if (
    patch.contactMethods &&
    !contactMethodsEqual(patch.contactMethods, lead.contactMethods)
  ) {
    const today = nowIso().slice(0, 10);
    const existing = patch.followUps ?? lead.followUps ?? [];
    const added = patch.contactMethods.filter(
      (m) => !lead.contactMethods.includes(m),
    );
    let followUps = existing;
    for (const method of added) {
      if (method === "phone" || method === "email") continue;
      const entry = contactMethodAddedNote(method, actorName);
      const already = followUps.some(
        (f) =>
          f.note.trim().toLowerCase() === entry.note.toLowerCase() &&
          f.date === today,
      );
      if (already) continue;
      followUps = [
        withFollowUpAuthor(
          {
            id: newId("fu"),
            date: today,
            note: entry.note,
            done: true,
            kind: entry.kind,
          },
          actorName,
        ),
        ...followUps,
      ];
    }
    if (followUps !== existing) next.followUps = followUps;
    if (!patch.crmStage && lead.crmStage === "new") {
      next.crmStage = "contacted";
    }
  }

  // Manual / edited leads start at 0% — recompute when contactable fields change.
  const fitFieldsChanged =
    patch.company !== undefined ||
    patch.website !== undefined ||
    patch.emails !== undefined ||
    patch.phones !== undefined ||
    patch.location !== undefined ||
    patch.aboutBlurb !== undefined;
  if (fitFieldsChanged) {
    const ws = await ctx.db.getWorkspace(ctx.workspaceId);
    const scored = scoreImportedLead(
      {
        company: next.company ?? lead.company,
        website: patch.website !== undefined ? patch.website : lead.website,
        emails: patch.emails ?? lead.emails,
        phones: patch.phones ?? lead.phones,
        aboutBlurb:
          patch.aboutBlurb !== undefined ? patch.aboutBlurb : lead.aboutBlurb,
        location: patch.location !== undefined ? patch.location : lead.location,
        tags: lead.tags,
        contactName: lead.contactName,
        companyType: lead.companyType,
      },
      pitchContextFromWorkspace(ws),
    );
    next.fitScore = scored.score;
    next.fitReasons = scored.reasons;
  }

  const fus = next.followUps ?? patch.followUps;
  if (fus) {
    next.followUps = collapseEmailSentFollowUps(fus, actorName)
      .filter((f) => !isBounceNote(f.note) && !isContactRegisteredNote(f.note))
      .map((f) => {
        const kind = resolveFollowUpKind(f);
        if (kind === f.kind) return f;
        return {
          ...f,
          kind,
          done:
            kind === "phone" || kind === "email" || kind === "note"
              ? true
              : f.done,
        };
      });
  }
  const mergedFollowUps = next.followUps ?? lead.followUps;
  if (fus) {
    await reconcileTasksForFollowUps(
      db,
      { ...lead, followUps: mergedFollowUps },
      mergedFollowUps,
      { userId: ctx.userId, name: actorName },
    );
    const tasks = (await db.listTasks(lead.boardId)).filter(
      (t) => t.leadId === leadId,
    );
    next.waitingOnUs = leadWaitingOnUs(mergedFollowUps, tasks);
  } else if ("waitingOnUs" in patch) {
    next.waitingOnUs = patch.waitingOnUs;
  }

  Object.assign(
    next,
    conversationStepPatch(
      lead,
      {
        crmStage: next.crmStage,
        conversationStep: patch.conversationStep,
        conversationStepAt: patch.conversationStepAt,
      },
      nowIso().slice(0, 10),
    ),
  );

  // Sent lead whose sent-to address was cleared or replaced: Email status
  // goes back to New, and a journal line keeps the old address. The sent
  // outreach row itself is left alone (audit trail).
  const outreachForEmails =
    patch.emails !== undefined ? await db.getOutreachByLead(leadId) : null;
  if (patch.emails !== undefined) {
    const nextEmails = next.emails ?? patch.emails;
    const sentTo = sentAddressFrom(outreachForEmails, next.followUps ?? lead.followUps);
    if (
      shouldResetSentEmailStatus({
        status: lead.status,
        nextEmails,
        sentTo,
      })
    ) {
      (next as { status?: string }).status = "new";
      if (sentTo && !hasSentAddressRemovedNote(next.followUps ?? lead.followUps ?? [], sentTo)) {
        next.followUps = [
          withFollowUpAuthor(
            {
              id: newId("fu"),
              date: nowIso().slice(0, 10),
              note: formatSentAddressRemovedNote(sentTo),
              done: true,
              kind: "note",
            },
            actorName,
          ),
          ...(next.followUps ?? lead.followUps ?? []),
        ];
      }
    }
  }

  if (isMcpActor(ctx.userId) && patch.notes !== undefined) {
    const raw = patch.notes?.trim() ?? "";
    if (raw && raw !== (lead.notes ?? "").trim()) {
      const prefixed = withAiNotePrefix(raw);
      next.notes = prefixed;
      const current = next.followUps ?? lead.followUps ?? [];
      const already = current.some(
        (f) =>
          resolveFollowUpKind(f) === "note" &&
          (f.note.trim() === prefixed || f.note.trim() === raw),
      );
      if (!already) {
        next.followUps = [
          {
            id: newId("fu"),
            date: todayIsoDate(),
            note: prefixed,
            done: true,
            kind: "note",
            authorName: aiNoteAuthor(ctx.userName),
            authorUserId: ctx.userId,
            createdAt: nowIso(),
          },
          ...current,
        ];
      }
    }
  }

  if (next.followUps) {
    const prevById = new Map((lead.followUps ?? []).map((f) => [f.id, f]));
    const mcp = isMcpActor(ctx.userId);
    const stampedAt = nowIso();
    next.followUps = next.followUps.map((f) => {
      const prev = prevById.get(f.id);
      const createdAt =
        f.createdAt?.trim() ||
        prev?.createdAt?.trim() ||
        (prev ? undefined : stampedAt);
      const authorUserId =
        f.authorUserId?.trim() ||
        prev?.authorUserId?.trim() ||
        (prev ? null : ctx.userId);
      let note = f.note;
      let authorName = f.authorName ?? prev?.authorName ?? null;
      if (mcp) {
        const kind = resolveFollowUpKind(f);
        const isNew = !prev;
        const textChanged = Boolean(prev && prev.note !== f.note);
        if (
          (isNew || textChanged) &&
          (kind === "note" || kind === "follow_up" || kind === "task")
        ) {
          note = withAiNotePrefix(note);
        }
        if (isNew || textChanged) {
          authorName = aiNoteAuthor(ctx.userName);
        }
      } else if (!prev && !authorName?.trim()) {
        authorName = ctx.userName?.trim() || ctx.userEmail?.trim() || null;
      }
      return {
        ...f,
        note,
        createdAt,
        ...(authorUserId ? { authorUserId } : {}),
        ...(authorName ? { authorName } : {}),
      };
    });
  }

  const { nextAction: _na, nextActionDue: _nd, ...persist } = next;
  void _na;
  void _nd;
  const saved = await db.updateLeadIfVersion(
    leadId,
    {
      ...persist,
      updatedByName: ctx.userName?.trim() || ctx.userEmail?.trim() || null,
    },
    expectedVersion,
  );
  if (
    saved &&
    patch.crmStage &&
    shouldCancelSequence({ crmStage: patch.crmStage })
  ) {
    await cancelFollowUpSequence({ ...ctx, db }, leadId);
  }
  // Removing an email must also drop it from the unsent draft's To — the
  // outreach queue / send path read outreach.to_email first, so a stale To
  // kept removed addresses in the queue (and sendable). Sent outreach To is
  // left unchanged so history can still recover the address.
  if (saved && patch.emails !== undefined) {
    const outreach = outreachForEmails;
    if (outreach) {
      const nextTo = outreachToAfterLeadEmailEdit(
        outreach.toEmail,
        outreach.status,
        lead.emails,
        saved.emails,
      );
      if (nextTo !== undefined) {
        const updated = await db.updateOutreach(outreach.id, {
          toEmail: nextTo,
          updatedAt: nowIso(),
        });
        return { ...saved, outreach: updated ?? { ...outreach, toEmail: nextTo } } as Lead;
      }
    }
  }
  return saved;
}

/**
 * Create a blank lead on a board and open it for manual fill-in (Leads UI).
 * Reuses a single completed "manual" run per board so Runs stays tidy.
 * Does not consume monthly lead credits (search / import still do).
 */
export async function createManualLead(
  ctx: Ctx,
  opts?: {
    boardId?: string | null;
    company?: string;
    website?: string | null;
    emails?: string[];
    phones?: string[];
    contactName?: string | null;
    location?: string | null;
    companyType?: string | null;
  },
): Promise<LeadWithOutreach> {
  let boardId: string;
  let db = ctx.db;
  let workspaceId = ctx.workspaceId;

  if (opts?.boardId) {
    const access = await resolveBoardAccess(ctx, opts.boardId);
    if (!access) throw new NotFoundError("Board not found");
    boardId = access.board.id;
    db = access.db;
    workspaceId = access.board.workspaceId;
  } else {
    throw new Error("Pick or create a board before adding leads");
  }

  // No lock check: adding a lead never clashes with the lock holder's edits
  // (new row, new id). The creator stamp lets them fill it in under the lock.

  // Manual entry is free — does not consume monthly lead credits (search/import do).
  const runs = await db.listRuns();
  let run =
    runs.find((r) => r.boardId === boardId && r.provider === "manual") ?? null;
  if (!run) {
    run = {
      id: newId("run"),
      workspaceId,
      boardId,
      niche: "Manual entry",
      location: null,
      offerNotes: null,
      senderName: null,
      status: "complete",
      mode: "live",
      provider: "manual",
      leadCount: 0,
      error: null,
      createdAt: nowIso(),
      completedAt: nowIso(),
    };
    await db.createRun(run);
  }

  const lead: Lead = {
    id: newId("lead"),
    workspaceId,
    runId: run.id,
    boardId,
    company: opts?.company?.trim()
      ? sanitizeCompanyName(opts.company)
      : "",
    website: opts?.website?.trim() || null,
    emails: (opts?.emails ?? []).map((e) => e.trim()).filter(Boolean),
    phones: (opts?.phones ?? []).map((p) => p.trim()).filter(Boolean),
    contactName: sanitizeContactName(opts?.contactName),
    location: opts?.location?.trim() || null,
    aboutBlurb: null,
    companyType: opts?.companyType?.trim() || null,
    country: null,
    leadSource: null,
    ownerName: null,
    emailThreadUrl: null,
    lastEmailAt: null,
    lastEmailSummary: null,
    tags: ["manual"],
    fitScore: 0,
    fitReasons: [],
    sourceUrl: "manual",
    status: "new",
    crmStage: "new",
    contactMethods: [],
    contactedByUserId: null,
    contactedByName: null,
    notes: null,
    followUps: [],
    customFields: ctx.userId ? { [CREATED_BY_FIELD]: ctx.userId } : {},
    waitingOnUs: false,
    demoDone: false,
    conversationStep: null,
    conversationStepAt: null,
    contactedStep: null,
    createdAt: nowIso(),
  };

  await db.createLeads([lead]);
  const boardCount = await db.countLeads({ boardId });
  await db.updateRun(run.id, { leadCount: boardCount });

  return { ...lead, outreach: null, detailLoaded: true };
}

/** Row shape for CSV/Excel import (flexible mapping happens client-side). */
export type { ImportLeadRow };

/**
 * Import leads from a spreadsheet onto a board (ADR 0014).
 * Supports chunked uploads via `runId` so the client can show progress.
 * Does not auto-draft (keeps import fast); draft from Outreach / Pipeline.
 */
export async function importLeads(
  ctx: Ctx,
  rows: ImportLeadRow[],
  opts?: {
    boardId?: string | null;
    newBoardName?: string | null;
    /** Continue an in-progress import run (chunked client uploads). */
    runId?: string | null;
    /** Mark the run complete after this chunk (default true). */
    finalize?: boolean;
    /** Active profile pitch — used for fit scoring (not Firecrawl-heavy). */
    offerNotes?: string | null;
  },
): Promise<{
  imported: number;
  merged: number;
  skipped: number;
  run: Run;
  boardId: string;
  processed: number;
}> {
  const { db } = ctx;
  const ws = await db.getWorkspace(ctx.workspaceId);
  if (ws) await ensureUsageWindow(db, ws);

  // Heal abandoned imports once per upload (first chunk only).
  if (!opts?.runId) await healStuckImportRuns(ctx);

  const boardId = await resolveBoardId(ctx, {
    boardId: opts?.boardId,
    newBoardName: opts?.newBoardName,
  });
  const importLock = await acquireBulkLock(ctx, boardId, "import", IMPORT_LOCK_TTL_MS);
  let importOk = false;
  try {

    const { normalizeWebsiteUrl } = await import("@/lib/website");
    const { preferCrmStage } = await import("@/lib/import-crm-stage");

    const cleaned = rows
      .map((r) => ({
        company: r.company?.trim()
          ? sanitizeCompanyName(r.company)
          : "",
        website: normalizeWebsiteUrl(r.website) ?? null,
        emails: sanitizeEmailList(r.emails ?? []),
        phones: (r.phones ?? []).map((p) => p.trim()).filter(Boolean),
        contactName: sanitizeContactName(r.contactName?.trim() || null),
        location: r.location?.trim() || null,
        companyType: r.companyType?.trim() || null,
        crmStage: r.crmStage ?? null,
        contactMethods: (r.contactMethods ?? []).filter(Boolean),
      }))
      .filter((r) => r.company.length > 0 || r.emails.length > 0);

    const finalize = opts?.finalize !== false;
    // Finalize-only ping (empty chunk) after a successful upload — closes stuck "running".
    if (cleaned.length === 0) {
      if (!opts?.runId || !finalize) {
        throw new Error("No usable rows — need at least a company name or email.");
      }
      const existing = await db.getRun(opts.runId);
      if (!existing || existing.workspaceId !== ctx.workspaceId) {
        throw new Error("Import run not found");
      }
      const boardCount = await db.countLeads({ boardId: existing.boardId });
      const updated = await db.updateRun(existing.id, {
        status: "complete",
        leadCount: boardCount,
        completedAt: nowIso(),
      });
      importOk = true;
      return {
        imported: 0,
        merged: 0,
        skipped: 0,
        run: updated ?? existing,
        boardId: existing.boardId,
        processed: 0,
      };
    }

    let run: Run;
    if (opts?.runId) {
      const existing = await db.getRun(opts.runId);
      if (!existing || existing.workspaceId !== ctx.workspaceId) {
        throw new Error("Import run not found");
      }
      if (existing.provider !== "import") {
        throw new Error("Not an import run");
      }
      // User deleted leads mid-import — refuse further chunks.
      if (existing.status === "failed") {
        throw new Error(
          existing.error?.includes("Cancelled")
            ? "Import cancelled — leads were deleted"
            : existing.error || "Import was cancelled",
        );
      }
      if (existing.status === "complete" && !finalize) {
        throw new Error("Import already finished");
      }
      run = existing;
      if (run.status !== "running" && run.status !== "complete") {
        await db.updateRun(run.id, { status: "running", completedAt: null, error: null });
      }
    } else {
      run = {
        id: newId("run"),
        workspaceId: ctx.workspaceId,
        boardId,
        niche: "Imported list",
        location: null,
        offerNotes: opts?.offerNotes?.trim() || null,
        senderName: null,
        status: "running",
        mode: "live",
        provider: "import",
        leadCount: 0,
        error: null,
        createdAt: nowIso(),
        completedAt: null,
      };
      await db.createRun(run);
    }

    const offerNotes = (opts?.offerNotes ?? run.offerNotes)?.trim() || "";

    try {
      const companyKeys = [
        ...new Set(
          cleaned.map((r) => importCompanyKey(r.company)).filter((k): k is string => !!k),
        ),
      ];
      const domains = [
        ...new Set(
          cleaned.map((r) => importDomainKey(r.website)).filter((k): k is string => !!k),
        ),
      ];
      const emails = [
        ...new Set(
          cleaned
            .map((r) => primaryEmailKey(r.emails))
            .filter((k): k is string => !!k),
        ),
      ];
      const prior = await db.findLeadsForImportDedupe(boardId, {
        companyKeys,
        domains,
        emails,
      });
      // Board-scoped: never silently relocate a lead from another board.
      const byCompany = new Map<string, Lead>();
      const byDomain = new Map<string, Lead>();
      const byEmail = new Map<string, Lead>();
      for (const l of prior) {
        const ck = importCompanyKey(l.company);
        if (ck) byCompany.set(ck, l);
        const dk = importDomainKey(l.website);
        if (dk) byDomain.set(dk, l);
        const ek = primaryEmailKey(l.emails);
        if (ek) byEmail.set(ek, l);
      }

      const freshRows: typeof cleaned = [];
      /** Same-chunk name collisions merge into the first fresh row (no Lead id yet). */
      const freshByCompany = new Map<string, number>();
      const mergePatches: Array<{ id: string; patch: Partial<Lead> }> = [];
      let skipped = 0;

      for (const r of cleaned) {
        const ck = importCompanyKey(r.company);
        const dk = importDomainKey(r.website);
        const ek = primaryEmailKey(r.emails);
        const match =
          (ck ? byCompany.get(ck) : undefined) ??
          (dk ? byDomain.get(dk) : undefined) ??
          (ek ? byEmail.get(ek) : undefined) ??
          null;

        if (!match) {
          if (ck && freshByCompany.has(ck)) {
            const idx = freshByCompany.get(ck)!;
            const prev = freshRows[idx]!;
            let changed = false;
            if ((!prev.website || /\[object\s+Object\]/i.test(prev.website)) && r.website) {
              prev.website = r.website;
              changed = true;
            }
            if (!prev.location && r.location) {
              prev.location = r.location;
              changed = true;
            } else if (
              r.location &&
              prev.location &&
              r.location.length > prev.location.length
            ) {
              prev.location = r.location;
              changed = true;
            }
            if (r.phones.length && prev.phones.length === 0) {
              prev.phones = r.phones;
              changed = true;
            }
            if (r.emails.length) {
              const mergedEmails = [...new Set([...prev.emails, ...r.emails])];
              if (mergedEmails.length > prev.emails.length) {
                prev.emails = mergedEmails;
                changed = true;
              }
            }
            if (!prev.companyType && r.companyType) {
              prev.companyType = r.companyType;
              changed = true;
            }
            if (!prev.contactName && r.contactName) {
              prev.contactName = r.contactName;
              changed = true;
            }
            if (r.crmStage) {
              const nextStage = preferCrmStage(prev.crmStage ?? "new", r.crmStage);
              if (nextStage !== (prev.crmStage ?? "new")) {
                prev.crmStage = nextStage;
                changed = true;
              }
              if (
                r.contactMethods.length > 0 &&
                (prev.contactMethods?.length ?? 0) === 0
              ) {
                prev.contactMethods = r.contactMethods;
                changed = true;
              }
            }
            if (
              r.company.trim() &&
              prev.company.length < r.company.trim().length
            ) {
              prev.company = r.company.trim();
              changed = true;
            }
            if (!changed) skipped++;
            continue;
          }
          freshRows.push(r);
          if (ck) freshByCompany.set(ck, freshRows.length - 1);
          continue;
        }

        const patch: Partial<Lead> = {};
        if (match.runId !== run.id) patch.runId = run.id;
        if ((!match.website || /\[object\s+Object\]/i.test(match.website)) && r.website) {
          patch.website = r.website;
        }
        if (!match.location && r.location) patch.location = r.location;
        if (r.location && match.location && r.location.length > match.location.length) {
          patch.location = r.location;
        }
        if (r.phones.length && match.phones.length === 0) patch.phones = r.phones;
        if (r.emails.length) {
          const mergedEmails = [
            ...new Set([...match.emails.map((e) => e.toLowerCase()), ...r.emails]),
          ];
          if (mergedEmails.length > match.emails.length) patch.emails = mergedEmails;
        }
        if (!match.companyType && r.companyType) patch.companyType = r.companyType;
        if (!match.contactName && r.contactName) patch.contactName = r.contactName;
        if (r.crmStage) {
          const nextStage = preferCrmStage(match.crmStage ?? "new", r.crmStage);
          if (nextStage !== (match.crmStage ?? "new")) {
            patch.crmStage = nextStage;
          }
          if (
            r.contactMethods.length > 0 &&
            (match.contactMethods?.length ?? 0) === 0
          ) {
            patch.contactMethods = r.contactMethods;
          }
        }
        if (
          r.company.trim() &&
          (match.company === "Unknown company" ||
            match.company.length < r.company.trim().length)
        ) {
          patch.company = r.company.trim();
        }
        if (Object.keys(patch).length > 0) {
          mergePatches.push({ id: match.id, patch });
          // Keep in-memory map current for later rows in this chunk.
          const next = { ...match, ...patch };
          const nextKey = companyKey(next.company) ?? ck;
          if (nextKey) byCompany.set(nextKey, next);
        } else {
          skipped++;
        }
      }

      const merged =
        mergePatches.length > 0 ? await db.updateLeads(mergePatches) : 0;

      // Spreadsheet import is not enrichment (no Firecrawl). Monthly lead
      // credits gate Find leads / search, not a CSV the user already has.
    
      // Spreadsheet-only: no per-row website fetch / AI pitch-fit. Those made
      // multi-thousand imports crawl (HTTP × concurrency 3). Fit score uses
      // columns already on the row; users can enrich later from the drawer.
      const { suggestCompanyType } = await import("@/lib/company-type");
      const leads: Lead[] = freshRows.map((r) => {
        const fromEmail = r.emails[0] ?? null;
        const rawCompany =
          r.company.trim() ||
          companyGuessFromEmail(fromEmail) ||
          "Unknown company";
        const company = sanitizeCompanyName(
          rawCompany.replace(/^./, (c) => c.toUpperCase()),
        );
        // Never invent https://gmail.com (etc.) from a free-mail inbox.
        const website = r.website || websiteFromEmail(fromEmail);
        const location = r.location;
        const phones = r.phones;
        const aboutBlurb: string | null = null;

        const companyType =
          r.companyType ||
          suggestCompanyType(company, aboutBlurb, r.location) ||
          null;

        const scored = scoreImportedLead(
          {
            company,
            website,
            emails: r.emails,
            phones,
            aboutBlurb,
            location,
            tags: ["imported"],
            contactName: r.contactName,
            companyType,
          },
          offerNotes || null,
        );

        importOk = true;
        return {
          id: newId("lead"),
          workspaceId: ctx.workspaceId,
          runId: run.id,
          boardId,
          company,
          website,
          emails: r.emails,
          phones,
          contactName: r.contactName,
          location,
          aboutBlurb,
          companyType,
          country: null,
          leadSource: null,
          ownerName: null,
          emailThreadUrl: null,
          lastEmailAt: null,
          lastEmailSummary: null,
          tags: ["imported"],
          fitScore: scored.score,
          fitReasons: scored.reasons,
          sourceUrl: website || "import",
          status: "new" as const,
          crmStage: r.crmStage ?? ("new" as const),
          contactMethods: r.contactMethods ?? [],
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
          createdAt: nowIso(),
        };
      });

      if (leads.length > 0) await db.createLeads(leads);

      // COUNT(*) — avoid reloading every lead row on each chunk.
      const boardCount = await db.countLeads({ boardId });
      const parts: string[] = [];
      if (merged > 0) {
        parts.push(`updated ${merged} already in workspace (same company name)`);
      }
      if (skipped > 0) {
        parts.push(
          `${skipped} already in workspace — no new fields (same company name)`,
        );
      }

      const updated = finalize
        ? await db.updateRun(run.id, {
            status: "complete",
            leadCount: boardCount,
            error: parts.length ? parts.join(" · ") : null,
            completedAt: nowIso(),
          })
        : await db.updateRun(run.id, {
            status: "running",
            leadCount: boardCount,
            error: parts.length ? parts.join(" · ") : null,
          });

      importOk = true;
      return {
        imported: leads.length,
        merged,
        skipped,
        run: updated ?? run,
        boardId,
        processed: cleaned.length,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await db.updateRun(run.id, {
        status: "failed",
        error: message,
        completedAt: nowIso(),
      });
      throw err instanceof Error ? err : new Error(message);
    }
  } finally {
    // Chunked uploads keep the lock between chunks; drop it on the last
    // chunk or on any error (TTL is the fallback if the client vanishes).
    if (!importOk || opts?.finalize !== false) {
      await importLock.release();
    }
  }
}

/**
 * Mark abandoned import runs as failed (or complete if chunks already wrote leads).
 * Called on import start and when listing Runs so the UI doesn't stay on RUNNING.
 */
export async function healStuckImportRuns(ctx: Ctx): Promise<void> {
  const runs = await ctx.db.listRuns();
  const cutoff = Date.now() - 5 * 60 * 1000;
  for (const r of runs) {
    if (r.provider !== "import" || r.status !== "running") continue;
    const started = Date.parse(r.createdAt);
    if (!Number.isFinite(started) || started > cutoff) continue;
    // Client dropped after chunks wrote — run.leadCount is updated each chunk.
    if (r.leadCount > 0) {
      await ctx.db.updateRun(r.id, {
        status: "complete",
        leadCount: r.leadCount,
        error: r.error,
        completedAt: nowIso(),
      });
    } else {
      await ctx.db.updateRun(r.id, {
        status: "failed",
        error: "Import timed out — re-upload the file to retry.",
        completedAt: nowIso(),
      });
    }
  }
}

/** Mark abandoned search runs (worker kill / client drop) as failed. */
export async function healStuckSearchRuns(ctx: Ctx): Promise<void> {
  const runs = await ctx.db.listRuns();
  const cutoff = Date.now() - 10 * 60 * 1000;
  for (const r of runs) {
    if (r.provider === "import" || r.status !== "running") continue;
    const started = Date.parse(r.createdAt);
    if (!Number.isFinite(started) || started > cutoff) continue;
    await ctx.db.updateRun(r.id, {
      status: "failed",
      error: "Search timed out — try again.",
      completedAt: nowIso(),
    });
  }
}

/**
 * Generate a default outreach pitch from the user's company website (real AI only).
 * Workers AI → Groq → Gemini. Never invents a heuristic pitch (ADR 0013).
 */
export async function generatePitchFromWebsite(
  _ctx: Ctx,
  input: { website: string; companyName?: string },
): Promise<{ pitch: string; provider: string }> {
  let url = input.website.trim();
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  try {
    new URL(url);
  } catch {
    throw new Error("Enter a valid website URL.");
  }

  const { fetchPublicPageText } = await import("@/lib/ai/fetch-page");
  const { generateDefaultPitch } = await import("@/lib/ai/generate");
  const { aiAvailable } = await import("@/lib/ai/chat");

  let pageText: string;
  try {
    pageText = await fetchPublicPageText(url);
  } catch (err) {
    throw new Error(
      err instanceof Error
        ? err.message
        : "Could not fetch that website. Check the URL and try again.",
    );
  }

  if (!(await aiAvailable())) {
    throw new Error(
      "No AI available. On Cloudflare, redeploy so the Workers AI binding is live. Locally set CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN, or GROQ_API_KEY / GEMINI_API_KEY.",
    );
  }

  const result = await generateDefaultPitch({
    website: url,
    companyName: input.companyName?.trim() || undefined,
    pageText,
  });
  if (result) return { pitch: result.pitch, provider: result.provider };

  throw new Error(
    "AI could not generate a pitch from that site. Check Workers AI / Groq / Gemini credentials and try again, or write the pitch manually.",
  );
}

/** Platform-wide admin Users table (caller must gate on isAdminSession). */
export async function listAdminUsers(ctx: Ctx): Promise<AdminUserRow[]> {
  const [workspaces, counts, authUsers, firecrawlCredits] = await Promise.all([
    ctx.db.listWorkspaces(),
    ctx.db.adminCountByWorkspace(),
    ctx.db.listAuthUsers(),
    getFirecrawlRemainingCredits(),
  ]);
  const emailByUserId = new Map(
    authUsers.map((u) => [u.id, { email: u.email, name: u.name }] as const),
  );
  // Platform admins are operators, not tracked tenants.
  const adminUserIds = new Set(
    authUsers.filter((u) => u.isAdmin).map((u) => u.id),
  );

  return workspaces
    .filter((w) => !w.ownerUserId || !adminUserIds.has(w.ownerUserId))
    .map((w) => {
      const plan = getPlan(w.planId);
      const owner = w.ownerUserId ? emailByUserId.get(w.ownerUserId) : undefined;
      const insider = w.planId === "insider";
      return {
        workspaceId: w.id,
        workspaceName: w.name,
        ownerUserId: w.ownerUserId,
        ownerEmail: owner?.email ?? null,
        ownerName: owner?.name ?? null,
        planId: w.planId,
        leadsUsedThisMonth: w.leadsUsedThisMonth,
        leadsLimit: insider
          ? (firecrawlCredits ?? 0)
          : plan.leadCreditsPerMonth,
        firecrawlCreditsRemaining: insider ? firecrawlCredits : null,
        sendsUsedThisMonth: w.sendsUsedThisMonth,
        sendsLimit: plan.sendsPerMonth,
        verifiesUsedToday: w.verifiesUsedToday,
        verifiesLimit: plan.verifiesPerDay,
        leadCount: counts.leads[w.id] ?? 0,
        sentCount: counts.sent[w.id] ?? 0,
        runCount: counts.runs[w.id] ?? 0,
        stripeCustomerId: w.stripeCustomerId,
        hasMailbox: Boolean(w.connectedMailbox),
        hasEasySendKey: workspaceHasEasySendKey(w),
        emailVerifyEnabled: w.emailVerifyEnabled !== false,
        findLeadsEnabled: w.findLeadsEnabled !== false,
        createdAt: w.createdAt,
        updatedAt: w.updatedAt,
      };
    });
}

/** Platform-wide admin overview (caller must gate on isAdminSession). */
export async function getAdminPlatformStats(ctx: Ctx): Promise<AdminPlatformStats> {
  const users = await listAdminUsers(ctx);
  const authUsers = await ctx.db.listAuthUsers();
  const byPlan: Record<PlanId, number> = {
    free: 0,
    starter: 0,
    pro: 0,
    agency: 0,
    insider: 0,
  };
  let totalLeads = 0;
  let totalSendsLifetime = 0;
  let totalRuns = 0;
  let leadsUsedThisMonth = 0;
  let sendsUsedThisMonth = 0;
  let verifiesUsedToday = 0;
  let paidWorkspaceCount = 0;
  let withStripeCustomer = 0;
  let withMailbox = 0;
  let withEasySendKey = 0;

  for (const u of users) {
    byPlan[u.planId] = (byPlan[u.planId] ?? 0) + 1;
    totalLeads += u.leadCount;
    totalSendsLifetime += u.sentCount;
    totalRuns += u.runCount;
    leadsUsedThisMonth += u.leadsUsedThisMonth;
    sendsUsedThisMonth += u.sendsUsedThisMonth;
    verifiesUsedToday += u.verifiesUsedToday;
    if (isPaidPlan(u.planId)) paidWorkspaceCount += 1;
    if (u.stripeCustomerId) withStripeCustomer += 1;
    if (u.hasMailbox) withMailbox += 1;
    if (u.hasEasySendKey) withEasySendKey += 1;
  }

  const recentSignups = [...users]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 8);

  const nonAdminAuthUsers = authUsers.filter((u) => !u.isAdmin);

  return {
    workspaceCount: users.length,
    userCount:
      nonAdminAuthUsers.length || users.filter((u) => u.ownerUserId).length,
    totalLeads,
    totalSendsLifetime,
    totalRuns,
    leadsUsedThisMonth,
    sendsUsedThisMonth,
    verifiesUsedToday,
    byPlan,
    paidWorkspaceCount,
    withStripeCustomer,
    withMailbox,
    withEasySendKey,
    recentSignups,
  };
}

/**
 * Wipe a workspace’s data + row and (when present) the Auth.js owner.
 * Used by self-serve account deletion and admin user delete.
 * Does not delete platform admins. Cancels Stripe subscription best-effort first.
 */
export async function deleteWorkspaceAccount(
  ctx: Ctx,
  workspaceId: string,
): Promise<void> {
  const { LOCAL_WORKSPACE_ID } = await import("@/lib/db");
  if (workspaceId === LOCAL_WORKSPACE_ID) {
    throw new Error("Cannot delete the local demo workspace");
  }
  const ws = await ctx.db.getWorkspace(workspaceId);
  if (!ws) throw new NotFoundError("Workspace not found");

  if (ws.ownerUserId) {
    const authUsers = await ctx.db.listAuthUsers();
    const owner = authUsers.find((u) => u.id === ws.ownerUserId);
    if (owner?.isAdmin) {
      throw new Error("Cannot delete a platform admin account");
    }
  }

  await cancelWorkspaceBilling(ws);

  const scoped = ctx.scopeToWorkspace(workspaceId);
  await scoped.clearWorkspaceData();
  if (ws.ownerUserId) {
    await ctx.db.deleteAuthUser(ws.ownerUserId);
  }
  await ctx.db.deleteWorkspace(workspaceId);
}

/** Self-serve: delete the signed-in user’s workspace + auth identity. */
export async function deleteOwnAccount(ctx: Ctx): Promise<void> {
  await deleteWorkspaceAccount(ctx, ctx.workspaceId);
}

async function findContactAccess(
  ctx: Ctx,
  contactId: string,
): Promise<{ contact: Contact; db: LeadRepository } | null> {
  const owned = await ctx.db.getContact(contactId);
  if (owned) return { contact: owned, db: ctx.db };
  if (!ctx.userId) return null;
  const sharedIds = await ctx.db.listBoardIdsForMember(ctx.userId);
  for (const bid of sharedIds) {
    const access = await resolveBoardAccess(ctx, bid);
    if (!access) continue;
    const found = await access.db.getContact(contactId);
    if (found) return { contact: found, db: access.db };
  }
  return null;
}

/** Board-scoped collaborators (ADR 0036). `boardId` null/"all" → every accessible board. */
export async function listContacts(
  ctx: Ctx,
  boardId?: string | null,
): Promise<Contact[]> {
  if (boardId && boardId !== "all") {
    const access = await resolveBoardAccess(ctx, boardId);
    if (!access) return [];
    return access.db.listContacts(boardId);
  }
  const owned = await ctx.db.listContacts();
  if (!ctx.userId) return owned;
  const sharedIds = await ctx.db.listBoardIdsForMember(ctx.userId);
  const extra: Contact[] = [];
  for (const bid of sharedIds) {
    const access = await resolveBoardAccess(ctx, bid);
    if (!access || access.board.workspaceId === ctx.workspaceId) continue;
    extra.push(...(await access.db.listContacts(bid)));
  }
  return [...owned, ...extra].sort((a, b) => {
    const byCreated = b.createdAt.localeCompare(a.createdAt);
    if (byCreated !== 0) return byCreated;
    return b.id.localeCompare(a.id);
  });
}

export async function createContact(
  ctx: Ctx,
  input: {
    boardId: string;
    name: string;
    organization?: string | null;
    email?: string | null;
    phone?: string | null;
    location?: string | null;
  },
): Promise<Contact> {
  const access = await resolveBoardAccess(ctx, input.boardId);
  if (!access) throw new NotFoundError("Board not found");
  const name = input.name.trim();
  if (!name) throw new Error("Name is required");
  const contact: Contact = {
    id: newId("contact"),
    workspaceId: access.board.workspaceId,
    boardId: access.board.id,
    name,
    organization: input.organization?.trim() || null,
    email: parseRecipientEmail(input.email?.trim() ?? "") ?? null,
    phone: input.phone?.trim() || null,
    location: input.location?.trim() || null,
    followUps: [],
    createdAt: nowIso(),
  };
  return access.db.createContact(contact);
}

export async function updateContact(
  ctx: Ctx,
  contactId: string,
  patch: {
    name?: string;
    organization?: string | null;
    email?: string | null;
    phone?: string | null;
    location?: string | null;
    followUps?: FollowUp[];
  },
): Promise<Contact | null> {
  const found = await findContactAccess(ctx, contactId);
  if (!found) return null;
  const next: Partial<Contact> = { ...patch };
  if (next.name !== undefined) {
    const name = next.name.trim();
    if (!name) throw new Error("Name is required");
    next.name = name;
  }
  if (next.organization !== undefined) {
    next.organization = next.organization?.trim() || null;
  }
  if (next.email !== undefined) {
    const raw = next.email?.trim() || null;
    next.email = raw ? parseRecipientEmail(raw) : null;
  }
  if (next.phone !== undefined) {
    next.phone = next.phone?.trim() || null;
  }
  if (next.location !== undefined) {
    next.location = next.location?.trim() || null;
  }
  if (next.followUps) {
    next.followUps = next.followUps.map((f) => canonicalizeFollowUp(f));
    await reconcileTasksForFollowUps(
      found.db,
      {
        id: found.contact.id,
        workspaceId: found.contact.workspaceId,
        boardId: found.contact.boardId,
        followUps: next.followUps,
        contactId: found.contact.id,
      },
      next.followUps,
      { userId: ctx.userId, name: ctx.userName },
    );
  }
  return found.db.updateContact(contactId, next);
}

export async function deleteContact(
  ctx: Ctx,
  contactId: string,
): Promise<boolean> {
  const found = await findContactAccess(ctx, contactId);
  if (!found) return false;
  return found.db.deleteContact(contactId);
}

/** Admin: toggle Find leads (Search) for any workspace. */
export async function setFindLeadsEnabled(
  ctx: Ctx,
  workspaceId: string,
  enabled: boolean,
): Promise<void> {
  const existing = await ctx.db.getWorkspace(workspaceId);
  if (!existing) throw new NotFoundError("Workspace not found");
  await ctx.db.updateWorkspace(workspaceId, {
    findLeadsEnabled: enabled,
    updatedAt: nowIso(),
  });
}

export async function listLeadDocuments(
  ctx: Ctx,
  leadId: string,
): Promise<LeadDocument[]> {
  const found = await findLeadAccess(ctx, leadId);
  if (!found) throw new NotFoundError("Lead not found");
  return found.db.listLeadDocuments(leadId);
}

export async function addLeadDocument(
  ctx: Ctx,
  leadId: string,
  input: { name: string; mimeType?: string | null; bytes: Uint8Array },
): Promise<LeadDocument> {
  const found = await findLeadAccess(ctx, leadId);
  if (!found) throw new NotFoundError("Lead not found");
  if (found.lead.crmStage !== "closed") {
    throw new Error("Documents can only be added on closed leads.");
  }
  const name = sanitizeDocumentName(input.name);
  const mimeType = inferDocumentMime(name, input.mimeType);
  if (!isAllowedDocument(name, mimeType)) {
    throw new Error("That file type is not allowed.");
  }
  if (input.bytes.byteLength === 0) {
    throw new Error("File is empty.");
  }
  if (input.bytes.byteLength > LEAD_DOCUMENT_MAX_BYTES) {
    throw new Error("File is larger than 4 MB.");
  }
  const doc: LeadDocument = {
    id: newId("doc"),
    workspaceId: found.lead.workspaceId,
    leadId,
    name,
    mimeType,
    size: input.bytes.byteLength,
    createdAt: nowIso(),
  };
  return found.db.createLeadDocument(doc, input.bytes);
}

export async function getLeadDocumentFile(
  ctx: Ctx,
  leadId: string,
  docId: string,
): Promise<{ doc: LeadDocument; bytes: Uint8Array } | null> {
  const found = await findLeadAccess(ctx, leadId);
  if (!found) return null;
  const doc = await found.db.getLeadDocument(docId);
  if (!doc || doc.leadId !== leadId) return null;
  const bytes = await found.db.getLeadDocumentBytes(docId);
  if (!bytes) return null;
  return { doc, bytes };
}

export async function deleteLeadDocument(
  ctx: Ctx,
  leadId: string,
  docId: string,
): Promise<boolean> {
  const found = await findLeadAccess(ctx, leadId);
  if (!found) return false;
  const doc = await found.db.getLeadDocument(docId);
  if (!doc || doc.leadId !== leadId) return false;
  return found.db.deleteLeadDocument(docId);
}

async function findTaskAccess(
  ctx: Ctx,
  taskId: string,
): Promise<{ task: Task; db: LeadRepository } | null> {
  const owned = await ctx.db.getTask(taskId);
  if (owned) return { task: owned, db: ctx.db };
  if (!ctx.userId) return null;
  const sharedIds = await ctx.db.listBoardIdsForMember(ctx.userId);
  for (const bid of sharedIds) {
    const access = await resolveBoardAccess(ctx, bid);
    if (!access) continue;
    const found = await access.db.getTask(taskId);
    if (found) return { task: found, db: access.db };
  }
  return null;
}

export async function listTasks(
  ctx: Ctx,
  boardId?: string | null,
): Promise<Task[]> {
  if (boardId && boardId !== "all") {
    const access = await resolveBoardAccess(ctx, boardId);
    if (!access) return [];
    await backfillTasksFromJournal(access.db, boardId);
    return access.db.listTasks(boardId);
  }
  await backfillTasksFromJournal(ctx.db);
  const owned = await ctx.db.listTasks();
  if (!ctx.userId) return owned;
  const sharedIds = await ctx.db.listBoardIdsForMember(ctx.userId);
  const extra: Task[] = [];
  for (const bid of sharedIds) {
    const access = await resolveBoardAccess(ctx, bid);
    if (!access || access.board.workspaceId === ctx.workspaceId) continue;
    await backfillTasksFromJournal(access.db, bid);
    extra.push(...(await access.db.listTasks(bid)));
  }
  const byId = new Map<string, Task>();
  for (const t of [...owned, ...extra]) byId.set(t.id, t);
  return [...byId.values()].sort((a, b) => {
    const byUpdated = b.updatedAt.localeCompare(a.updatedAt);
    if (byUpdated !== 0) return byUpdated;
    return b.id.localeCompare(a.id);
  });
}

export async function createTask(
  ctx: Ctx,
  input: {
    boardId: string | null;
    title: string;
    ownerUserId?: string | null;
    ownerName?: string | null;
    assignees?: TaskAssignee[];
    deadline?: string | null;
    status?: TaskStatus;
    leadId?: string | null;
    contactId?: string | null;
  },
): Promise<Task> {
  const title = input.title.trim();
  if (!title) throw new Error("Title is required");

  let db = ctx.db;
  let workspaceId = ctx.workspaceId;
  let boardId = input.boardId;

  if (input.leadId) {
    const leadAccess = await findLeadAccess(ctx, input.leadId);
    if (!leadAccess) throw new NotFoundError("Lead not found");
    db = leadAccess.db;
    workspaceId = leadAccess.lead.workspaceId;
    boardId = leadAccess.lead.boardId;
  } else if (input.contactId) {
    const contactAccess = await findContactAccess(ctx, input.contactId);
    if (!contactAccess) throw new NotFoundError("Contact not found");
    db = contactAccess.db;
    workspaceId = contactAccess.contact.workspaceId;
    boardId = contactAccess.contact.boardId;
  } else if (boardId) {
    const access = await resolveBoardAccess(ctx, boardId);
    if (!access) throw new NotFoundError("Board not found");
      db = access.db;
    workspaceId = access.board.workspaceId;
  } else {
    throw new Error("Pick a board or link a lead");
  }

  const now = nowIso();
  const status = input.status ?? "todo";
  const fromJournal = !!(input.leadId || input.contactId);
  const assignees = resolveTaskAssignees(input, ctx, fromJournal);
  const { ownerUserId, ownerName } = syncOwnerFromAssignees(assignees);
  const journalId = input.leadId || input.contactId ? newId("fu") : null;
  const task: Task = {
    id: newId("task"),
    workspaceId,
    boardId,
    title,
    ownerUserId,
    ownerName,
    assignees,
    deadline: input.deadline ?? null,
    status,
    leadId: input.leadId ?? null,
    contactId: input.contactId ?? null,
    journalFollowUpId: journalId,
    createdAt: now,
    updatedAt: now,
  };

  const created = await db.createTask(task);

  if (input.leadId) {
    const lead = (await findLeadAccess(ctx, input.leadId))!.lead;
    const followUps = appendJournalTaskLine(
      lead.followUps ?? [],
      created,
      ownerName,
    );
    await updateLeadCrm(ctx, input.leadId, { followUps });
    return (await findTaskAccess(ctx, created.id))?.task ?? created;
  }
  if (input.contactId) {
    const contact = (await findContactAccess(ctx, input.contactId))!.contact;
    const followUps = appendJournalTaskLine(
      contact.followUps ?? [],
      created,
      ownerName,
    );
    await updateContact(ctx, input.contactId, { followUps });
    return (await findTaskAccess(ctx, created.id))?.task ?? created;
  }

  return created;
}

function resolveTaskAssignees(
  input: {
    assignees?: TaskAssignee[];
    ownerUserId?: string | null;
    ownerName?: string | null;
  },
  ctx: Ctx,
  fromJournal: boolean,
): TaskAssignee[] {
  if (input.assignees !== undefined) {
    return sanitizeAssignees(input.assignees);
  }
  if (input.ownerUserId !== undefined || input.ownerName !== undefined) {
    const name = input.ownerName?.trim();
    if (!name && !input.ownerUserId) return [];
    return [{ userId: input.ownerUserId ?? null, name: name || "Member" }];
  }
  if (fromJournal) {
    const name =
      ctx.userName?.trim() || ctx.userEmail?.split("@")[0]?.trim() || null;
    if (!name && !ctx.userId) return [];
    return [{ userId: ctx.userId ?? null, name: name || "You" }];
  }
  return [];
}

export async function updateTask(
  ctx: Ctx,
  taskId: string,
  patch: {
    title?: string;
    ownerUserId?: string | null;
    ownerName?: string | null;
    assignees?: TaskAssignee[];
    deadline?: string | null;
    status?: TaskStatus;
    leadId?: string | null;
    contactId?: string | null;
  },
): Promise<Task | null> {
  const found = await findTaskAccess(ctx, taskId);
  if (!found) return null;

  const next: Partial<Task> = { ...patch, updatedAt: nowIso() };
  if (next.title !== undefined) {
    const title = next.title.trim();
    if (!title) throw new Error("Title is required");
    next.title = title;
  }
  if (next.assignees !== undefined) {
    next.assignees = sanitizeAssignees(next.assignees);
    const synced = syncOwnerFromAssignees(next.assignees);
    next.ownerUserId = synced.ownerUserId;
    next.ownerName = synced.ownerName;
  } else if (next.ownerName !== undefined || next.ownerUserId !== undefined) {
    next.ownerName = next.ownerName?.trim() || null;
    if (next.ownerName || next.ownerUserId) {
      next.assignees = [
        { userId: next.ownerUserId ?? null, name: next.ownerName || "Member" },
      ];
    } else {
      next.assignees = [];
      next.ownerUserId = null;
      next.ownerName = null;
    }
  }

  const updated = await found.db.updateTask(taskId, next);
  if (!updated) return null;

  if (updated.leadId) {
    const leadAccess = await findLeadAccess(ctx, updated.leadId);
    if (leadAccess) {
      const patched = patchFollowUpFromTask(
        leadAccess.lead.followUps ?? [],
        updated,
      );
      if (patched) {
        const tasks = (await leadAccess.db.listTasks(leadAccess.lead.boardId)).filter(
          (t) => t.leadId === updated.leadId,
        );
        await leadAccess.db.updateLead(updated.leadId, {
          followUps: patched,
          waitingOnUs: leadWaitingOnUs(patched, tasks),
        });
      } else {
        const waiting = await computeLeadWaitingOnUs(leadAccess.db, {
          id: updated.leadId,
          followUps: leadAccess.lead.followUps,
        });
        await leadAccess.db.updateLead(updated.leadId, { waitingOnUs: waiting });
      }
    }
  } else if (updated.contactId) {
    const contactAccess = await findContactAccess(ctx, updated.contactId);
    if (contactAccess) {
      const patched = patchFollowUpFromTask(
        contactAccess.contact.followUps ?? [],
        updated,
      );
      if (patched) {
        await contactAccess.db.updateContact(updated.contactId, {
          followUps: patched,
        });
      }
    }
  }

  return updated;
}

export async function deleteTask(
  ctx: Ctx,
  taskId: string,
): Promise<boolean> {
  const found = await findTaskAccess(ctx, taskId);
  if (!found) return false;
  if (found.task.boardId) {
  }

  if (found.task.leadId) {
    const leadAccess = await findLeadAccess(ctx, found.task.leadId);
    if (leadAccess) {
      const next = removeFollowUpForTask(
        leadAccess.lead.followUps ?? [],
        found.task,
      );
      if (next) {
        const tasks = (await leadAccess.db.listTasks(leadAccess.lead.boardId)).filter(
          (t) => t.leadId === found.task.leadId && t.id !== taskId,
        );
        await leadAccess.db.updateLead(found.task.leadId, {
          followUps: next,
          waitingOnUs: leadWaitingOnUs(next, tasks),
        });
      }
    }
  } else if (found.task.contactId) {
    const contactAccess = await findContactAccess(ctx, found.task.contactId);
    if (contactAccess) {
      const next = removeFollowUpForTask(
        contactAccess.contact.followUps ?? [],
        found.task,
      );
      if (next) {
        await contactAccess.db.updateContact(found.task.contactId, {
          followUps: next,
        });
      }
    }
  }

  return found.db.deleteTask(taskId);
}

async function enqueueFollowUpDrafts(
  ctx: Ctx,
  sent: Outreach,
  lead: Lead | null,
): Promise<void> {
  if (!lead) return;
  const board = lead.boardId
    ? ((await ctx.db.getBoard(lead.boardId)) ??
      (await ctx.db.getBoardAnywhere(lead.boardId)))
    : null;
  // Board one-shot follow-ups replace profile sequences while the toggle is on.
  if (board?.followupEnabled) return;
  const already = await ctx.db.listOpenSequenceDrafts(lead.id);
  if (already.length > 0) return;
  const ws = await ctx.db.getWorkspace(lead.workspaceId ?? ctx.workspaceId);
  const profileId = await profileIdForLead(ctx.db, lead);
  const profile = profileFromWorkspaceJson(ws?.outreachProfilesJson, profileId);
  if (!profile) return;
  const steps = sequenceForSegment(profile, lead.companyType);
  if (steps.length === 0) return;
  const sentAt = sent.sentAt ?? nowIso();
  const thread = threadHeaders({
    parentMessageId: sent.messageId,
    parentReferences: sent.referencesHeader,
  });
  const now = nowIso();
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]!;
    const draft = generateDraft(lead, (await ctx.db.getRun(lead.runId)) ?? {
      id: lead.runId,
      workspaceId: lead.workspaceId,
      boardId: lead.boardId,
      niche: "",
      location: lead.location,
      offerNotes: step.body,
      senderName: null,
      status: "complete",
      mode: "demo",
      provider: "import",
      leadCount: 0,
      error: null,
      createdAt: now,
      completedAt: now,
    }, {
      signOff: resolveSignature(profile),
      offerNotes: step.body,
      subjectTemplate: step.subject,
      staticBody: true,
      aiPersonalize: false,
    });
    await ctx.db.upsertOutreach({
      id: newId("out"),
      workspaceId: lead.workspaceId ?? ctx.workspaceId,
      leadId: lead.id,
      runId: lead.runId,
      toEmail: sent.toEmail,
      subject: draft.subject,
      body: draft.body,
      status: "draft",
      deliveryStatus: "unknown",
      sentAt: null,
      error: null,
      mailboxId: sent.mailboxId ?? null,
      mailboxEmail: sent.mailboxEmail ?? null,
      scheduledFor: followUpDueAt(sentAt, step.delayDays),
      sequenceStep: i + 1,
      inReplyTo: thread.inReplyTo,
      referencesHeader: thread.references,
      messageId: null,
      createdAt: now,
      updatedAt: now,
    });
  }
}

export async function cancelFollowUpSequence(
  ctx: Ctx,
  leadId: string,
): Promise<number> {
  const drafts = await ctx.db.listOpenSequenceDrafts(leadId);
  let n = 0;
  for (const d of drafts) {
    if (await ctx.db.deleteOutreach(d.id)) n++;
  }
  return n;
}

export async function bulkUpdateLeads(
  ctx: Ctx,
  input: {
    ids: string[];
    crmStage?: CrmStage;
    companyType?: string | null;
    addTags?: string[];
    removeTags?: string[];
    redraft?: boolean;
  },
): Promise<{ updated: number; redrafted: number }> {
  const ids = [...new Set(input.ids.map((id) => id.trim()).filter(Boolean))].slice(
    0,
    500,
  );
  if (ids.length === 0) throw new Error("No lead ids");
  const patches: Array<{ id: string; patch: Partial<Lead> }> = [];
  for (const id of ids) {
    const found = await findLeadAccess(ctx, id);
    if (!found) continue;
    if (found.access !== "owner" && found.access !== "editor") continue;
    const lead = found.lead;
    const patch: Partial<Lead> = {};
    if (input.crmStage) patch.crmStage = input.crmStage;
    if (input.companyType !== undefined) {
      patch.companyType = input.companyType?.trim() || null;
    }
    if (input.addTags?.length || input.removeTags?.length) {
      const remove = new Set(
        (input.removeTags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean),
      );
      const next = [
        ...lead.tags.filter((t) => !remove.has(t.trim().toLowerCase())),
        ...(input.addTags ?? []).map((t) => t.trim()).filter(Boolean),
      ];
      patch.tags = [...new Set(next)];
    }
    if (Object.keys(patch).length > 0) patches.push({ id, patch });
    if (
      input.crmStage &&
      shouldCancelSequence({ crmStage: input.crmStage })
    ) {
      await cancelFollowUpSequence({ ...ctx, db: found.db }, id);
    }
  }
  const updated = patches.length > 0 ? await ctx.db.updateLeads(patches) : 0;
  let redrafted = 0;
  if (input.redraft) {
    for (const id of ids) {
      const row = await draftOutreach(ctx, id);
      if (row) redrafted++;
    }
  }
  return { updated, redrafted };
}

async function firstSentOutreach(
  db: LeadRepository,
  leadId: string,
): Promise<Outreach | null> {
  const rows = await db.listOutreachByLeadIds([leadId]);
  const sent = rows
    .filter((o) => o.status === "sent" && (o.sequenceStep ?? 0) === 0)
    .sort((a, b) => (a.sentAt ?? "").localeCompare(b.sentAt ?? ""));
  return sent[0] ?? null;
}

async function followUpSkipForLead(
  ctx: Ctx,
  outreach: Outreach,
  lead: Lead | null,
  board: Board | null,
): Promise<ReturnType<typeof followUpSkipReason>> {
  const parent = await firstSentOutreach(ctx.db, outreach.leadId);
  const rows = await ctx.db.listOutreachByLeadIds([outreach.leadId]);
  const alreadyFollowedUp = rows.some(
    (o) =>
      o.id !== outreach.id &&
      (o.sequenceStep ?? 0) > 0 &&
      o.status === "sent",
  );
  return followUpSkipReason({
    followupEnabled: board?.followupEnabled === true,
    deliveryStatus: parent?.deliveryStatus ?? outreach.deliveryStatus,
    complainedAt: parent?.complainedAt ?? outreach.complainedAt,
    crmStage: lead?.crmStage,
    alreadyFollowedUp,
    dueAt: outreach.scheduledFor,
  });
}

async function poolCapForProfile(
  ctx: Ctx,
  profileId: string | null,
): Promise<number | null> {
  if (!profileId) return null;
  const mailboxes = await ctx.db.listMailboxes(profileId);
  if (mailboxes.length === 0) return null;
  const day = madridDay();
  return mailboxes
    .filter((m) => m.enabled)
    .reduce((sum, m) => sum + effectiveCap(m, day).cap, 0);
}

async function dailyCapBlock(
  ctx: Ctx,
  opts: {
    board: Board | null;
    profileId: string | null;
    followUpSend: boolean;
  },
): Promise<string | null> {
  if (!opts.board?.followupEnabled) return null;
  const poolCap = await poolCapForProfile(ctx, opts.profileId);
  const cap = boardDailyCap({
    poolCap,
    boardDailySendCap: opts.board.dailySendCap,
  });
  const sentToday = await ctx.db.countSentSince(madridDayStartIso(), {
    boardId: opts.board.id,
  });
  if (opts.followUpSend) {
    if (!canSendFollowUpToday({ cap, sentToday })) {
      return `Daily send cap reached (${cap}/day). Follow-ups share this limit with new leads.`;
    }
    return null;
  }
  const due = await listDueFollowUps(ctx, opts.board.id);
  if (
    !canSendNewLeadToday({
      cap,
      sentToday,
      dueFollowUps: due.length,
    })
  ) {
    const reserved = remainingSlotsForNewLeads({
      cap,
      sentToday,
      dueFollowUps: due.length,
    });
    return `Daily send cap reached (${cap}/day). ${due.length} follow-up${due.length === 1 ? "" : "s"} due today go first; ${reserved} slot${reserved === 1 ? "" : "s"} left for new leads.`;
  }
  return null;
}

async function enqueueBoardFollowUp(
  ctx: Ctx,
  sent: Outreach,
  lead: Lead | null,
): Promise<void> {
  if (!lead?.boardId) return;
  const board =
    (await ctx.db.getBoard(lead.boardId)) ??
    (await ctx.db.getBoardAnywhere(lead.boardId));
  if (!board?.followupEnabled) return;
  const already = await ctx.db.listOpenSequenceDrafts(lead.id);
  if (already.length > 0) return;
  const rows = await ctx.db.listOutreachByLeadIds([lead.id]);
  if (rows.some((o) => (o.sequenceStep ?? 0) > 0 && o.status === "sent")) {
    return;
  }
  const thread = followUpThreadHeaders(sent);
  const now = nowIso();
  await ctx.db.upsertOutreach({
    id: newId("out"),
    workspaceId: lead.workspaceId ?? ctx.workspaceId,
    leadId: lead.id,
    runId: lead.runId,
    toEmail: sent.toEmail,
    subject: followUpSubject(sent.subject),
    body: renderFollowupTemplate(board.followupTemplate, {
      company: lead.company,
      contact: lead.contactName,
    }),
    status: "draft",
    deliveryStatus: "unknown",
    sentAt: null,
    error: null,
    mailboxId: sent.mailboxId ?? null,
    mailboxEmail: sent.mailboxEmail ?? null,
    scheduledFor: dueAtForFirstSend(
      sent.sentAt ?? now,
      board.followupDelayDays,
    ),
    sequenceStep: 1,
    inReplyTo: thread.inReplyTo,
    referencesHeader: thread.references,
    messageId: null,
    rfcMessageId: null,
    createdAt: now,
    updatedAt: now,
  });
}

export interface DueFollowUp {
  leadId: string;
  outreachId: string;
  company: string;
  contactName: string | null;
  toEmail: string | null;
  subject: string;
  body: string;
  dueAt: string | null;
  boardId: string;
}

export async function listDueFollowUps(
  ctx: Ctx,
  boardId: string,
): Promise<DueFollowUp[]> {
  const access = await resolveBoardAccess(ctx, boardId);
  if (!access) throw new NotFoundError("Board not found");
  if (!access.board.followupEnabled) return [];
  const leads = await access.db.listLeads({ boardId });
  const rows = await access.db.listOutreachByLeadIds(leads.map((l) => l.id));
  const byLead = new Map<string, Outreach[]>();
  for (const row of rows) {
    const list = byLead.get(row.leadId) ?? [];
    list.push(row);
    byLead.set(row.leadId, list);
  }
  const now = nowIso();
  const due: DueFollowUp[] = [];
  for (const lead of leads) {
    const list = byLead.get(lead.id) ?? [];
    const draft = list.find(
      (o) =>
        (o.sequenceStep ?? 0) > 0 &&
        (o.status === "draft" || o.status === "approved" || o.status === "failed"),
    );
    if (!draft) continue;
    const parent = list.find(
      (o) => o.status === "sent" && (o.sequenceStep ?? 0) === 0,
    );
    const skip = followUpSkipReason({
      followupEnabled: true,
      deliveryStatus: parent?.deliveryStatus,
      complainedAt: parent?.complainedAt,
      crmStage: lead.crmStage,
      alreadyFollowedUp: list.some(
        (o) => (o.sequenceStep ?? 0) > 0 && o.status === "sent",
      ),
      dueAt: draft.scheduledFor,
      nowIso: now,
    });
    if (skip) continue;
    due.push({
      leadId: lead.id,
      outreachId: draft.id,
      company: lead.company,
      contactName: lead.contactName,
      toEmail: draft.toEmail,
      subject: draft.subject,
      body: draft.body,
      dueAt: draft.scheduledFor ?? null,
      boardId,
    });
  }
  return due.sort((a, b) => (a.dueAt ?? "").localeCompare(b.dueAt ?? ""));
}

export async function markBoardReplyInbound(
  ctx: Ctx,
  outreachId: string,
): Promise<void> {
  const outreach = await ctx.db.getOutreach(outreachId);
  if (!outreach) return;
  const lead = await ctx.db.getLead(outreach.leadId);
  if (!lead?.boardId) return;
  const board =
    (await ctx.db.getBoard(lead.boardId)) ??
    (await ctx.db.getBoardAnywhere(lead.boardId));
  if (!board || board.replyInboundSeenAt) return;
  await ctx.db.updateBoard(board.id, {
    replyInboundSeenAt: nowIso(),
    updatedAt: nowIso(),
  });
}

export async function drainScheduledOutreach(
  ctx: Ctx,
  limit = 10,
): Promise<{ sent: number; skipped: number; errors: number }> {
  const due = await ctx.db.listDueScheduledOutreach(nowIso(), limit);
  let sent = 0;
  let skipped = 0;
  let errors = 0;
  for (const row of due) {
    // Follow-up drafts become due on their delay date but still need a human
    // Send click (ADR 0029). Drain only executes rows a human already queued
    // via Send with the Madrid window (sequence_step 0 or explicit queue).
    if ((row.sequenceStep ?? 0) > 0) {
      skipped++;
      continue;
    }
    const result = await sendApprovedOutreach(ctx, row.id, { drain: true });
    if (result.ok) sent++;
    else errors++;
  }
  return { sent, skipped, errors };
}

export async function listWorkspaceApiKeys(ctx: Ctx) {
  const { toPublicApiKey } = await import("@/lib/api-keys");
  const rows = await ctx.db.listApiKeys();
  return rows.filter((k) => !k.revokedAt).map(toPublicApiKey);
}

export async function findDuplicateLeads(
  ctx: Ctx,
  probe: DuplicateProbe,
  opts?: { boardId?: string | null; excludeId?: string | null },
): Promise<DuplicateMatch[]> {
  const leads = await ctx.db.listLeads(
    opts?.boardId ? { boardId: opts.boardId } : undefined,
  );
  return findDuplicateMatches(leads, probe, {
    excludeId: opts?.excludeId,
    boardId: opts?.boardId,
  });
}

export async function searchLeads(
  ctx: Ctx,
  query: string,
  opts?: { boardId?: string | null; limit?: number },
) {
  const leads = await ctx.db.listLeads(
    opts?.boardId ? { boardId: opts.boardId } : undefined,
  );
  return rankLeadSearch(leads, query, opts?.limit ?? 20).map(({ lead, score }) => ({
    id: lead.id,
    boardId: lead.boardId,
    company: lead.company,
    contactName: lead.contactName,
    emails: lead.emails,
    phones: lead.phones,
    website: lead.website,
    crmStage: lead.crmStage,
    score,
  }));
}

export async function createWorkspaceApiKey(
  ctx: Ctx,
  input: { name: string; scopes: string[] },
) {
  const { mintApiKey, toPublicApiKey } = await import("@/lib/api-keys");
  const { record, secret } = await mintApiKey({
    workspaceId: ctx.workspaceId,
    name: input.name,
    scopes: input.scopes,
  });
  await ctx.db.saveApiKey(record);
  return { key: toPublicApiKey(record), secret };
}

export async function revokeWorkspaceApiKey(ctx: Ctx, id: string) {
  return ctx.db.revokeApiKey(id);
}
