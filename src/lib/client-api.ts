import type {
  Capabilities,
} from "@/lib/config";
import type {
  Board,
  BoardInvite,
  BoardLock,
  Deletion,
  BoardMember,
  BoardPerson,
  BoardSummary,
  Contact,
  ContactMethod,
  ConversationStep,
  CrmStage,
  AdminPlatformStats,
  AdminUserRow,
  DashboardStats,
  DeliveryStatus,
  FollowUp,
  Lead,
  LeadDocument,
  LeadWithOutreach,
  Outreach,
  PlanId,
  Run,
  SearchStrategy,
  Task,
  TaskAssignee,
  TaskStatus,
  WorkspaceSummary,
} from "@/lib/types";
import type { LocationSuggestion } from "@/app/api/geocode/route";

export interface BoardResponse {
  run: Run | null;
  leads: LeadWithOutreach[];
  /** Total leads for the board filter (paged responses may return a subset). */
  leadsTotal?: number;
  /** More lead pages available after this response. */
  leadsHasMore?: boolean;
  /** Workspace/board CRM stage totals from D1 (Pipeline badges). */
  crmStageCounts?: Record<CrmStage, number>;
  boards: BoardSummary[];
  activeBoardId: string | null;
  boardLock: BoardLock | null;
  /** Other users' recent deletions ("Deleted by X just now"). */
  deletions?: Deletion[];
  capabilities: Capabilities;
  workspace: WorkspaceSummary;
}

export interface BoardLeadsChunk {
  leads: LeadWithOutreach[];
  leadsTotal: number;
  leadsHasMore: boolean;
  activeBoardId: string | null;
}

export { LEAD_PAGE_PER_LANE } from "@/lib/lead-lanes";

/** Error thrown when a request is rejected for exceeding a plan quota (402). */
export class QuotaExceededError extends Error {
  readonly kind: "leads" | "sends" | "verifies";
  readonly planId: PlanId;
  constructor(
    message: string,
    kind: "leads" | "sends" | "verifies",
    planId: PlanId,
  ) {
    super(message);
    this.name = "QuotaExceededError";
    this.kind = kind;
    this.planId = planId;
  }
}

export class RateLimitedError extends Error {
  readonly retryAfterMs: number;
  constructor(message: string, retryAfterMs: number) {
    super(message);
    this.name = "RateLimitedError";
    this.retryAfterMs = retryAfterMs;
  }
}

/** True for fetches cancelled via AbortController (board switch etc.). */
export function isAbortError(e: unknown): boolean {
  return e instanceof DOMException
    ? e.name === "AbortError"
    : (e as { name?: string } | null)?.name === "AbortError";
}

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? "GET").toUpperCase();
  const doFetch = () =>
    fetch(url, {
      // Reads must never come from the HTTP cache (stale board after a write).
      ...(method === "GET" ? { cache: "no-store" as RequestCache } : {}),
      ...init,
      headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    });
  let res: Response;
  try {
    res = await doFetch();
    // One retry for idempotent reads on transient 5xx (Worker / D1 cold start).
    if (method === "GET" && res.status >= 500 && !init?.signal?.aborted) {
      res = await doFetch();
    }
  } catch (e) {
    if (method !== "GET" || isAbortError(e) || init?.signal?.aborted) throw e;
    res = await doFetch();
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = data as {
      error?: string;
      conflict?: boolean;
      changedBy?: string | null;
      conflicts?: unknown;
      lead?: unknown;
      quota?: { kind: "leads" | "sends" | "verifies"; planId: PlanId };
      undeliverableRemoved?: boolean;
      verifyBlocked?: boolean;
      canForce?: boolean;
      verifyReason?: string | null;
      rateLimited?: boolean;
      retryAfterMs?: number;
    };
    if (res.status === 402 && err.quota) {
      throw new QuotaExceededError(
        err.error ?? "Plan limit reached",
        err.quota.kind,
        err.quota.planId,
      );
    }
    if (res.status === 429 || err.rateLimited) {
      throw new RateLimitedError(
        err.error ?? "Rate limited",
        typeof err.retryAfterMs === "number" && err.retryAfterMs > 0
          ? err.retryAfterMs
          : 15_000,
      );
    }
    const e = new Error(err.error ?? `Request failed (${res.status})`) as Error & {
      undeliverableRemoved?: boolean;
      verifyBlocked?: boolean;
      canForce?: boolean;
      verifyReason?: string | null;
      locked?: boolean;
      status?: number;
      conflict?: {
        changedBy: string | null;
        fields: string[];
        lead: Lead | null;
      };
    };
    e.status = res.status;
    if (res.status === 409 && err.conflict) {
      e.conflict = {
        changedBy: (err.changedBy as string | null) ?? null,
        fields: Array.isArray(err.conflicts)
          ? (err.conflicts as { field: string }[]).map((c) => c.field)
          : [],
        lead: (err.lead as Lead | null) ?? null,
      };
    }
    if (err.undeliverableRemoved) e.undeliverableRemoved = true;
    if (err.verifyBlocked) e.verifyBlocked = true;
    if (err.canForce) e.canForce = true;
    if (err.verifyReason != null) e.verifyReason = err.verifyReason;
    if (res.status === 423) e.locked = true;
    throw e;
  }
  return data as T;
}

