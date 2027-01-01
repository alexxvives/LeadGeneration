import { pickCurrentOutreach } from "@/lib/outreach-current";
import { promises as fs } from "fs";
import path from "path";
import {
  normalizeConversationStep,
  normalizeCrmStage,
  normalizeEasyEmailProvider,
  type Board,
  type BoardInvite,
  type BoardLock,
  type Deletion,
  type BoardMember,
  type BoardMemberRole,
  type Contact,
  type Lead,
  type LeadDocument,
  type Outreach,
  type Run,
  type Task,
  type Workspace,
} from "@/lib/types";
import { parseContactMethods } from "@/lib/contact-methods";
import { normalizeLookupEmail } from "@/lib/email/address";
import {
  canonicalizeFollowUp,
  hasPendingTask,
  isContactRegisteredNote,
  parseStoredFollowUps,
} from "@/lib/follow-ups";
import {
  parseAssigneesJson,
  sanitizeAssignees,
  syncOwnerFromAssignees,
} from "@/lib/tasks";
import { leadHydrateLane } from "@/lib/lead-lanes";
import type { SmtpMailbox } from "@/lib/email/mailbox-pool";
import type { LeadListFilter, LeadRepository } from "./index";
import { LOCAL_WORKSPACE_ID } from "./index";
import { openSecret, sealSecret } from "@/lib/email/secret-at-rest";

interface DbShape {
  workspaces: Workspace[];
  boards: Board[];
  runs: Run[];
  leads: Lead[];
  outreach: Outreach[];
  contacts: Contact[];
  tasks: Task[];
  documents: LeadDocument[];
  boardMembers: BoardMember[];
  boardInvites: BoardInvite[];
  boardLocks: BoardLock[];
  deletions: Deletion[];
  apiKeys: import("@/lib/api-keys").WorkspaceApiKey[];
  leadNoteSeen: Array<{
    workspaceId: string;
    userId: string;
    leadId: string;
    lastSeenAt: string;
  }>;
  webhookEvents: Array<{
    eventId: string;
    outreachId: string;
    eventType: string;
    receivedAt: string;
  }>;
}

function sealWorkspaceRow(w: Workspace): Workspace {
  return {
    ...w,
    resendApiKey: sealSecret(w.resendApiKey),
    resendWebhookSecret: sealSecret(w.resendWebhookSecret),
    mailerooApiKey: sealSecret(w.mailerooApiKey),
    smtpPass: sealSecret(w.smtpPass),
    profileSendSettingsJson: sealSecret(w.profileSendSettingsJson),
  };
}

/** Back-fills email setting fields added in migration 0006 to workspace rows from older JSON files. */
function normalizeWorkspace(w: Workspace): Workspace {
  const raw = w as unknown as Record<string, unknown>;
  return {
    ...w,
    fromName: (raw.fromName as string | undefined) ?? null,
    fromEmail: (raw.fromEmail as string | undefined) ?? null,
    replyTo: (raw.replyTo as string | undefined) ?? null,
    physicalAddress: (raw.physicalAddress as string | undefined) ?? null,
    resendApiKey: openSecret((raw.resendApiKey as string | undefined) ?? null),
    resendWebhookId: (raw.resendWebhookId as string | undefined) ?? null,
    resendWebhookSecret: openSecret(
      (raw.resendWebhookSecret as string | undefined) ?? null,
    ),
    mailerooApiKey: openSecret((raw.mailerooApiKey as string | undefined) ?? null),
    smtpHost: (raw.smtpHost as string | undefined) ?? null,
    smtpPort:
      typeof raw.smtpPort === "number" && raw.smtpPort > 0
        ? raw.smtpPort
        : null,
    smtpUser: (raw.smtpUser as string | undefined) ?? null,
    smtpPass: openSecret((raw.smtpPass as string | undefined) ?? null),
    easyEmailProvider: normalizeEasyEmailProvider(raw.easyEmailProvider),
    preferredSendPath:
      (raw.preferredSendPath as string | undefined) === "pro" ||
      (raw.preferredSendPath as string | undefined) === "easy"
        ? "easy"
        : null,
    emailVerifyEnabled: raw.emailVerifyEnabled === false ? false : true,
    findLeadsEnabled: raw.findLeadsEnabled === false ? false : true,
    connectedMailbox: (raw.connectedMailbox as Workspace["connectedMailbox"] | undefined) ?? null,
    outreachProfilesJson:
      typeof raw.outreachProfilesJson === "string"
        ? raw.outreachProfilesJson
        : null,
    profileSendSettingsJson: openSecret(
      typeof raw.profileSendSettingsJson === "string"
        ? raw.profileSendSettingsJson
        : null,
    ),
    verifiesUsedToday:
      typeof raw.verifiesUsedToday === "number" ? raw.verifiesUsedToday : 0,
    verifiesResetsAt:
      typeof raw.verifiesResetsAt === "string" ? raw.verifiesResetsAt : null,
  };
}

/** Back-fills CRM fields that didn't exist on leads created before migration 0005. */
function normalizeLead(l: Lead): Lead {
  // Cast through unknown so TS doesn't treat these as always-defined on old JSON rows.
  const raw = l as unknown as Record<string, unknown>;
  const stored = parseStoredFollowUps(raw.followUps);
  const followUps = stored.followUps;
  return {
    ...l,
    boardId: typeof raw.boardId === "string" ? raw.boardId : "",
    companyType:
      typeof raw.companyType === "string" ? raw.companyType : null,
    crmStage: normalizeCrmStage(raw.crmStage),
    contactMethods: parseContactMethods(
      Array.isArray(raw.contactMethods)
        ? raw.contactMethods
        : (raw.contactMethod ?? null),
    ),
    contactedByUserId:
      typeof raw.contactedByUserId === "string" ? raw.contactedByUserId : null,
    contactedByName:
      typeof raw.contactedByName === "string" ? raw.contactedByName : null,
    notes: (raw.notes as Lead["notes"] | undefined) ?? null,
    followUps,
    customFields:
      raw.customFields && typeof raw.customFields === "object"
        ? (raw.customFields as Record<string, string>)
        : {},
    waitingOnUs: hasPendingTask(followUps),
    demoDone: raw.demoDone === true,
    conversationStep: normalizeConversationStep(raw.conversationStep),
    conversationStepAt:
      typeof raw.conversationStepAt === "string"
        ? raw.conversationStepAt.slice(0, 10)
        : null,
    contactedStep:
      raw.contactedStep === "sent" ||
      raw.contactedStep === "opened" ||
      raw.contactedStep === "clicked"
        ? raw.contactedStep
        : null,
    country: typeof raw.country === "string" ? raw.country : null,
    leadSource:
      raw.leadSource === "web" ||
      raw.leadSource === "becon" ||
      raw.leadSource === "outreach" ||
      raw.leadSource === "direct_email"
        ? raw.leadSource
        : null,
    ownerName:
      raw.ownerName === "Alex" || raw.ownerName === "Ona" ? raw.ownerName : null,
    emailThreadUrl:
      typeof raw.emailThreadUrl === "string" ? raw.emailThreadUrl : null,
    lastEmailAt:
      typeof raw.lastEmailAt === "string" ? raw.lastEmailAt.slice(0, 10) : null,
    lastEmailSummary:
      typeof raw.lastEmailSummary === "string" ? raw.lastEmailSummary : null,
  };
}

function normalizeTask(t: Task): Task {
  const raw = t as unknown as Record<string, unknown>;
  const status = raw.status;
  const validStatus =
    status === "todo" ||
    status === "in_progress" ||
    status === "ongoing" ||
    status === "completed"
      ? status
      : "todo";
  const assigneesRaw = Array.isArray(raw.assignees)
    ? sanitizeAssignees(raw.assignees as Task["assignees"])
    : parseAssigneesJson(
        typeof raw.assigneesJson === "string" ? raw.assigneesJson : null,
      );
  const ownerUserId =
    typeof raw.ownerUserId === "string" ? raw.ownerUserId : null;
  const ownerName = typeof raw.ownerName === "string" ? raw.ownerName : null;
  const assignees = assigneesRaw.length
    ? assigneesRaw
    : ownerName?.trim()
      ? [{ userId: ownerUserId, name: ownerName.trim() }]
      : [];
  const owner = syncOwnerFromAssignees(assignees);
  return {
    ...t,
    boardId: typeof raw.boardId === "string" ? raw.boardId : null,
    title: typeof raw.title === "string" ? raw.title.trim() || "Task" : "Task",
    ownerUserId: owner.ownerUserId ?? ownerUserId,
    ownerName: owner.ownerName ?? ownerName,
    assignees,
    deadline: typeof raw.deadline === "string" ? raw.deadline : null,
    status: validStatus,
    leadId: typeof raw.leadId === "string" ? raw.leadId : null,
    contactId: typeof raw.contactId === "string" ? raw.contactId : null,
    journalFollowUpId:
      typeof raw.journalFollowUpId === "string" ? raw.journalFollowUpId : null,
    updatedAt:
      typeof raw.updatedAt === "string" ? raw.updatedAt : t.createdAt,
  };
}

