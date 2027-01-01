import type {
  Board,
  BoardInvite,
  BoardLock,
  Deletion,
  BoardMember,
  BoardMemberRole,
  Contact,
  Lead,
  LeadDocument,
  Outreach,
  Run,
  Task,
  Workspace,
} from "@/lib/types";
import type { SmtpMailbox } from "@/lib/email/mailbox-pool";
import type { LeadHydrateLane } from "@/lib/lead-lanes";
import type { WorkspaceApiKey } from "@/lib/api-keys";
import type { ConversionFunnel } from "@/lib/types";
import type { ImportDedupeKeys } from "@/lib/import-dedupe";
import { JsonStore } from "./json-store";
import { D1Store, type D1Database } from "./d1-store";

/** The implicit single-tenant workspace used in local dev / demo mode. */
export const LOCAL_WORKSPACE_ID = "local";

/**
 * Repository abstraction for persistence.
 *
 * The app only ever talks to this interface, never to a concrete store. The
 * concrete backend is chosen by getDb():
 *
 *  • D1Store  — selected when a Cloudflare D1Database binding is passed in.
 *               In production (Workers + OpenNext), API routes call:
 *                 import { getRequestContext } from "@opennextjs/cloudflare";
 *                 const db = getDb(getRequestContext().env.DB);
 *               That wiring happens in the Cloudflare deploy phase (Phase 4).
 *
 *  • JsonStore — the zero-key default used in local dev, demo mode, and CI.
 *               Works offline with no external services (constitution Art. I.2).
 *
 * No binding is needed today: local dev always lands on JsonStore. Adding the
 * D1 binding at deploy time is a one-liner in each API route — no service or
 * UI changes required.
 */
export interface LeadListFilter {
  runId?: string;
  boardId?: string;
  /** Max rows to return (progressive board hydrate). */
  limit?: number;
  /** Skip first N rows (with `limit`). */
  offset?: number;
  /** Pipeline / Outreach hydrate lane (with `limit`/`offset` per lane). */
  lane?: LeadHydrateLane;
  /**
   * `card` skips about/notes/tags/fit/source so board pages stay small.
   * Default `full` for import dedupe / board-move (needs every column).
   */
  columns?: "card" | "full";
  /** Keep leads whose conversation step is one of these. */
  conversationSteps?: string[];
}

export interface LeadRepository {
  // Workspaces (tenant + plan + usage). NOT workspace-scoped: these operate on
  // the workspaces table directly by id/owner/customer.
  getWorkspace(id: string): Promise<Workspace | null>;
  getWorkspaceByOwner(ownerUserId: string): Promise<Workspace | null>;
  getWorkspaceByStripeCustomer(customerId: string): Promise<Workspace | null>;
  createWorkspace(workspace: Workspace): Promise<Workspace>;
  updateWorkspace(id: string, patch: Partial<Workspace>): Promise<Workspace | null>;
  /**
   * Atomically bump usage counters (`SET x = x + ?`) so concurrent Workers
   * isolates cannot lose increments via read-modify-write.
   */
  incrementWorkspaceUsage(
    id: string,
    patch: { leads?: number; sends?: number; verifies?: number },
  ): Promise<void>;
  /** All workspaces (admin). Not scoped. */
  listWorkspaces(): Promise<Workspace[]>;
  /**
   * Cross-workspace counts for admin dashboards.
   * Keys are workspace ids.
   */
  adminCountByWorkspace(): Promise<{
    leads: Record<string, number>;
    sent: Record<string, number>;
    runs: Record<string, number>;
  }>;
  /** Auth.js users table (D1) or derived from workspaces (JSON). */
  listAuthUsers(): Promise<
    Array<{
      id: string;
      email: string | null;
      name: string | null;
      isAdmin: boolean;
    }>
  >;

  // Boards (named lead collections — ADR 0014)
  createBoard(board: Board): Promise<Board>;
  updateBoard(id: string, patch: Partial<Board>): Promise<Board | null>;
  getBoard(id: string): Promise<Board | null>;
  /** Cross-workspace board lookup (sharing). */
  getBoardAnywhere(id: string): Promise<Board | null>;
  listBoards(): Promise<Board[]>;
  deleteBoard(id: string): Promise<boolean>;