export const api = {
  board: (
    boardId?: string | null,
    opts?: {
      lite?: boolean;
      limit?: number;
      offset?: number;
      perLane?: number;
      laneOffset?: number;
    },
  ) => {
    const params = new URLSearchParams();
    params.set(
      "boardId",
      boardId && boardId !== "all" ? boardId : "all",
    );
    if (opts?.lite) params.set("lite", "1");
    if (opts?.perLane != null) {
      params.set("perLane", String(opts.perLane));
      if (opts.laneOffset != null && opts.laneOffset > 0) {
        params.set("laneOffset", String(opts.laneOffset));
      }
    } else {
      if (opts?.limit != null) params.set("limit", String(opts.limit));
      if (opts?.offset != null && opts.offset > 0) {
        params.set("offset", String(opts.offset));
      }
    }
    // Local calendar day for workspace “sent today” (Contacted header).
    const dayStart = new Date();
    dayStart.setHours(0, 0, 0, 0);
    params.set("dayStart", dayStart.toISOString());
    return jsonFetch<BoardResponse>(`/api/board?${params.toString()}`);
  },

  /** Contract + onboarding rows only — does not page the whole board. */
  leadsInSteps: (boardId: string | null | undefined, steps: string[]) => {
    const params = new URLSearchParams();
    if (boardId && boardId !== "all") params.set("boardId", boardId);
    params.set("steps", steps.join(","));
    return jsonFetch<{ leads: LeadWithOutreach[] }>(`/api/leads?${params.toString()}`);
  },

  /** Background lead pages after the first board paint. */
  boardLeadsChunk: (
    boardId: string | null | undefined,
    opts: { perLane: number; laneOffset: number; signal?: AbortSignal },
  ) => {
    const params = new URLSearchParams();
    params.set(
      "boardId",
      boardId && boardId !== "all" ? boardId : "all",
    );
    params.set("chunk", "1");
    params.set("perLane", String(opts.perLane));
    params.set("laneOffset", String(opts.laneOffset));
    return jsonFetch<BoardLeadsChunk>(`/api/board?${params.toString()}`, {
      signal: opts.signal,
    });
  },

  listBoards: () => jsonFetch<{ boards: BoardSummary[] }>("/api/boards"),

  listDueFollowUps: (boardId: string) =>
    jsonFetch<{
      followUps: Array<{
        leadId: string;
        outreachId: string;
        company: string;
        contactName: string | null;
        toEmail: string | null;
        subject: string;
        body: string;
        dueAt: string | null;
        boardId: string;
      }>;
    }>(`/api/boards/${boardId}/due-followups`),

  createBoard: (
    name: string,
    opts?: { outreachProfileId?: string | null },
  ) =>
    jsonFetch<{ board: Board }>("/api/boards", {
      method: "POST",
      body: JSON.stringify({
        name,
        outreachProfileId: opts?.outreachProfileId,
      }),
    }),

  renameBoard: (id: string, name: string) =>
    jsonFetch<{ board: Board }>(`/api/boards/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ name }),
    }),

  updateBoard: (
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
  ) =>
    jsonFetch<{ board: Board }>(`/api/boards/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),

  deleteBoard: (id: string) =>
    jsonFetch<{ ok: boolean }>(`/api/boards/${id}`, { method: "DELETE" }),

  inviteToBoard: (boardId: string, email: string) =>
    jsonFetch<{ invite: BoardInvite; emailSent: boolean }>(
      `/api/boards/${boardId}/invites`,
      {
        method: "POST",
        body: JSON.stringify({ email }),
      },
    ),

  listBoardInvites: (boardId: string) =>
    jsonFetch<{ invites: BoardInvite[]; members: BoardMember[]; people: BoardPerson[] }>(
      `/api/boards/${boardId}/invites`,
    ),

  listMyInvites: () => jsonFetch<{ invites: BoardInvite[] }>("/api/invites"),

  acceptInvite: (inviteId: string) =>
    jsonFetch<{ member: BoardMember }>("/api/invites", {
      method: "POST",
      body: JSON.stringify({ inviteId }),
    }),

  getBoardLock: (boardId: string) =>
    jsonFetch<{ lock: BoardLock | null }>(`/api/boards/${boardId}/lock`),

  bulkUpdateLeads: (body: {
    ids: string[];
    crmStage?: CrmStage;
    companyType?: string | null;
    addTags?: string[];
    removeTags?: string[];
    redraft?: boolean;
  }) =>
    jsonFetch<{ updated: number; redrafted: number }>("/api/leads/bulk-update", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  dashboard: (boardId?: string | null) => {
    const q =
      boardId && boardId !== "all"
        ? `?boardId=${encodeURIComponent(boardId)}`
        : "";
    return jsonFetch<DashboardStats & { workspace: WorkspaceSummary }>(
      `/api/dashboard${q}`,
    );
  },

  adminOverview: () => jsonFetch<AdminPlatformStats>("/api/admin/overview"),

  adminUsers: () => jsonFetch<{ users: AdminUserRow[] }>("/api/admin/users"),

  createInsiderInvite: () =>
    jsonFetch<{ url: string; expiresInDays: number; note: string }>(
      "/api/admin/insider-invite",
      { method: "POST" },
    ),

  adminDeleteUser: (workspaceId: string) =>
    jsonFetch<{ ok: boolean }>("/api/admin/users", {
      method: "DELETE",
      body: JSON.stringify({ workspaceId }),
    }),

  adminSetFindLeads: (workspaceId: string, findLeadsEnabled: boolean) =>
    jsonFetch<{ ok: boolean; findLeadsEnabled: boolean }>("/api/admin/users", {
      method: "PATCH",
      body: JSON.stringify({ workspaceId, findLeadsEnabled }),
    }),

  deleteAccount: () =>
    jsonFetch<{ ok: boolean }>("/api/account", { method: "DELETE" }),

  createRun: (input: {
    niche: string;
    location?: string;
    offerNotes?: string;
    senderName?: string;
    subjectTemplate?: string;
    autoDraft?: boolean;
    staticBody?: boolean;
    aiPersonalize?: boolean;
    searchStrategy?: SearchStrategy;
    maxLeads?: number;
    demo?: boolean;
    boardId?: string | null;
  }) =>
    jsonFetch<{ run: Run }>("/api/runs", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  resetUsage: () =>
    jsonFetch<{ ok: boolean }>("/api/workspace/reset-usage", { method: "POST" }),

  setPlanDev: (planId: PlanId, workspaceId?: string) =>
    jsonFetch<{ ok: boolean; planId: PlanId; workspaceId: string }>("/api/workspace/set-plan", {
      method: "POST",
      body: JSON.stringify({ planId, workspaceId }),
    }),

  clearBoard: () =>
    jsonFetch<{ ok: boolean }>("/api/board", { method: "DELETE" }),

  geocode: (q: string) =>
    jsonFetch<{ coords: { lat: number; lng: number } | null }>(
      `/api/geocode?q=${encodeURIComponent(q)}`,
    ),

  listRuns: () => jsonFetch<{ runs: Run[] }>("/api/runs"),

  runWithLeads: (id: string) =>
    jsonFetch<{ run: Run; leads: LeadWithOutreach[] }>(`/api/runs/${id}`),

  draft: (
    leadId: string,
    opts?: {
      signOff?: string;
      offerNotes?: string;
      subjectTemplate?: string;
      staticBody?: boolean;
      aiPersonalize?: boolean;
      forceLang?: string;
    },
  ) =>
    jsonFetch<{ outreach: Outreach }>("/api/outreach", {
      method: "POST",
      body: JSON.stringify({
        leadId,
        ...(opts?.signOff !== undefined ? { signOff: opts.signOff } : {}),
        // Always pass offerNotes when set (incl. "") so empty profile ≠ run fallback.
        ...(opts && "offerNotes" in opts ? { offerNotes: opts.offerNotes ?? "" } : {}),
        ...(opts?.subjectTemplate !== undefined
          ? { subjectTemplate: opts.subjectTemplate }
          : {}),
        ...(opts?.staticBody !== undefined ? { staticBody: opts.staticBody } : {}),
        ...(opts?.aiPersonalize !== undefined
          ? { aiPersonalize: opts.aiPersonalize }
          : {}),
        ...(opts?.forceLang !== undefined ? { forceLang: opts.forceLang } : {}),
      }),
    }),

  updateOutreach: (
    id: string,
    patch: {
      subject?: string;
      body?: string;
      toEmail?: string | null;
      decision?: "approved" | "rejected";
      deliveryStatus?: DeliveryStatus;
    },
  ) =>
    jsonFetch<{ outreach: Outreach }>(`/api/outreach/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),

  send: (outreachId: string, opts?: { skipVerify?: boolean }) =>
    jsonFetch<{
      ok: boolean;
      error?: string;
      outreach?: Outreach;
      followUps?: FollowUp[];
      provider?: "google" | "resend" | "maileroo" | "smtp" | "demo";
      verifyBlocked?: boolean;
      canForce?: boolean;
    }>("/api/send", {
      method: "POST",
      body: JSON.stringify({
        outreachId,
        ...(opts?.skipVerify ? { skipVerify: true } : {}),
      }),
    }),

  createLead: (opts?: {
    boardId?: string | null;
    company?: string;
    website?: string | null;
    emails?: string[];
    phones?: string[];
    contactName?: string | null;
    location?: string | null;
    companyType?: string | null;
  }) =>
    jsonFetch<{ lead: LeadWithOutreach }>("/api/leads", {
      method: "POST",
      body: JSON.stringify({
        boardId: opts?.boardId ?? null,
        ...(opts?.company != null ? { company: opts.company } : {}),
        ...(opts?.website !== undefined ? { website: opts.website } : {}),
        ...(opts?.emails ? { emails: opts.emails } : {}),
        ...(opts?.phones ? { phones: opts.phones } : {}),
        ...(opts?.contactName !== undefined
          ? { contactName: opts.contactName }
          : {}),
        ...(opts?.location !== undefined ? { location: opts.location } : {}),
        ...(opts?.companyType !== undefined
          ? { companyType: opts.companyType }
          : {}),
      }),
    }),

  searchLeads: (opts: {
    q: string;
    boardId?: string | null;
    limit?: number;
    signal?: AbortSignal;
  }) => {
    const params = new URLSearchParams({ q: opts.q });
    if (opts.boardId) params.set("boardId", opts.boardId);
    if (opts.limit) params.set("limit", String(opts.limit));
    return jsonFetch<{
      results: Array<{
        id: string;
        company: string;
        contactName: string | null;
        emails: string[];
        phones: string[];
        website: string | null;
        crmStage: string;
        score: number;
      }>;
    }>(`/api/leads/search?${params.toString()}`, { signal: opts.signal });
  },

  findDuplicateLeads: (opts: {
    boardId?: string | null;
    excludeId?: string | null;
    company?: string | null;
    emails?: string[];
    phones?: string[];
    website?: string | null;
  }) => {
    const params = new URLSearchParams();
    if (opts.boardId) params.set("boardId", opts.boardId);
    if (opts.excludeId) params.set("excludeId", opts.excludeId);
    if (opts.company) params.set("company", opts.company);
    if (opts.emails?.length) params.set("emails", opts.emails.join(","));
    if (opts.phones?.length) params.set("phones", opts.phones.join(","));
    if (opts.website) params.set("website", opts.website);
    return jsonFetch<{
      matches: Array<{
        id: string;
        company: string;
        boardId: string | null;
        reasons: Array<"email" | "phone" | "website" | "name">;
      }>;
    }>(`/api/leads/duplicates?${params.toString()}`);
  },

  /** Full lead + outreach body (board list omits heavy fields). */
  getLead: (id: string) =>
    jsonFetch<{ lead: LeadWithOutreach }>(`/api/leads/${id}`),

  markLeadNotesSeen: (id: string) =>
    jsonFetch<{ lead: LeadWithOutreach }>(`/api/leads/${id}/notes-seen`, {
      method: "POST",
    }),

  updateLead: (
    id: string,
    patch: {
      crmStage?: CrmStage;
      contactMethods?: ContactMethod[];
      notes?: string | null;
      companyType?: string | null;
      company?: string;
      website?: string | null;
      emails?: string[];
      phones?: string[];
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
      leadSource?: "web" | "becon" | "outreach" | "direct_email" | null;
      ownerName?: "Alex" | "Ona" | null;
      emailThreadUrl?: string | null;
      lastEmailAt?: string | null;
      lastEmailSummary?: string | null;
      nextAction?: string | null;
      nextActionDue?: string | null;
      contactName?: string | null;
    },
    concurrency?: { base?: Record<string, unknown>; force?: boolean },
  ) =>
    jsonFetch<{ lead: Lead }>(`/api/leads/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ ...patch, ...(concurrency ?? {}) }),
    }),

  deleteLead: (id: string) =>
    jsonFetch<{ ok: boolean }>(`/api/leads/${id}`, { method: "DELETE" }),

  /**
   * Bulk-delete. Prefer `boardId` (set-based clear) when wiping a whole board —
   * the ids path is capped at 500/request and is chunked here as a fallback.
   */
  deleteLeads: async (
    ids: string[],
    opts?: {
      boardId?: string | null;
      /** When true + boardId set, clear the board in one request (no id list). */
      clearBoard?: boolean;
      onProgress?: (done: number, total: number) => void;
    },
  ) => {
    if (opts?.clearBoard && opts.boardId) {
      opts.onProgress?.(0, Math.max(ids.length, 1));
      const result = await jsonFetch<{ deleted: number }>(
        "/api/leads/bulk-delete",
        {
          method: "POST",
          body: JSON.stringify({ boardId: opts.boardId }),
        },
      );
      opts.onProgress?.(ids.length || result.deleted, ids.length || result.deleted);
      return result;
    }

    const CHUNK = 500;
    const unique = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
    let deleted = 0;
    for (let i = 0; i < unique.length; i += CHUNK) {
      const chunk = unique.slice(i, i + CHUNK);
      const result = await jsonFetch<{ deleted: number }>(
        "/api/leads/bulk-delete",
        {
          method: "POST",
          body: JSON.stringify({ ids: chunk }),
        },
      );
      deleted += result.deleted;
      opts?.onProgress?.(
        Math.min(i + chunk.length, unique.length),
        unique.length,
      );
    }
    return { deleted };
  },

  suggestLocations: (q: string) =>
    jsonFetch<{ suggestions: LocationSuggestion[] }>(
      `/api/geocode?suggest=1&q=${encodeURIComponent(q)}`,
    ),

  checkout: (planId: PlanId) =>
    jsonFetch<{ url: string | null }>("/api/billing/checkout", {
      method: "POST",
      body: JSON.stringify({ planId }),
    }),

  portal: () =>
    jsonFetch<{ url: string | null }>("/api/billing/portal", { method: "POST" }),

  firecrawlUsage: () =>
    jsonFetch<FirecrawlUsage>("/api/providers/firecrawl/usage"),

  /** MyEmailVerifier credit balance — ADR 0016 / 0024. */
  verifyUsage: () => jsonFetch<VerifyUsage>("/api/providers/verify/usage"),

  mapImportColumns: (headers: string[]) =>
    jsonFetch<{
      mapping: Partial<{
        company: number;
        emails: number;
        website: number;
        phones: number;
        location: number;
        contactName: number;
        companyType: number;
        crmStage: number;
      }> | null;
    }>("/api/ai/map-columns", {
      method: "POST",
      body: JSON.stringify({ headers }),
    }),

  listContacts: (boardId?: string | null, signal?: AbortSignal) => {
    const q = boardId ? `?boardId=${encodeURIComponent(boardId)}` : "";
    return jsonFetch<{ contacts: Contact[] }>(`/api/contacts${q}`, { signal });
  },

  createContact: (input: {
    boardId: string;
    name: string;
    organization?: string | null;
    email?: string | null;
    phone?: string | null;
    location?: string | null;
  }) =>
    jsonFetch<{ contact: Contact }>("/api/contacts", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  updateContact: (
    id: string,
    patch: {
      name?: string;
      organization?: string | null;
      email?: string | null;
      phone?: string | null;
      location?: string | null;
      followUps?: FollowUp[];
    },
  ) =>
    jsonFetch<{ contact: Contact }>(`/api/contacts/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),

  deleteContact: (id: string) =>
    jsonFetch<{ ok: boolean }>(`/api/contacts/${id}`, { method: "DELETE" }),

  listTasks: (boardId?: string | null, signal?: AbortSignal) => {
    const q = boardId ? `?boardId=${encodeURIComponent(boardId)}` : "";
    return jsonFetch<{ tasks: Task[] }>(`/api/tasks${q}`, { signal });
  },

  createTask: (input: {
    boardId?: string | null;
    title: string;
    ownerUserId?: string | null;
    ownerName?: string | null;
    assignees?: TaskAssignee[];
    deadline?: string | null;
    status?: TaskStatus;
    leadId?: string | null;
    contactId?: string | null;
  }) =>
    jsonFetch<{ task: Task }>("/api/tasks", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  updateTask: (
    id: string,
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
  ) =>
    jsonFetch<{ task: Task }>(`/api/tasks/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),

  deleteTask: (id: string) =>
    jsonFetch<{ ok: boolean }>(`/api/tasks/${id}`, { method: "DELETE" }),

  listLeadDocuments: (leadId: string) =>
    jsonFetch<{ documents: LeadDocument[] }>(`/api/leads/${leadId}/documents`),

  uploadLeadDocument: async (leadId: string, file: File) => {
    const body = new FormData();
    body.append("file", file);
    const res = await fetch(`/api/leads/${leadId}/documents`, {
      method: "POST",
      body,
    });
    const data = (await res.json().catch(() => ({}))) as {
      document?: LeadDocument;
      error?: string;
    };
    if (!res.ok) {
      throw new Error(data.error || `Upload failed (${res.status})`);
    }
    if (!data.document) throw new Error("Upload failed");
    return { document: data.document };
  },

  deleteLeadDocument: (leadId: string, docId: string) =>
    jsonFetch<{ ok: boolean }>(`/api/leads/${leadId}/documents/${docId}`, {
      method: "DELETE",
    }),
};

export type FirecrawlUsage = {
  available: boolean;
  provider: "firecrawl";
  remainingCredits: number | null;
  planCredits: number | null;
  error?: string;
};

export type VerifyUsage = {
  available: boolean;
  provider: "myemailverifier";
  remainingCredits: number | null;
  permanentCredits: number | null;
  recurringCredits: number | null;
  /** MyEmailVerifier free tier hint (100/day) — for UI copy only. */
  dailyFreeHint?: number | null;
  error?: string;
};

/** @deprecated Use VerifyUsage. */