function normalizeContact(c: Contact): Contact {
  const raw = c as unknown as Record<string, unknown>;
  return {
    ...c,
    organization:
      typeof raw.organization === "string" ? raw.organization : null,
    email: typeof raw.email === "string" ? raw.email : null,
    phone: typeof raw.phone === "string" ? raw.phone : null,
    location: typeof raw.location === "string" ? raw.location : null,
    followUps: ((raw.followUps as Contact["followUps"] | undefined) ?? [])
      .filter((f) => !isContactRegisteredNote(f?.note ?? ""))
      .map((f) => canonicalizeFollowUp({ ...f, note: f?.note ?? "" })),
  };
}

function normalizeRun(r: Run): Run {
  const raw = r as unknown as Record<string, unknown>;
  return {
    ...r,
    boardId: typeof raw.boardId === "string" ? raw.boardId : "",
  };
}

function normalizeBoard(b: Board): Board {
  const raw = b as unknown as Record<string, unknown>;
  return {
    ...b,
    isDefault: !!b.isDefault,
    outreachProfileId:
      typeof raw.outreachProfileId === "string" ? raw.outreachProfileId : null,
    emailVerifyEnabled: raw.emailVerifyEnabled === false ? false : true,
    openTrackingEnabled: raw.openTrackingEnabled === false ? false : true,
    signatureWebsiteUrl:
      typeof raw.signatureWebsiteUrl === "string" && raw.signatureWebsiteUrl.trim()
        ? raw.signatureWebsiteUrl.trim()
        : null,
    signatureUtmEnabled: raw.signatureUtmEnabled === true,
    followupEnabled: raw.followupEnabled === true,
    followupDelayDays: clampStoredDelay(raw.followupDelayDays),
    followupTemplate:
      typeof raw.followupTemplate === "string" && raw.followupTemplate.trim()
        ? raw.followupTemplate
        : "Hi {{contact}},\n\nJust checking whether {{company}} had a chance to look at my last note.\n\nThanks",
    dailySendCap:
      typeof raw.dailySendCap === "number" && raw.dailySendCap > 0
        ? Math.floor(raw.dailySendCap)
        : 10,
    replyInboundSeenAt:
      typeof raw.replyInboundSeenAt === "string" ? raw.replyInboundSeenAt : null,
  };
}

function clampStoredDelay(raw: unknown): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n)) return 6;
  return Math.min(7, Math.max(5, Math.floor(n)));
}

function normalizeOutreach(o: Outreach): Outreach {
  const raw = o as unknown as Record<string, unknown>;
  return {
    ...o,
    deliveryStatus: (raw.deliveryStatus as Outreach["deliveryStatus"] | undefined) ?? "unknown",
    firstOpenedAt:
      typeof raw.firstOpenedAt === "string" ? raw.firstOpenedAt : null,
    openCount: Number(raw.openCount ?? 0) || 0,
    firstClickedAt:
      typeof raw.firstClickedAt === "string" ? raw.firstClickedAt : null,
    clickCount: Number(raw.clickCount ?? 0) || 0,
    lastOpenedAt:
      typeof raw.lastOpenedAt === "string" ? raw.lastOpenedAt : null,
    realOpenCount: Number(raw.realOpenCount ?? 0) || 0,
    lastOpenIp: typeof raw.lastOpenIp === "string" ? raw.lastOpenIp : null,
    lastOpenUserAgent:
      typeof raw.lastOpenUserAgent === "string" ? raw.lastOpenUserAgent : null,
    lastOpenAutomatic:
      raw.lastOpenAutomatic === true
        ? true
        : raw.lastOpenAutomatic === false
          ? false
          : null,
    deliveredAt: typeof raw.deliveredAt === "string" ? raw.deliveredAt : null,
    bounceReason:
      typeof raw.bounceReason === "string" ? raw.bounceReason : null,
    deferredAt: typeof raw.deferredAt === "string" ? raw.deferredAt : null,
    deferredReason:
      typeof raw.deferredReason === "string" ? raw.deferredReason : null,
    complainedAt:
      typeof raw.complainedAt === "string" ? raw.complainedAt : null,
    rfcMessageId:
      typeof raw.rfcMessageId === "string" ? raw.rfcMessageId : null,
  };
}

const DATA_DIR = path.join(process.cwd(), "data");
const DB_FILE = path.join(DATA_DIR, "db.json");
const DOC_DIR = path.join(DATA_DIR, "documents");

function docPath(workspaceId: string, id: string): string {
  return path.join(DOC_DIR, workspaceId, id);
}

async function removeDocFile(workspaceId: string, id: string): Promise<void> {
  try {
    await fs.unlink(docPath(workspaceId, id));
  } catch {
    /* already gone */
  }
}

const EMPTY: DbShape = {
  workspaces: [],
  boards: [],
  runs: [],
  leads: [],
  outreach: [],
  contacts: [],
  tasks: [],
  documents: [],
  boardMembers: [],
  boardInvites: [],
  boardLocks: [],
  deletions: [],
  apiKeys: [],
  leadNoteSeen: [],
  webhookEvents: [],
};

// A single, process-wide write chain shared by ALL JsonStore instances. Stores
// are now created per-request (one per workspace scope), so the chain can no
// longer live on the instance — that would let concurrent requests interleave
// file writes. Keeping it module-level preserves the read-modify-write ordering.
let sharedChain: Promise<unknown> = Promise.resolve();

/** Treat a row with no workspaceId as belonging to the local workspace, so
 *  pre-existing demo/seed data stays visible in local mode. */
function wsOf(row: { workspaceId?: string }): string {
  return row.workspaceId ?? LOCAL_WORKSPACE_ID;
}

/**
 * A tiny append/update JSON file store. Not built for scale or concurrency at
 * volume — it exists so the MVP runs with zero external services. Reads/writes
 * for runs/leads/outreach are filtered to the workspace this instance was
 * constructed with; workspace rows themselves are global.
 */
export class JsonStore implements LeadRepository {
  constructor(private readonly workspaceId: string = LOCAL_WORKSPACE_ID) {}

  private async read(): Promise<DbShape> {
    try {
      const raw = await fs.readFile(DB_FILE, "utf8");
      const parsed = JSON.parse(raw) as Partial<DbShape>;
      return {
        workspaces: parsed.workspaces ?? [],
        boards: parsed.boards ?? [],
        runs: parsed.runs ?? [],
        leads: parsed.leads ?? [],
        outreach: parsed.outreach ?? [],
        contacts: parsed.contacts ?? [],
        tasks: parsed.tasks ?? [],
        documents: parsed.documents ?? [],
        boardMembers: parsed.boardMembers ?? [],
        boardInvites: parsed.boardInvites ?? [],
        boardLocks: parsed.boardLocks ?? [],
        deletions: parsed.deletions ?? [],
        apiKeys: parsed.apiKeys ?? [],
        leadNoteSeen: parsed.leadNoteSeen ?? [],
        webhookEvents: parsed.webhookEvents ?? [],
      };
    } catch {
      return structuredClone(EMPTY);
    }
  }

  private async write(data: DbShape): Promise<void> {
    await fs.mkdir(DATA_DIR, { recursive: true });
    await fs.writeFile(DB_FILE, JSON.stringify(data, null, 2), "utf8");
  }

  /** Serialize read-modify-write cycles so concurrent requests don't clobber. */
  private mutate<T>(fn: (data: DbShape) => { data: DbShape; result: T }): Promise<T> {
    const next = sharedChain.then(async () => {
      const data = await this.read();
      const { data: updated, result } = fn(data);
      await this.write(updated);
      return result;
    });
    sharedChain = next.catch(() => undefined);
    return next;
  }

  private inScope<T extends { workspaceId?: string }>(row: T): boolean {
    return wsOf(row) === this.workspaceId;
  }

  // ---- Workspaces (global, not scoped) ----
  async getWorkspace(id: string): Promise<Workspace | null> {
    const data = await this.read();
    const w = data.workspaces.find((w) => w.id === id);
    return w ? normalizeWorkspace(w) : null;
  }