  // Board sharing (ADR 0015) — not workspace-scoped
  listBoardMembers(boardId: string): Promise<BoardMember[]>;
  upsertBoardMember(member: BoardMember): Promise<BoardMember>;
  removeBoardMember(boardId: string, userId: string): Promise<boolean>;
  listBoardIdsForMember(userId: string): Promise<string[]>;
  createBoardInvite(invite: BoardInvite): Promise<BoardInvite>;
  updateBoardInvite(
    id: string,
    patch: Partial<BoardInvite>,
  ): Promise<BoardInvite | null>;
  getBoardInvite(id: string): Promise<BoardInvite | null>;
  listPendingInvitesForEmail(email: string): Promise<BoardInvite[]>;
  listPendingInvitesForBoard(boardId: string): Promise<BoardInvite[]>;
  getBoardLock(boardId: string): Promise<BoardLock | null>;
  /** Active (non-expired) locks for the given board ids. */
  listBoardLocks(boardIds: string[]): Promise<BoardLock[]>;
  upsertBoardLock(lock: BoardLock): Promise<BoardLock>;
  /**
   * Atomically take/refresh the board lock unless ANOTHER user holds an
   * unexpired one. Purges expired rows. Returns the foreign holder on
   * conflict, or null when `lock` was written.
   */
  tryAcquireBoardLock(lock: BoardLock, nowIso: string): Promise<BoardLock | null>;
  clearBoardLock(boardId: string, userId?: string): Promise<boolean>;
  /** Extend the caller's own lock (heartbeat). False when it is no longer theirs. */
  renewBoardLock(boardId: string, userId: string, expiresAt: string): Promise<boolean>;
  /** Append tombstones and prune rows older than `pruneBeforeIso`. */
  recordDeletions(rows: Deletion[], pruneBeforeIso: string): Promise<void>;
  /** Tombstones newer than `sinceIso` for the given boards and/or entity ids. */
  listDeletions(filter: {
    boardIds?: string[];
    entityIds?: string[];
    sinceIso: string;
  }): Promise<Deletion[]>;
  /** Last time this user opened each lead's notes. Missing ids were never seen. */
  listLeadNoteSeen(
    userId: string,
    leadIds: string[],
  ): Promise<Record<string, string>>;
  setLeadNoteSeen(userId: string, leadId: string, seenAt: string): Promise<void>;
  /**
   * Per-board lead counts for the current workspace (GROUP BY — no full row load).
   */
  countLeadsByBoard(): Promise<
    Record<
      string,
      { total: number; contacted: number; sent: number; closed: number }
    >
  >;
  /** Role when user is a member; null if not. */
  getMemberRole(boardId: string, userId: string): Promise<BoardMemberRole | null>;

  // Runs
  createRun(run: Run): Promise<Run>;
  updateRun(id: string, patch: Partial<Run>): Promise<Run | null>;
  getRun(id: string): Promise<Run | null>;
  listRuns(): Promise<Run[]>;
  /** Latest run for board chrome (optional board filter). */
  getLatestRun(opts?: {
    boardId?: string | null;
    status?: Run["status"];
  }): Promise<Run | null>;

  // Leads
  createLeads(leads: Lead[]): Promise<Lead[]>;
  updateLead(id: string, patch: Partial<Lead>): Promise<Lead | null>;
  /**
   * Compare-and-set write: applies only when the stored version still equals
   * `expectedVersion`. Returns false on a version mismatch, null when gone.
   */
  updateLeadIfVersion(
    id: string,
    patch: Partial<Lead>,
    expectedVersion: number,
  ): Promise<Lead | null | false>;
  /** True the first time `key` is claimed in this workspace (idempotency). */
  claimIdempotencyKey(key: string, scope: string, ttlMs?: number): Promise<boolean>;
  releaseIdempotencyKey(key: string): Promise<void>;
  /** Batch patch (one write / D1 batch) — used by chunked import merges. */
  updateLeads(
    patches: Array<{ id: string; patch: Partial<Lead> }>,
  ): Promise<number>;
  getLead(id: string): Promise<Lead | null>;
  listLeads(filter?: LeadListFilter): Promise<Lead[]>;
  /**
   * Board-scoped import candidates matching any of the given company keys,
   * website domains, or primary emails. Avoids loading the whole workspace.
   */
  findLeadsForImportDedupe(
    boardId: string,
    keys: ImportDedupeKeys,
  ): Promise<Lead[]>;
  /** Domain + email pairs for search dedupe without full lead bodies. */
  listLeadDedupeIndex(): Promise<Array<{ website: string | null; emails: string[] }>>;
  /** Optional: run several lead lists in one round trip (D1 batch). */
  listLeadsMany?(filters: LeadListFilter[]): Promise<Lead[][]>;
  /** Fast count for import progress (avoids loading every lead row). */
  countLeads(filter?: LeadListFilter): Promise<number>;
  /**
   * Attach leads/runs with empty boardId to `boardId`. Cheap no-op when none
   * exist — must not SELECT * the whole workspace (Worker isolates re-run this).
   */
  reassignOrphansToBoard(boardId: string): Promise<void>;
  /**
   * Aggregate CRM/status/fit for dashboard — avoids loading every lead body.
   */
  summarizeLeads(filter?: LeadListFilter): Promise<{
    total: number;
    byCrmStage: Record<string, number>;
    byStatus: Record<string, number>;
    avgFitScore: number;
  }>;
  /**
   * Outreach status counts for dashboard. When `boardId` is set, only outreach
   * whose lead is on that board is counted.
   */
  summarizeOutreach(boardId?: string | null): Promise<{
    sentCount: number;
    draftedCount: number;
  }>;
  summarizeFunnel(boardId?: string | null): Promise<ConversionFunnel>;
  /** Deletes the lead and its outreach row(s). */
  deleteLead(id: string): Promise<boolean>;
  /** Bulk delete leads + their outreach. Returns number removed. */
  deleteLeads(ids: string[]): Promise<number>;
  /** Delete every lead (and outreach) on a board. Returns number removed. */
  deleteLeadsByBoard(boardId: string): Promise<number>;

  // Contacts (board-scoped collaborators — ADR 0036)
  listContacts(boardId?: string): Promise<Contact[]>;
  getContact(id: string): Promise<Contact | null>;
  createContact(contact: Contact): Promise<Contact>;
  updateContact(id: string, patch: Partial<Contact>): Promise<Contact | null>;
  deleteContact(id: string): Promise<boolean>;

  // Tasks (workspace to-do — ADR 0039)
  listTasks(boardId?: string): Promise<Task[]>;
  getTask(id: string): Promise<Task | null>;
  createTask(task: Task): Promise<Task>;
  updateTask(id: string, patch: Partial<Task>): Promise<Task | null>;
  deleteTask(id: string): Promise<boolean>;
  deleteTasksByLead(leadId: string): Promise<number>;
  deleteTasksByContact(contactId: string): Promise<number>;
  deleteTasksByBoard(boardId: string): Promise<number>;
  /** Idempotent insert-or-update by id (title, deadline, highlight only). */
  upsertHighlightTask(task: Task): Promise<void>;

  // Closed-lead documents (ADR 0038)
  listLeadDocuments(leadId: string): Promise<LeadDocument[]>;
  getLeadDocument(id: string): Promise<LeadDocument | null>;
  getLeadDocumentBytes(id: string): Promise<Uint8Array | null>;
  createLeadDocument(doc: LeadDocument, bytes: Uint8Array): Promise<LeadDocument>;
  deleteLeadDocument(id: string): Promise<boolean>;

  // Outreach
  upsertOutreach(outreach: Outreach): Promise<Outreach>;
  updateOutreach(id: string, patch: Partial<Outreach>): Promise<Outreach | null>;
  /**
   * Atomic send claim: `draft`/`approved`/`failed` → `sending`
   * (or reclaim stuck `sending`). Returns null if another sender already claimed it.
   */
  claimOutreachForSend(id: string): Promise<Outreach | null>;

  // SMTP mailbox pool (per outreach profile; daily counts are Madrid days).
  listMailboxes(profileId: string): Promise<SmtpMailbox[]>;
  getMailbox(id: string): Promise<SmtpMailbox | null>;
  saveMailbox(m: SmtpMailbox): Promise<void>;
  deleteMailbox(id: string): Promise<boolean>;
  mailboxSendCounts(day: string, ids: string[]): Promise<Record<string, number>>;
  /** Atomically take a send slot; false when the cap is reached. */
  reserveMailboxSend(mailboxId: string, day: string, cap: number): Promise<boolean>;
  releaseMailboxSend(mailboxId: string, day: string): Promise<void>;
  lastMailboxForLead(leadId: string): Promise<string | null>;
  listWorkspaceMailboxes(): Promise<SmtpMailbox[]>;
  updateMailboxCircuit(
    id: string,
    patch: {
      consecutiveErrors: number;
      pausedUntil: string | null;
      lastError: string | null;
    },
  ): Promise<void>;
  /** Any SMTP pool mailbox in this workspace (BYO sender → no platform send meter). */
  workspaceHasMailboxes(): Promise<boolean>;
  getOutreach(id: string): Promise<Outreach | null>;
  getOutreachByLead(leadId: string): Promise<Outreach | null>;
  listOutreach(): Promise<Outreach[]>;
  /** Outreach rows for the given lead ids (chunked IN-list on D1). */
  listOutreachByLeadIds(
    leadIds: string[],
    opts?: { omitBody?: boolean },
  ): Promise<Outreach[]>;
  /** Open follow-up drafts for a lead (sequence_step > 0, not sent). */
  listOpenSequenceDrafts(leadId: string): Promise<Outreach[]>;
  /** Due queued sends (scheduled_for <= now) still waiting for drain. */
  listDueScheduledOutreach(nowIso: string, limit?: number): Promise<Outreach[]>;
  deleteOutreach(id: string): Promise<boolean>;