  async getWorkspaceByOwner(ownerUserId: string): Promise<Workspace | null> {
    const data = await this.read();
    const w = data.workspaces.find((w) => w.ownerUserId === ownerUserId);
    return w ? normalizeWorkspace(w) : null;
  }

  async getWorkspaceByStripeCustomer(customerId: string): Promise<Workspace | null> {
    const data = await this.read();
    const w = data.workspaces.find((w) => w.stripeCustomerId === customerId);
    return w ? normalizeWorkspace(w) : null;
  }

  createWorkspace(workspace: Workspace): Promise<Workspace> {
    return this.mutate((data) => {
      if (workspace.ownerUserId) {
        const byOwner = data.workspaces.find(
          (w) => w.ownerUserId === workspace.ownerUserId,
        );
        if (byOwner) return { data, result: normalizeWorkspace(byOwner) };
      }
      const stored = sealWorkspaceRow(workspace);
      const idx = data.workspaces.findIndex((w) => w.id === workspace.id);
      if (idx === -1) data.workspaces.push(stored);
      else data.workspaces[idx] = stored;
      return { data, result: normalizeWorkspace(stored) };
    });
  }

  updateWorkspace(id: string, patch: Partial<Workspace>): Promise<Workspace | null> {
    return this.mutate((data) => {
      const idx = data.workspaces.findIndex((w) => w.id === id);
      if (idx === -1) return { data, result: null };
      data.workspaces[idx] = sealWorkspaceRow({
        ...data.workspaces[idx]!,
        ...patch,
      });
      return { data, result: normalizeWorkspace(data.workspaces[idx]!) };
    });
  }

  incrementWorkspaceUsage(
    id: string,
    patch: { leads?: number; sends?: number; verifies?: number },
  ): Promise<void> {
    const leads = Math.max(0, Math.floor(patch.leads ?? 0));
    const sends = Math.max(0, Math.floor(patch.sends ?? 0));
    const verifies = Math.max(0, Math.floor(patch.verifies ?? 0));
    if (leads === 0 && sends === 0 && verifies === 0) return Promise.resolve();
    return this.mutate((data) => {
      const idx = data.workspaces.findIndex((w) => w.id === id);
      if (idx === -1) return { data, result: undefined };
      const ws = data.workspaces[idx]!;
      data.workspaces[idx] = {
        ...ws,
        leadsUsedThisMonth: (ws.leadsUsedThisMonth ?? 0) + leads,
        sendsUsedThisMonth: (ws.sendsUsedThisMonth ?? 0) + sends,
        verifiesUsedToday: (ws.verifiesUsedToday ?? 0) + verifies,
        updatedAt: new Date().toISOString(),
      };
      return { data, result: undefined };
    });
  }