  listApiKeys(): Promise<WorkspaceApiKey[]>;
  saveApiKey(key: WorkspaceApiKey): Promise<void>;
  revokeApiKey(id: string): Promise<boolean>;
  /** Cross-workspace lookup by SHA-256 hash (auth). */
  findApiKeyByHash(keyHash: string): Promise<WorkspaceApiKey | null>;
  touchApiKey(id: string, lastUsedAt: string): Promise<void>;

  /**
   * Cross-workspace: latest sent outreach for a recipient (inbound reply match).
   * Prefer tag-based matching when provider tags are present.
   */
  /**
   * Latest sent outreach for `email`, matching `to_email` first and then a
   * secondary address on the lead. When `workspaceId` is set, search is
   * tenant-scoped (required when the webhook was verified with a BYO secret).
   * Omit for platform-level secrets only.
   */
  findLatestSentByEmail(
    email: string,
    workspaceId?: string,
  ): Promise<Outreach | null>;

  /**
   * Lookup a sent outreach by provider message / Maileroo reference id.
   * Unscoped when `workspaceId` is omitted (platform webhook secret only).
   */
  findOutreachByMessageId(
    messageId: string,
    workspaceId?: string,
  ): Promise<Outreach | null>;

  /**
   * Record a webhook event id. Returns false when this id was already applied
   * (duplicate delivery / retry).
   */
  claimWebhookEvent(
    eventId: string,
    outreachId: string,
    eventType: string,
    receivedAt: string,
  ): Promise<boolean>;

  /**
   * Sends in the last minute (workspace-scoped) for rate limiting across
   * Worker isolates. Counts `sent` (by sent_at) and in-flight `sending`.
   * Pass `excludeId` so the current claim doesn’t count against itself.
   */
  countRecentSendActivity(sinceIso: string, excludeId?: string): Promise<number>;

  /**
   * Outreach with status `sent` and `sent_at >= sinceIso`.
   * Used for the Contacted “sent today” counter (client passes local midnight).
   * Pass `boardId` to count that board’s mailbox (boards sharing the same
   * outreach profile share the cap). Omit for the whole workspace.
   */
  countSentSince(
    sinceIso: string,
    opts?: { boardId?: string | null },
  ): Promise<number>;

  /** Wipe runs/leads/outreach/boards for this workspace (keeps the workspace row). */
  clearWorkspaceData(): Promise<void>;
  /** Delete the workspace row (caller should clear data first). */
  deleteWorkspace(id: string): Promise<boolean>;
  /** Delete Auth.js user + accounts/sessions (no-op-ish in JSON demo). */
  deleteAuthUser(userId: string): Promise<boolean>;
}

/**
 * Return a repository scoped to a single workspace.
 *
 *  • D1Store  — when a Cloudflare D1Database binding is passed (Workers runtime).
 *  • JsonStore — the zero-key default for local dev / demo mode. Instances are
 *    cheap and share a module-level write chain (see json-store.ts), so a new
 *    per-request instance per workspace is safe.
 *
 * All reads/writes for runs/leads/outreach are transparently filtered by
 * `workspaceId` inside the store, which is how workspace isolation is enforced
 * (the service layer is what chooses the workspace — constitution Art. II.2).
 * Workspace + auth tables are global (not scoped).
 */
export function getDb(
  binding?: D1Database,
  workspaceId: string = LOCAL_WORKSPACE_ID,
): LeadRepository {
  if (binding) {
    return new D1Store(binding, workspaceId);
  }
  return new JsonStore(workspaceId);
}