  async listWorkspaces(): Promise<Workspace[]> {
    const data = await this.read();
    return data.workspaces
      .map(normalizeWorkspace)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async adminCountByWorkspace(): Promise<{
    leads: Record<string, number>;
    sent: Record<string, number>;
    runs: Record<string, number>;
  }> {
    const data = await this.read();
    const leads: Record<string, number> = {};
    const sent: Record<string, number> = {};
    const runs: Record<string, number> = {};
    for (const l of data.leads) {
      const wid = l.workspaceId ?? this.workspaceId;
      leads[wid] = (leads[wid] ?? 0) + 1;
    }
    for (const o of data.outreach) {
      if (o.status !== "sent") continue;
      const wid = o.workspaceId ?? this.workspaceId;
      sent[wid] = (sent[wid] ?? 0) + 1;
    }
    for (const r of data.runs) {
      const wid = r.workspaceId ?? this.workspaceId;
      runs[wid] = (runs[wid] ?? 0) + 1;
    }
    return { leads, sent, runs };
  }

  async listAuthUsers(): Promise<
    Array<{
      id: string;
      email: string | null;
      name: string | null;
      isAdmin: boolean;
    }>
  > {
    const workspaces = await this.listWorkspaces();
    return workspaces
      .filter((w) => w.ownerUserId)
      .map((w) => ({
        id: w.ownerUserId!,
        email: w.fromEmail ?? (w.name.includes("@") ? w.name : null),
        name: w.name,
        isAdmin: false,
      }));
  }

  // ---- Boards ----
  createBoard(board: Board): Promise<Board> {
    return this.mutate((data) => {
      data.boards.push(board);
      return { data, result: board };
    });
  }

  updateBoard(id: string, patch: Partial<Board>): Promise<Board | null> {
    return this.mutate((data) => {
      const idx = data.boards.findIndex((b) => b.id === id && this.inScope(b));
      if (idx === -1) return { data, result: null };
      data.boards[idx] = { ...data.boards[idx], ...patch };
      return { data, result: data.boards[idx] };
    });
  }

  async getBoard(id: string): Promise<Board | null> {
    const data = await this.read();
    const b = data.boards.find((b) => b.id === id && this.inScope(b));
    return b ? normalizeBoard(b) : null;
  }

  async getBoardAnywhere(id: string): Promise<Board | null> {
    const data = await this.read();
    const b = data.boards.find((b) => b.id === id);
    return b ? normalizeBoard(b) : null;
  }

  async listBoards(): Promise<Board[]> {
    const data = await this.read();
    return data.boards
      .filter((b) => this.inScope(b))
      .map(normalizeBoard)
      .sort((a, b) => {
        if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
  }

  deleteBoard(id: string): Promise<boolean> {
    return this.mutate((data) => {
      const before = data.boards.length;
      data.boards = data.boards.filter((b) => !(b.id === id && this.inScope(b)));
      data.boardMembers = data.boardMembers.filter((m) => m.boardId !== id);
      data.boardInvites = data.boardInvites.filter((i) => i.boardId !== id);
      data.boardLocks = data.boardLocks.filter((l) => l.boardId !== id);
      data.contacts = data.contacts.filter((c) => c.boardId !== id);
      data.tasks = data.tasks.filter((t) => t.boardId !== id);
      return { data, result: data.boards.length < before };
    });
  }

  async listBoardMembers(boardId: string): Promise<BoardMember[]> {
    const data = await this.read();
    return data.boardMembers.filter((m) => m.boardId === boardId);
  }

  upsertBoardMember(member: BoardMember): Promise<BoardMember> {
    return this.mutate((data) => {
      const idx = data.boardMembers.findIndex(
        (m) => m.boardId === member.boardId && m.userId === member.userId,
      );
      if (idx === -1) data.boardMembers.push(member);
      else data.boardMembers[idx] = member;
      return { data, result: member };
    });
  }

  removeBoardMember(boardId: string, userId: string): Promise<boolean> {
    return this.mutate((data) => {
      const before = data.boardMembers.length;
      data.boardMembers = data.boardMembers.filter(
        (m) => !(m.boardId === boardId && m.userId === userId),
      );
      return { data, result: data.boardMembers.length < before };
    });
  }

  async listBoardIdsForMember(userId: string): Promise<string[]> {
    const data = await this.read();
    return data.boardMembers
      .filter((m) => m.userId === userId)
      .map((m) => m.boardId);
  }

  createBoardInvite(invite: BoardInvite): Promise<BoardInvite> {
    return this.mutate((data) => {
      data.boardInvites.push(invite);
      return { data, result: invite };
    });
  }

  updateBoardInvite(
    id: string,
    patch: Partial<BoardInvite>,
  ): Promise<BoardInvite | null> {
    return this.mutate((data) => {
      const idx = data.boardInvites.findIndex((i) => i.id === id);
      if (idx === -1) return { data, result: null };
      data.boardInvites[idx] = { ...data.boardInvites[idx], ...patch };
      return { data, result: data.boardInvites[idx] };
    });
  }

  async getBoardInvite(id: string): Promise<BoardInvite | null> {
    const data = await this.read();
    return data.boardInvites.find((i) => i.id === id) ?? null;
  }

  async listPendingInvitesForEmail(email: string): Promise<BoardInvite[]> {
    const data = await this.read();
    const key = email.trim().toLowerCase();
    return data.boardInvites.filter(
      (i) => i.status === "pending" && i.email.toLowerCase() === key,
    );
  }

  async listPendingInvitesForBoard(boardId: string): Promise<BoardInvite[]> {
    const data = await this.read();
    return data.boardInvites.filter(
      (i) => i.boardId === boardId && i.status === "pending",
    );
  }

  async getBoardLock(boardId: string): Promise<BoardLock | null> {
    const data = await this.read();
    const lock = data.boardLocks.find((l) => l.boardId === boardId) ?? null;
    if (!lock) return null;
    if (lock.expiresAt <= new Date().toISOString()) {
      await this.clearBoardLock(boardId);
      return null;
    }
    return lock;
  }

  async listBoardLocks(boardIds: string[]): Promise<BoardLock[]> {
    const want = new Set(boardIds.filter(Boolean));
    if (want.size === 0) return [];
    const now = new Date().toISOString();
    const data = await this.read();
    return data.boardLocks.filter(
      (l) => want.has(l.boardId) && l.expiresAt > now,
    );
  }

  async countLeadsByBoard(): Promise<
    Record<
      string,
      { total: number; contacted: number; sent: number; closed: number }
    >
  > {
    const data = await this.read();
    const map: Record<
      string,
      { total: number; contacted: number; sent: number; closed: number }
    > = {};
    for (const l of data.leads) {
      if (!this.inScope(l) || !l.boardId) continue;
      const row = map[l.boardId] ?? {
        total: 0,
        contacted: 0,
        sent: 0,
        closed: 0,
      };
      row.total += 1;
      if (
        l.crmStage === "contacted" ||
        l.crmStage === "in_conversation" ||
        l.crmStage === "closed"
      ) {
        row.contacted += 1;
      }
      if (l.status === "sent") row.sent += 1;
      if (l.crmStage === "closed") row.closed += 1;
      map[l.boardId] = row;
    }
    return map;
  }

  upsertBoardLock(lock: BoardLock): Promise<BoardLock> {
    return this.mutate((data) => {
      const idx = data.boardLocks.findIndex((l) => l.boardId === lock.boardId);
      if (idx === -1) data.boardLocks.push(lock);
      else data.boardLocks[idx] = lock;
      return { data, result: lock };
    });
  }

  renewBoardLock(boardId: string, userId: string, expiresAt: string): Promise<boolean> {
    return this.mutate((data) => {
      const held = data.boardLocks.find((l) => l.boardId === boardId && l.userId === userId);
      if (held) held.expiresAt = expiresAt;
      return { data, result: Boolean(held) };
    });
  }

  recordDeletions(rows: Deletion[], pruneBeforeIso: string): Promise<void> {
    return this.mutate((data) => {
      const key = (d: Deletion) => `${d.entityType}:${d.entityId}`;
      const fresh = new Set(rows.map(key));
      data.deletions = [
        ...data.deletions.filter((d) => d.deletedAt > pruneBeforeIso && !fresh.has(key(d))),
        ...rows,
      ];
      return { data, result: undefined };
    });
  }

  async listLeadNoteSeen(
    userId: string,
    leadIds: string[],
  ): Promise<Record<string, string>> {
    const want = new Set(leadIds);
    const data = await this.read();
    const out: Record<string, string> = {};
    for (const row of data.leadNoteSeen ?? []) {
      if (row.workspaceId !== this.workspaceId || row.userId !== userId) continue;
      if (!want.has(row.leadId)) continue;
      out[row.leadId] = row.lastSeenAt;
    }
    return out;
  }

  setLeadNoteSeen(userId: string, leadId: string, seenAt: string): Promise<void> {
    return this.mutate((data) => {
      data.leadNoteSeen = data.leadNoteSeen ?? [];
      const idx = data.leadNoteSeen.findIndex(
        (row) =>
          row.workspaceId === this.workspaceId &&
          row.userId === userId &&
          row.leadId === leadId,
      );
      const next = {
        workspaceId: this.workspaceId,
        userId,
        leadId,
        lastSeenAt: seenAt,
      };
      if (idx === -1) data.leadNoteSeen.push(next);
      else data.leadNoteSeen[idx] = next;
      return { data, result: undefined };
    });
  }

  async listDeletions(filter: {
    boardIds?: string[];
    entityIds?: string[];
    sinceIso: string;
  }): Promise<Deletion[]> {
    const boards = new Set(filter.boardIds ?? []);
    const ids = new Set(filter.entityIds ?? []);
    const data = await this.read();
    return data.deletions
      .filter(
        (d) =>
          d.deletedAt > filter.sinceIso &&
          ((d.boardId != null && boards.has(d.boardId)) || ids.has(d.entityId)),
      )
      .sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
  }

  tryAcquireBoardLock(lock: BoardLock, nowIso: string): Promise<BoardLock | null> {
    return this.mutate((data) => {
      data.boardLocks = data.boardLocks.filter((l) => l.expiresAt > nowIso);
      const held = data.boardLocks.find((l) => l.boardId === lock.boardId);
      if (held && held.userId !== lock.userId) return { data, result: held };
      data.boardLocks = data.boardLocks.filter((l) => l.boardId !== lock.boardId);
      data.boardLocks.push(lock);
      return { data, result: null };
    });
  }

  clearBoardLock(boardId: string, userId?: string): Promise<boolean> {
    return this.mutate((data) => {
      const before = data.boardLocks.length;
      data.boardLocks = data.boardLocks.filter((l) => {
        if (l.boardId !== boardId) return true;
        if (userId && l.userId !== userId) return true;
        return false;
      });
      return { data, result: data.boardLocks.length < before };
    });
  }

  async getMemberRole(
    boardId: string,
    userId: string,
  ): Promise<BoardMemberRole | null> {
    const data = await this.read();
    return (
      data.boardMembers.find((m) => m.boardId === boardId && m.userId === userId)
        ?.role ?? null
    );
  }

  // ---- Runs ----
  createRun(run: Run): Promise<Run> {
    return this.mutate((data) => {
      data.runs.unshift(run);
      return { data, result: run };
    });
  }

  updateRun(id: string, patch: Partial<Run>): Promise<Run | null> {
    return this.mutate((data) => {
      const idx = data.runs.findIndex((r) => r.id === id && this.inScope(r));
      if (idx === -1) return { data, result: null };
      data.runs[idx] = { ...data.runs[idx], ...patch };
      return { data, result: data.runs[idx] };
    });
  }

  async getRun(id: string): Promise<Run | null> {
    const data = await this.read();
    const r = data.runs.find((r) => r.id === id && this.inScope(r));
    return r ? normalizeRun(r) : null;
  }

  async listRuns(): Promise<Run[]> {
    const data = await this.read();
    return data.runs.filter((r) => this.inScope(r)).map(normalizeRun);
  }

  async getLatestRun(opts?: {
    boardId?: string | null;
    status?: Run["status"];
  }): Promise<Run | null> {
    const runs = await this.listRuns();
    const boardId = opts?.boardId?.trim() || null;
    const status = opts?.status;
    const match = runs.find((r) => {
      if (boardId && r.boardId !== boardId) return false;
      if (status && r.status !== status) return false;
      return true;
    });
    return match ?? null;
  }

  // ---- Leads ----
  createLeads(leads: Lead[]): Promise<Lead[]> {
    return this.mutate((data) => {
      data.leads.push(...leads);
      return { data, result: leads };
    });
  }

  updateLead(id: string, patch: Partial<Lead>): Promise<Lead | null> {
    return this.mutate((data) => {
      const idx = data.leads.findIndex((l) => l.id === id && this.inScope(l));
      if (idx === -1) return { data, result: null };
      data.leads[idx] = {
        ...data.leads[idx],
        ...patch,
        version: (data.leads[idx].version ?? 0) + 1,
      };
      return { data, result: data.leads[idx] };
    });
  }

  updateLeadIfVersion(
    id: string,
    patch: Partial<Lead>,
    expectedVersion: number,
  ): Promise<Lead | null | false> {
    return this.mutate<Lead | null | false>((data) => {
      const idx = data.leads.findIndex((l) => l.id === id && this.inScope(l));
      if (idx === -1) return { data, result: null };
      const cur = data.leads[idx];
      if ((cur.version ?? 0) !== expectedVersion) return { data, result: false as const };
      data.leads[idx] = { ...cur, ...patch, version: (cur.version ?? 0) + 1 };
      return { data, result: data.leads[idx] };
    });
  }

  private idemKeys = new Set<string>();

  async claimIdempotencyKey(key: string): Promise<boolean> {
    if (this.idemKeys.has(key)) return false;
    this.idemKeys.add(key);
    return true;
  }

  async releaseIdempotencyKey(key: string): Promise<void> {
    this.idemKeys.delete(key);
  }

  updateLeads(
    patches: Array<{ id: string; patch: Partial<Lead> }>,
  ): Promise<number> {
    if (patches.length === 0) return Promise.resolve(0);
    return this.mutate((data) => {
      let n = 0;
      for (const { id, patch } of patches) {
        const idx = data.leads.findIndex((l) => l.id === id && this.inScope(l));
        if (idx === -1) continue;
        data.leads[idx] = { ...data.leads[idx], ...patch };
        n++;
      }
      return { data, result: n };
    });
  }

  async getLead(id: string): Promise<Lead | null> {
    const data = await this.read();
    const l = data.leads.find((l) => l.id === id && this.inScope(l));
    if (!l) return null;
    const lead = normalizeLead(l);
    if (parseStoredFollowUps(l.followUps).deduped) {
      await this.mutate((fresh) => {
        const row = fresh.leads.find((x) => x.id === id && this.inScope(x));
        if (row && parseStoredFollowUps(row.followUps).deduped) {
          row.followUps = normalizeLead(row).followUps;
        }
        return { data: fresh, result: undefined };
      });
    }
    return lead;
  }

  async listContacts(boardId?: string): Promise<Contact[]> {
    const data = await this.read();
    return data.contacts
      .filter((c) => {
        if (!this.inScope(c)) return false;
        if (boardId && c.boardId !== boardId) return false;
        return true;
      })
      .map(normalizeContact)
      .sort((a, b) => {
        const byCreated = b.createdAt.localeCompare(a.createdAt);
        if (byCreated !== 0) return byCreated;
        return b.id.localeCompare(a.id);
      });
  }

  async getContact(id: string): Promise<Contact | null> {
    const data = await this.read();
    const c = data.contacts.find((c) => c.id === id && this.inScope(c));
    return c ? normalizeContact(c) : null;
  }

  createContact(contact: Contact): Promise<Contact> {
    return this.mutate((data) => {
      data.contacts.push(contact);
      return { data, result: contact };
    });
  }

  updateContact(
    id: string,
    patch: Partial<Contact>,
  ): Promise<Contact | null> {
    return this.mutate((data) => {
      const idx = data.contacts.findIndex((c) => c.id === id && this.inScope(c));
      if (idx === -1) return { data, result: null };
      data.contacts[idx] = { ...data.contacts[idx], ...patch };
      return { data, result: normalizeContact(data.contacts[idx]) };
    });
  }

  deleteContact(id: string): Promise<boolean> {
    return this.mutate((data) => {
      const before = data.contacts.length;
      data.contacts = data.contacts.filter((c) => !(c.id === id && this.inScope(c)));
      data.tasks = data.tasks.filter(
        (t) => !(this.inScope(t) && t.contactId === id),
      );
      return { data, result: data.contacts.length < before };
    });
  }

  async listTasks(boardId?: string): Promise<Task[]> {
    const data = await this.read();
    return data.tasks
      .filter((t) => {
        if (!this.inScope(t)) return false;
        if (boardId && t.boardId !== boardId) return false;
        return true;
      })
      .map(normalizeTask)
      .sort((a, b) => {
        const byUpdated = b.updatedAt.localeCompare(a.updatedAt);
        if (byUpdated !== 0) return byUpdated;
        return b.id.localeCompare(a.id);
      });
  }

  async getTask(id: string): Promise<Task | null> {
    const data = await this.read();
    const t = data.tasks.find((t) => t.id === id && this.inScope(t));
    return t ? normalizeTask(t) : null;
  }

  createTask(task: Task): Promise<Task> {
    return this.mutate((data) => {
      data.tasks.push(task);
      return { data, result: normalizeTask(task) };
    });
  }

  updateTask(id: string, patch: Partial<Task>): Promise<Task | null> {
    return this.mutate((data) => {
      const idx = data.tasks.findIndex((t) => t.id === id && this.inScope(t));
      if (idx === -1) return { data, result: null };
      data.tasks[idx] = { ...data.tasks[idx], ...patch };
      return { data, result: normalizeTask(data.tasks[idx]) };
    });
  }

  deleteTask(id: string): Promise<boolean> {
    return this.mutate((data) => {
      const before = data.tasks.length;
      data.tasks = data.tasks.filter((t) => !(t.id === id && this.inScope(t)));
      return { data, result: data.tasks.length < before };
    });
  }

  deleteTasksByLead(leadId: string): Promise<number> {
    return this.mutate((data) => {
      const before = data.tasks.length;
      data.tasks = data.tasks.filter(
        (t) => !(this.inScope(t) && t.leadId === leadId),
      );
      return { data, result: before - data.tasks.length };
    });
  }

  deleteTasksByContact(contactId: string): Promise<number> {
    return this.mutate((data) => {
      const before = data.tasks.length;
      data.tasks = data.tasks.filter(
        (t) => !(this.inScope(t) && t.contactId === contactId),
      );
      return { data, result: before - data.tasks.length };
    });
  }

  upsertHighlightTask(task: Task): Promise<void> {
    return this.mutate((data) => {
      const i = data.tasks.findIndex((t) => t.id === task.id && this.inScope(t));
      if (i >= 0) {
        const cur = data.tasks[i]!;
        data.tasks[i] = { ...cur, title: task.title, deadline: task.deadline, highlight: true, updatedAt: task.updatedAt };
      } else {
        data.tasks.push({ ...task, workspaceId: this.workspaceId, highlight: true });
      }
      return { data, result: undefined };
    });
  }

  deleteTasksByBoard(boardId: string): Promise<number> {
    return this.mutate((data) => {
      const before = data.tasks.length;
      data.tasks = data.tasks.filter(
        (t) => !(this.inScope(t) && t.boardId === boardId),
      );
      return { data, result: before - data.tasks.length };
    });
  }

  async listLeadDocuments(leadId: string): Promise<LeadDocument[]> {
    const data = await this.read();
    return data.documents
      .filter((d) => this.inScope(d) && d.leadId === leadId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getLeadDocument(id: string): Promise<LeadDocument | null> {
    const data = await this.read();
    return data.documents.find((d) => d.id === id && this.inScope(d)) ?? null;
  }

  async getLeadDocumentBytes(id: string): Promise<Uint8Array | null> {
    const doc = await this.getLeadDocument(id);
    if (!doc) return null;
    try {
      const buf = await fs.readFile(docPath(doc.workspaceId, doc.id));
      return new Uint8Array(buf);
    } catch {
      return null;
    }
  }

  async createLeadDocument(
    doc: LeadDocument,
    bytes: Uint8Array,
  ): Promise<LeadDocument> {
    await fs.mkdir(path.join(DOC_DIR, doc.workspaceId), { recursive: true });
    await fs.writeFile(docPath(doc.workspaceId, doc.id), bytes);
    try {
      return await this.mutate((data) => {
        data.documents.push(doc);
        return { data, result: doc };
      });
    } catch (err) {
      await removeDocFile(doc.workspaceId, doc.id);
      throw err;
    }
  }

  async deleteLeadDocument(id: string): Promise<boolean> {
    const doc = await this.getLeadDocument(id);
    if (!doc) return false;
    const ok = await this.mutate((data) => {
      const before = data.documents.length;
      data.documents = data.documents.filter(
        (d) => !(d.id === id && this.inScope(d)),
      );
      return { data, result: data.documents.length < before };
    });
    if (ok) await removeDocFile(doc.workspaceId, doc.id);
    return ok;
  }

  async findLeadsForImportDedupe(
    boardId: string,
    keys: { companyKeys: string[]; domains: string[]; emails: string[] },
  ): Promise<Lead[]> {
    const { companyKey, domainKey, primaryEmailKey } = await import(
      "@/lib/import-dedupe"
    );
    const wantCompany = new Set(keys.companyKeys);
    const wantDomain = new Set(keys.domains);
    const wantEmail = new Set(keys.emails);
    const leads = await this.listLeads({ boardId });
    return leads.filter((l) => {
      const ck = companyKey(l.company);
      if (ck && wantCompany.has(ck)) return true;
      const dk = domainKey(l.website);
      if (dk && wantDomain.has(dk)) return true;
      const ek = primaryEmailKey(l.emails);
      return Boolean(ek && wantEmail.has(ek));
    });
  }

  async listLeadDedupeIndex(): Promise<
    Array<{ website: string | null; emails: string[] }>
  > {
    const leads = await this.listLeads();
    return leads.map((l) => ({ website: l.website, emails: l.emails }));
  }

  async summarizeFunnel(boardId?: string | null): Promise<{
    imported: number;
    withEmail: number;
    drafted: number;
    sent: number;
    replied: number;
    closed: number;
  }> {
    const leads = await this.listLeads(boardId ? { boardId } : undefined);
    const outreach = await this.listOutreach();
    const byLead = new Map<string, typeof outreach>();
    for (const o of outreach) {
      const list = byLead.get(o.leadId) ?? [];
      list.push(o);
      byLead.set(o.leadId, list);
    }
    let withEmail = 0;
    let drafted = 0;
    let sent = 0;
    let replied = 0;
    let closed = 0;
    for (const l of leads) {
      if (l.emails.some((e) => e.trim())) withEmail++;
      if (l.crmStage === "closed") closed++;
      const rows = byLead.get(l.id) ?? [];
      if (rows.some((o) => o.status === "draft" || o.status === "approved")) {
        drafted++;
      }
      if (rows.some((o) => o.status === "sent")) sent++;
      if (
        rows.some((o) => o.deliveryStatus === "replied") ||
        l.crmStage === "in_conversation"
      ) {
        replied++;
      }
    }
    return {
      imported: leads.length,
      withEmail,
      drafted,
      sent,
      replied,
      closed,
    };
  }

  async listLeads(filter?: LeadListFilter): Promise<Lead[]> {
    const data = await this.read();
    const leads = data.leads.filter((l) => {
      if (!this.inScope(l)) return false;
      if (filter?.runId && l.runId !== filter.runId) return false;
      if (filter?.boardId && (l.boardId || "") !== filter.boardId) return false;
      if (
        filter?.conversationSteps &&
        filter.conversationSteps.length > 0 &&
        !filter.conversationSteps.includes(l.conversationStep ?? "")
      ) {
        return false;
      }
      return true;
    });
    const dataFull = data;
    const sentAt = (id: string) => {
      const o = pickCurrentOutreach(dataFull.outreach.filter((x) => x.leadId === id));
      return o?.status === "sent" ? o.sentAt ?? "" : "";
    };
    const sorted = [...leads]
      .map(normalizeLead)
      .sort((a, b) => {
        const aSent = sentAt(a.id);
        const bSent = sentAt(b.id);
        if (aSent !== bSent) return bSent.localeCompare(aSent);
        const byCreated = b.createdAt.localeCompare(a.createdAt);
        if (byCreated !== 0) return byCreated;
        return b.id.localeCompare(a.id);
      });
    const byLane = filter?.lane
      ? sorted.filter((l) => {
          const o = pickCurrentOutreach(dataFull.outreach.filter((x) => x.leadId === l.id));
          return leadHydrateLane(l, o) === filter.lane;
        })
      : sorted;
    const dirty = leads.filter((l) => parseStoredFollowUps(l.followUps).deduped);
    if (dirty.length > 0) {
      const dirtyIds = new Set(dirty.map((l) => l.id));
      await this.mutate((fresh) => {
        for (const row of fresh.leads) {
          if (!dirtyIds.has(row.id) || !this.inScope(row)) continue;
          if (!parseStoredFollowUps(row.followUps).deduped) continue;
          row.followUps = normalizeLead(row).followUps;
        }
        return { data: fresh, result: undefined };
      });
    }
    const offset = Math.max(0, filter?.offset ?? 0);
    if (filter?.limit != null && filter.limit >= 0) {
      return byLane.slice(offset, offset + filter.limit);
    }
    if (offset > 0) return byLane.slice(offset);
    return byLane;
  }

  async countLeads(filter?: LeadListFilter): Promise<number> {
    const data = await this.read();
    return data.leads.filter((l) => {
      if (!this.inScope(l)) return false;
      if (filter?.runId && l.runId !== filter.runId) return false;
      if (filter?.boardId && (l.boardId || "") !== filter.boardId) return false;
      return true;
    }).length;
  }

  async summarizeLeads(filter?: LeadListFilter): Promise<{
    total: number;
    byCrmStage: Record<string, number>;
    byStatus: Record<string, number>;
    avgFitScore: number;
  }> {
    const data = await this.read();
    const leads = data.leads.filter((l) => {
      if (!this.inScope(l)) return false;
      if (filter?.runId && l.runId !== filter.runId) return false;
      if (filter?.boardId && (l.boardId || "") !== filter.boardId) return false;
      return true;
    });
    const byCrmStage: Record<string, number> = {};
    const byStatus: Record<string, number> = {};
    let fitSum = 0;
    for (const l of leads) {
      const stage = l.crmStage ?? "new";
      byCrmStage[stage] = (byCrmStage[stage] ?? 0) + 1;
      byStatus[l.status] = (byStatus[l.status] ?? 0) + 1;
      fitSum += l.fitScore ?? 0;
    }
    return {
      total: leads.length,
      byCrmStage,
      byStatus,
      avgFitScore: leads.length === 0 ? 0 : Math.round(fitSum / leads.length),
    };
  }

  async summarizeOutreach(boardId?: string | null): Promise<{
    sentCount: number;
    draftedCount: number;
  }> {
    const data = await this.read();
    let leadIds: Set<string> | null = null;
    if (boardId) {
      leadIds = new Set(
        data.leads
          .filter((l) => this.inScope(l) && (l.boardId || "") === boardId)
          .map((l) => l.id),
      );
    }
    let sentCount = 0;
    let draftedCount = 0;
    for (const o of data.outreach) {
      if (!this.inScope(o)) continue;
      if (leadIds && !leadIds.has(o.leadId)) continue;
      if (o.status === "sent") sentCount++;
      if (o.status === "draft" || o.status === "approved") draftedCount++;
    }
    return { sentCount, draftedCount };
  }

  async deleteLead(id: string): Promise<boolean> {
    const docs = await this.mutate((data) => {
      const before = data.leads.length;
      data.leads = data.leads.filter((l) => !(l.id === id && this.inScope(l)));
      if (data.leads.length === before) return { data, result: null };
      data.outreach = data.outreach.filter(
        (o) => !(o.leadId === id && this.inScope(o)),
      );
      const removed = data.documents.filter(
        (d) => d.leadId === id && this.inScope(d),
      );
      data.documents = data.documents.filter(
        (d) => !(d.leadId === id && this.inScope(d)),
      );
      data.tasks = data.tasks.filter(
        (t) => !(this.inScope(t) && t.leadId === id),
      );
      data.leadNoteSeen = (data.leadNoteSeen ?? []).filter(
        (row) => !(row.workspaceId === this.workspaceId && row.leadId === id),
      );
      return { data, result: removed };
    });
    if (!docs) return false;
    await Promise.all(docs.map((d) => removeDocFile(d.workspaceId, d.id)));
    return true;
  }

  async deleteLeads(ids: string[]): Promise<number> {
    const idSet = new Set(ids);
    const { deleted, docs } = await this.mutate((data) => {
      const before = data.leads.length;
      data.leads = data.leads.filter(
        (l) => !(this.inScope(l) && idSet.has(l.id)),
      );
      const deletedCount = before - data.leads.length;
      const removed =
        deletedCount > 0
          ? data.documents.filter((d) => this.inScope(d) && idSet.has(d.leadId))
          : [];
      if (deletedCount > 0) {
        data.outreach = data.outreach.filter(
          (o) => !(this.inScope(o) && idSet.has(o.leadId)),
        );
        data.documents = data.documents.filter(
          (d) => !(this.inScope(d) && idSet.has(d.leadId)),
        );
        data.tasks = data.tasks.filter(
          (t) => !(this.inScope(t) && t.leadId && idSet.has(t.leadId)),
        );
        data.leadNoteSeen = (data.leadNoteSeen ?? []).filter(
          (row) =>
            !(row.workspaceId === this.workspaceId && idSet.has(row.leadId)),
        );
      }
      return { data, result: { deleted: deletedCount, docs: removed } };
    });
    await Promise.all(docs.map((d) => removeDocFile(d.workspaceId, d.id)));
    return deleted;
  }

  async reassignOrphansToBoard(boardId: string): Promise<void> {
    if (!boardId) return;
    const snapshot = await this.read();
    const hasOrphan =
      snapshot.leads.some((l) => this.inScope(l) && !l.boardId) ||
      snapshot.runs.some((r) => this.inScope(r) && !r.boardId);
    if (!hasOrphan) return;
    await this.mutate((data) => {
      for (const lead of data.leads) {
        if (!this.inScope(lead)) continue;
        if (!lead.boardId) lead.boardId = boardId;
      }
      for (const run of data.runs) {
        if (!this.inScope(run)) continue;
        if (!run.boardId) run.boardId = boardId;
      }
      return { data, result: undefined };
    });
  }

  async deleteLeadsByBoard(boardId: string): Promise<number> {
    if (!boardId) return 0;
    const { deleted, docs } = await this.mutate((data) => {
      const remove = new Set(
        data.leads
          .filter((l) => this.inScope(l) && l.boardId === boardId)
          .map((l) => l.id),
      );
      if (remove.size === 0) return { data, result: { deleted: 0, docs: [] } };
      const before = data.leads.length;
      const removed = data.documents.filter(
        (d) => this.inScope(d) && remove.has(d.leadId),
      );
      data.leads = data.leads.filter((l) => !remove.has(l.id));
      data.outreach = data.outreach.filter((o) => !remove.has(o.leadId));
      data.documents = data.documents.filter((d) => !remove.has(d.leadId));
      data.contacts = data.contacts.filter(
        (c) => !(this.inScope(c) && c.boardId === boardId),
      );
      data.tasks = data.tasks.filter(
        (t) => !(this.inScope(t) && t.boardId === boardId),
      );
      data.leadNoteSeen = (data.leadNoteSeen ?? []).filter(
        (row) =>
          !(row.workspaceId === this.workspaceId && remove.has(row.leadId)),
      );
      return { data, result: { deleted: before - data.leads.length, docs: removed } };
    });
    await Promise.all(docs.map((d) => removeDocFile(d.workspaceId, d.id)));
    return deleted;
  }

  // ---- Outreach ----
  upsertOutreach(outreach: Outreach): Promise<Outreach> {
    return this.mutate((data) => {
      const idx = data.outreach.findIndex((o) => o.id === outreach.id);
      if (idx === -1) data.outreach.push(outreach);
      else data.outreach[idx] = outreach;
      return { data, result: outreach };
    });
  }

  updateOutreach(id: string, patch: Partial<Outreach>): Promise<Outreach | null> {
    return this.mutate((data) => {
      const idx = data.outreach.findIndex((o) => o.id === id && this.inScope(o));
      if (idx === -1) return { data, result: null };
      data.outreach[idx] = { ...data.outreach[idx], ...patch };
      return { data, result: data.outreach[idx] };
    });
  }

  // SMTP mailbox pool — local demo mode only (in-memory, not persisted).
  private static mailboxes = new Map<string, SmtpMailbox>();
  private static mailboxDaily = new Map<string, number>();

  async listMailboxes(profileId: string): Promise<SmtpMailbox[]> {
    return [...JsonStore.mailboxes.values()]
      .filter((m) => m.workspaceId === this.workspaceId && m.profileId === profileId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async getMailbox(id: string): Promise<SmtpMailbox | null> {
    const m = JsonStore.mailboxes.get(id);
    return m && m.workspaceId === this.workspaceId ? m : null;
  }

  async saveMailbox(m: SmtpMailbox): Promise<void> {
    JsonStore.mailboxes.set(m.id, { ...m, workspaceId: this.workspaceId });
  }

  async deleteMailbox(id: string): Promise<boolean> {
    if (!(await this.getMailbox(id))) return false;
    JsonStore.mailboxes.delete(id);
    return true;
  }

  async mailboxSendCounts(day: string, ids: string[]): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const id of ids) out[id] = JsonStore.mailboxDaily.get(`${id}|${day}`) ?? 0;
    return out;
  }

  async reserveMailboxSend(mailboxId: string, day: string, cap: number): Promise<boolean> {
    const key = `${mailboxId}|${day}`;
    const n = JsonStore.mailboxDaily.get(key) ?? 0;
    if (cap <= 0 || n >= cap) return false;
    JsonStore.mailboxDaily.set(key, n + 1);
    const m = JsonStore.mailboxes.get(mailboxId);
    if (m) m.lastSentAt = new Date().toISOString();
    return true;
  }

  async releaseMailboxSend(mailboxId: string, day: string): Promise<void> {
    const key = `${mailboxId}|${day}`;
    const n = JsonStore.mailboxDaily.get(key) ?? 0;
    if (n > 0) JsonStore.mailboxDaily.set(key, n - 1);
  }

  async workspaceHasMailboxes(): Promise<boolean> {
    return [...JsonStore.mailboxes.values()].some(
      (m) => m.workspaceId === this.workspaceId && (m.kind ?? "smtp") === "smtp",
    );
  }

  async listWorkspaceMailboxes(): Promise<SmtpMailbox[]> {
    return [...JsonStore.mailboxes.values()]
      .filter((m) => m.workspaceId === this.workspaceId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async updateMailboxCircuit(
    id: string,
    patch: {
      consecutiveErrors: number;
      pausedUntil: string | null;
      lastError: string | null;
    },
  ): Promise<void> {
    const m = JsonStore.mailboxes.get(id);
    if (!m || m.workspaceId !== this.workspaceId) return;
    JsonStore.mailboxes.set(id, {
      ...m,
      consecutiveErrors: patch.consecutiveErrors,
      pausedUntil: patch.pausedUntil,
      lastError: patch.lastError,
      updatedAt: new Date().toISOString(),
    });
  }

  async lastMailboxForLead(leadId: string): Promise<string | null> {
    const rows = (await this.listOutreach())
      .filter((o) => o.leadId === leadId && o.status === "sent" && o.mailboxId)
      .sort((a, b) => (b.sentAt ?? "").localeCompare(a.sentAt ?? ""));
    return rows[0]?.mailboxId ?? null;
  }

  claimOutreachForSend(id: string): Promise<Outreach | null> {
    return this.mutate((data) => {
      const idx = data.outreach.findIndex((o) => o.id === id && this.inScope(o));
      if (idx === -1) return { data, result: null };
      const o = data.outreach[idx];
      const stuckBefore = Date.now() - 2 * 60_000;
      const updatedMs = Date.parse(o.updatedAt || "") || 0;
      const canClaim =
        o.status === "draft" ||
        o.status === "approved" ||
        o.status === "failed" ||
        (o.status === "sending" && updatedMs < stuckBefore);
      if (o.status === "uncertain") return { data, result: null };
      if (!canClaim) return { data, result: null };
      const now = new Date().toISOString();
      data.outreach[idx] = {
        ...o,
        status: "sending",
        error: null,
        updatedAt: now,
      };
      return { data, result: data.outreach[idx] };
    });
  }

  async getOutreach(id: string): Promise<Outreach | null> {
    const data = await this.read();
    const o = data.outreach.find((x) => x.id === id && this.inScope(x));
    return o ? normalizeOutreach(o) : null;
  }

  async getOutreachByLead(leadId: string): Promise<Outreach | null> {
    const data = await this.read();
    const o = pickCurrentOutreach(
      data.outreach.filter((x) => x.leadId === leadId && this.inScope(x)).map(normalizeOutreach),
    );
    return o ?? null;
  }

  async listOutreach(): Promise<Outreach[]> {
    const data = await this.read();
    return data.outreach.filter((o) => this.inScope(o)).map(normalizeOutreach);
  }

  async listOutreachByLeadIds(
    leadIds: string[],
    opts?: { omitBody?: boolean },
  ): Promise<Outreach[]> {
    const want = new Set(leadIds.filter(Boolean));
    if (want.size === 0) return [];
    const data = await this.read();
    return data.outreach
      .filter((o) => this.inScope(o) && want.has(o.leadId))
      .map((o) => {
        const n = normalizeOutreach(o);
        return opts?.omitBody
          ? {
              ...n,
              body: "",
              error: n.status === "failed" ? n.error : null,
            }
          : n;
      });
  }

  async findLatestSentByEmail(
    email: string,
    workspaceId?: string,
  ): Promise<Outreach | null> {
    const needle = normalizeLookupEmail(email);
    if (!needle) return null;
    const data = await this.read();
    const byTo = data.outreach
      .filter(
        (o) =>
          o.status === "sent" &&
          o.toEmail?.toLowerCase() === needle &&
          (!workspaceId || o.workspaceId === workspaceId),
      )
      .sort((a, b) => (b.sentAt ?? "").localeCompare(a.sentAt ?? ""));
    if (byTo[0]) return normalizeOutreach(byTo[0]);

    const leadIds = new Set(
      data.leads
        .filter(
          (l) =>
            (!workspaceId || l.workspaceId === workspaceId) &&
            (l.emails ?? []).some((e) => e.trim().toLowerCase() === needle),
        )
        .map((l) => l.id),
    );
    if (leadIds.size === 0) return null;
    const byLead = data.outreach
      .filter(
        (o) =>
          o.status === "sent" &&
          leadIds.has(o.leadId) &&
          (!workspaceId || o.workspaceId === workspaceId),
      )
      .sort((a, b) => (b.sentAt ?? "").localeCompare(a.sentAt ?? ""));
    return byLead[0] ? normalizeOutreach(byLead[0]) : null;
  }

  async findOutreachByMessageId(
    messageId: string,
    workspaceId?: string,
  ): Promise<Outreach | null> {
    const needle = messageId.trim();
    if (!needle) return null;
    const data = await this.read();
    const row = data.outreach
      .filter(
        (o) =>
          ((o.messageId ?? "").trim() === needle ||
            (o.rfcMessageId ?? "").trim() === needle ||
            (o.rfcMessageId ?? "").replace(/^<|>$/g, "") ===
              needle.replace(/^<|>$/g, "") ||
            (o.messageId ?? "").replace(/^<|>$/g, "") ===
              needle.replace(/^<|>$/g, "")) &&
          (!workspaceId || o.workspaceId === workspaceId),
      )
      .sort((a, b) => (b.sentAt ?? "").localeCompare(a.sentAt ?? ""))[0];
    return row ? normalizeOutreach(row) : null;
  }

  async claimWebhookEvent(
    eventId: string,
    outreachId: string,
    eventType: string,
    receivedAt: string,
  ): Promise<boolean> {
    const id = eventId.trim();
    if (!id) return true;
    return this.mutate((data) => {
      const events = data.webhookEvents ?? [];
      if (events.some((e) => e.eventId === id)) {
        return { data, result: false };
      }
      data.webhookEvents = [
        ...events,
        { eventId: id, outreachId, eventType, receivedAt },
      ];
      return { data, result: true };
    });
  }

  async countRecentSendActivity(
    sinceIso: string,
    excludeId?: string,
  ): Promise<number> {
    const data = await this.read();
    return data.outreach.filter((o) => {
      if (!this.inScope(o)) return false;
      if (excludeId && o.id === excludeId) return false;
      if (o.status === "sent" && o.sentAt && o.sentAt >= sinceIso) return true;
      if (o.status === "sending" && o.updatedAt >= sinceIso) return true;
      return false;
    }).length;
  }

  async countSentSince(
    sinceIso: string,
    opts?: { boardId?: string | null },
  ): Promise<number> {
    const data = await this.read();
    const boardId = opts?.boardId?.trim() || null;
    let boardIds: Set<string> | null = null;
    if (boardId) {
      const board = data.boards.find((b) => b.id === boardId && this.inScope(b));
      const profileId = board?.outreachProfileId?.trim() || null;
      boardIds = profileId
        ? new Set(
            data.boards
              .filter(
                (b) => this.inScope(b) && b.outreachProfileId === profileId,
              )
              .map((b) => b.id),
          )
        : new Set([boardId]);
    }
    const leadBoard = new Map(
      data.leads
        .filter((l) => this.inScope(l))
        .map((l) => [l.id, l.boardId || ""]),
    );
    return data.outreach.filter((o) => {
      if (
        !this.inScope(o) ||
        o.status !== "sent" ||
        !o.sentAt ||
        o.sentAt < sinceIso
      ) {
        return false;
      }
      if (!boardIds) return true;
      const leadBoardId = leadBoard.get(o.leadId);
      return Boolean(leadBoardId && boardIds.has(leadBoardId));
    }).length;
  }

  async clearWorkspaceData(): Promise<void> {
    const docs = await this.mutate((data) => {
      const ownedBoardIds = new Set(
        data.boards.filter((b) => b.workspaceId === this.workspaceId).map((b) => b.id),
      );
      const removed = data.documents.filter(
        (d) => (d.workspaceId ?? this.workspaceId) === this.workspaceId,
      );
      data.boardMembers = data.boardMembers.filter((m) => !ownedBoardIds.has(m.boardId));
      data.boardInvites = data.boardInvites.filter((i) => !ownedBoardIds.has(i.boardId));
      data.boardLocks = data.boardLocks.filter((l) => !ownedBoardIds.has(l.boardId));
      data.boards = data.boards.filter((b) => b.workspaceId !== this.workspaceId);
      data.runs = data.runs.filter((r) => (r.workspaceId ?? this.workspaceId) !== this.workspaceId);
      data.leads = data.leads.filter((l) => (l.workspaceId ?? this.workspaceId) !== this.workspaceId);
      data.leadNoteSeen = (data.leadNoteSeen ?? []).filter(
        (row) => row.workspaceId !== this.workspaceId,
      );
      data.outreach = data.outreach.filter(
        (o) => (o.workspaceId ?? this.workspaceId) !== this.workspaceId,
      );
      data.apiKeys = (data.apiKeys ?? []).filter(
        (k) => k.workspaceId !== this.workspaceId,
      );
      data.contacts = data.contacts.filter(
        (c) => (c.workspaceId ?? this.workspaceId) !== this.workspaceId,
      );
      data.tasks = data.tasks.filter(
        (t) => (t.workspaceId ?? this.workspaceId) !== this.workspaceId,
      );
      data.documents = data.documents.filter(
        (d) => (d.workspaceId ?? this.workspaceId) !== this.workspaceId,
      );
      return { data, result: removed };
    });
    await Promise.all(docs.map((d) => removeDocFile(d.workspaceId, d.id)));
    for (const [id, m] of [...JsonStore.mailboxes.entries()]) {
      if (m.workspaceId !== this.workspaceId) continue;
      JsonStore.mailboxes.delete(id);
      for (const key of [...JsonStore.mailboxDaily.keys()]) {
        if (key.startsWith(`${id}|`)) JsonStore.mailboxDaily.delete(key);
      }
    }
    this.idemKeys.clear();
  }

  deleteWorkspace(id: string): Promise<boolean> {
    return this.mutate((data) => {
      const before = data.workspaces.length;
      data.workspaces = data.workspaces.filter((w) => w.id !== id);
      return { data, result: data.workspaces.length < before };
    });
  }

  async listOpenSequenceDrafts(leadId: string): Promise<Outreach[]> {
    const rows = await this.listOutreachByLeadIds([leadId]);
    return rows.filter(
      (o) =>
        (o.sequenceStep ?? 0) > 0 &&
        (o.status === "draft" || o.status === "approved" || o.status === "failed"),
    );
  }

  async listDueScheduledOutreach(
    nowIso: string,
    limit = 20,
  ): Promise<Outreach[]> {
    const data = await this.read();
    return data.outreach
      .filter((o) => this.inScope(o))
      .filter(
        (o) =>
          o.scheduledFor &&
          o.scheduledFor <= nowIso &&
          (o.status === "draft" || o.status === "approved" || o.status === "failed"),
      )
      .sort((a, b) => (a.scheduledFor ?? "").localeCompare(b.scheduledFor ?? ""))
      .slice(0, limit)
      .map(normalizeOutreach);
  }

  deleteOutreach(id: string): Promise<boolean> {
    return this.mutate((data) => {
      const before = data.outreach.length;
      data.outreach = data.outreach.filter(
        (o) => !(o.id === id && this.inScope(o)),
      );
      return { data, result: data.outreach.length < before };
    });
  }

  async listApiKeys(): Promise<import("@/lib/api-keys").WorkspaceApiKey[]> {
    const data = await this.read();
    return (data.apiKeys ?? []).filter((k) => k.workspaceId === this.workspaceId);
  }

  saveApiKey(key: import("@/lib/api-keys").WorkspaceApiKey): Promise<void> {
    return this.mutate((data) => {
      data.apiKeys = data.apiKeys ?? [];
      const idx = data.apiKeys.findIndex((k) => k.id === key.id);
      if (idx === -1) data.apiKeys.push(key);
      else data.apiKeys[idx] = key;
      return { data, result: undefined };
    });
  }

  revokeApiKey(id: string): Promise<boolean> {
    return this.mutate((data) => {
      data.apiKeys = data.apiKeys ?? [];
      const row = data.apiKeys.find(
        (k) => k.id === id && k.workspaceId === this.workspaceId && !k.revokedAt,
      );
      if (!row) return { data, result: false };
      row.revokedAt = new Date().toISOString();
      return { data, result: true };
    });
  }

  async findApiKeyByHash(
    keyHash: string,
  ): Promise<import("@/lib/api-keys").WorkspaceApiKey | null> {
    const data = await this.read();
    return (
      (data.apiKeys ?? []).find((k) => k.keyHash === keyHash && !k.revokedAt) ??
      null
    );
  }

  touchApiKey(id: string, lastUsedAt: string): Promise<void> {
    return this.mutate((data) => {
      data.apiKeys = data.apiKeys ?? [];
      const row = data.apiKeys.find((k) => k.id === id);
      if (row) row.lastUsedAt = lastUsedAt;
      return { data, result: undefined };
    });
  }

  deleteAuthUser(userId: string): Promise<boolean> {
    return this.mutate((data) => {
      data.boardMembers = data.boardMembers.filter((m) => m.userId !== userId);
      data.boardLocks = data.boardLocks.filter((l) => l.userId !== userId);
      // JSON store has no Auth.js users / verification_tokens — live cascade is D1.
      return { data, result: true };
    });
  }
}
