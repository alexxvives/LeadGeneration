"use client";

import { startBulkLockKeepalive } from "@/lib/bulk-lock-keepalive";
import { isUsageChargeEventId, toggleUsageChargeDone } from "@/lib/usage-charges";
import {
  deletionNoticeText,
  findBoardDeletion,
  findLeadDeletion,
} from "@/lib/deletion-notice";
import type { Deletion } from "@/lib/types";
import { DeletedNotice } from "@/components/studio/DeletedNotice";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { useRouter, useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import { useSession } from "next-auth/react";
import {
  api,
  LEAD_PAGE_PER_LANE,
  isAbortError,
  QuotaExceededError,
  RateLimitedError,
  type BoardResponse,
} from "@/lib/client-api";
import {
  AMBIGUOUS_SEND_ERROR,
  isAmbiguousProviderSent,
  isStaleSending,
} from "@/lib/outreach/subject-guard";
import type { BoardPerson, Contact, ContactMethod, ConversationStep, CrmStage, FollowUp, Lead, LeadWithOutreach, PlanId, Task } from "@/lib/types";
import {
  mergeFollowUpLists,
  markNewestPendingFollowUpDone,
  markNewestPendingTaskDone,
  todayIsoDate,
} from "@/lib/follow-ups";
import { contactMethodLabel, rememberDroppedContactMethods } from "@/lib/contact-methods";
import {
  droppedFollowUpIdSet,
  mergeMutationIntoCached,
  mergeSlimIntoCached,
  rememberDroppedFollowUps,
} from "@/lib/lead-cache";
import {
  BulkActivityChip,
  BoardLockUiProvider,
  type BulkLockKind,
} from "./board-lock";
import { SearchPanel, type SearchValues } from "./SearchPanel";
import { LeadTable } from "./LeadTable";
import { prefetchLeadGeocodes } from "@/lib/geocode-client";
import { UpgradeModal } from "./UpgradeModal";
import { VerifyLimitModal } from "./VerifyLimitModal";
import { crmStageLabel, Spinner } from "@/components/ui";
import { CheckIcon } from "@/components/icons";
import { ExportButton } from "./ExportButton";
import { FindEmailsButton } from "./FindEmailsButton";
import { isSystemCustomField } from "@/lib/lead-ownership";
import { PipelineFocusToggle, PipelineView } from "./PipelineView";
import {
  OutreachView,
  canRedraftOutreach,
  needsOutreachDraft,
} from "./OutreachView";
import { ConversationsView } from "./ConversationsView";
import { ContactDrawer } from "./ContactDrawer";
import { ContactsView } from "./ContactsView";
import { TasksView } from "./TasksView";
import { RunsView } from "./RunsView";
import { ImportLeadsPanel } from "./ImportLeadsPanel";
import { LayoutToggle, EmptyState, LoadError, SearchProgress } from "./StudioHelpers";
import {
  StudioViewSkeleton,
  LeadsLayoutSkeleton,
  OutreachSkeleton,
  PipelineSkeleton,
  CalendarSkeleton,
  ConversationsSkeleton,
  ContactsSkeleton,
  MapSkeleton,
  AdminPlatformSkeleton,
  AdminUsersSkeleton,
  useDeferredLoading,
} from "./skeletons";
import { recordWarmupSend } from "@/lib/email/warmup";
import {
  draftFlagsFromProfile,
  hydrateOutreachProfilesFromServer,
  loadSenderProfile,
  pitchForLang,
  profileForBoardId,
  profileLangRouting,
  resolveDraftLang,
  resolveSignature,
  subjectForLang,
} from "@/lib/sender-profile";
import { BoardAssignModal, type BoardDestination } from "./BoardAssignModal";
import { DashboardView } from "./DashboardView";
import { BoardsView } from "./BoardsView";
import { loadStoredBoardFilter, storeBoardFilter } from "./BoardPicker";
import { BOARD_REFRESH_EVENT } from "./GettingStartedWizard";
import {
  loadStudioUiPrefs,
  saveStudioUiPrefs,
  type LeadsLayout,
} from "./studio-ui-prefs";
import { Select } from "@/components/ui/Select";
import { Modal } from "@/components/ui/Modal";
import {
  TypeFilterMenu,
  canonicalCompanyType,
  companyTypeKey,
} from "./TypeFilterMenu";
import { CollapsibleLeadSearch } from "./CollapsibleLeadSearch";
import { PhoneTopBarSlot } from "./PhoneTopBarSlot";
import { LeadsFilterMenu } from "./LeadsFilterMenu";
import { quotaPressure, useQuotaHint } from "./quota-hint";
import { useMinBreakpoint } from "./use-min-breakpoint";
import { PlusIcon } from "@/components/icons";
import type { BoardSummary, ImportLeadRow } from "@/lib/types";
// Heavy views/panels load on first use instead of in the main Studio chunk.
const LeadMap = dynamic(() => import("./LeadMap").then((m) => m.LeadMap), {
  ssr: false,
  loading: () => <MapSkeleton />,
});
const LeadDrawer = dynamic(() =>
  import("./LeadDrawer").then((m) => m.LeadDrawer),
);
const CalendarView = dynamic(
  () => import("./CalendarView").then((m) => m.CalendarView),
  { loading: () => <CalendarSkeleton /> },
);
const AdminPlatformView = dynamic(
  () => import("./AdminPlatformView").then((m) => m.AdminPlatformView),
  { loading: () => <AdminPlatformSkeleton /> },
);
const AdminUsersView = dynamic(
  () => import("./AdminUsersView").then((m) => m.AdminUsersView),
  { loading: () => <AdminUsersSkeleton /> },
);
import {
  LEAD_BACKFILL_CONCURRENCY,
  LEAD_BACKFILL_PER_LANE,
} from "@/lib/lead-lanes";

const CRM_STAGE_FILTERS: CrmStage[] = [
  "new",
  "contacted",
  "in_conversation",
  "closed",
  "not_interested",
];

type Toast = {
  id: string;
  kind: "ok" | "err";
  text: string;
  actionLabel?: string;
  onAction?: () => void;
};
type UpgradePrompt = { kind: "leads" | "sends"; planId: PlanId };
type StudioView =
  | "board"
  | "pipeline"
  | "leads"
  | "outreach"
  | "conversations"
  | "contacts"
  | "tasks"
  | "calendar"
  | "runs"
  | "dashboard"
  | "boards"
  | "admin"
  | "admin-users";
/** Views kept mounted after first visit so filters / sort / scroll survive. */
type StickyView = "pipeline" | "outreach" | "leads";

function omitDroppedLeadIds<T extends { id: string }>(
  leads: T[],
  dropped: ReadonlySet<string>,
): T[] {
  if (dropped.size === 0) return leads;
  return leads.filter((l) => !dropped.has(l.id));
}

function appendUnseenLeads(
  existing: LeadWithOutreach[],
  incoming: LeadWithOutreach[],
  dropped: ReadonlySet<string>,
): LeadWithOutreach[] {
  const have = new Set(existing.map((l) => l.id));
  const added = incoming.filter((l) => !have.has(l.id) && !dropped.has(l.id));
  return added.length === 0 ? existing : [...existing, ...added];
}

function viewFromParams(view: string | null): StudioView {
  if (view === "pipeline") return "pipeline";
  if (view === "leads") return "leads";
  if (view === "outreach") return "outreach";
  if (view === "conversations") return "conversations";
  if (view === "contacts") return "contacts";
  if (view === "tasks") return "tasks";
  if (view === "calendar") return "calendar";
  if (view === "runs") return "runs";
  if (view === "dashboard") return "dashboard";
  if (view === "boards") return "boards";
  if (view === "admin") return "admin";
  if (view === "admin-users") return "admin-users";
  return "board";
}

/** Keep last leads for inactive panes so filter updates don’t re-render all layouts. */
function useActiveLeads(
  active: boolean,
  leads: LeadWithOutreach[],
): LeadWithOutreach[] {
  const ref = useRef(leads);
  if (active) ref.current = leads;
  return ref.current;
}

function queryForView(next: StudioView, boardId?: string | null): string {
  const params = new URLSearchParams();
  if (next === "pipeline") params.set("view", "pipeline");
  else if (next === "leads") params.set("view", "leads");
  else if (next === "outreach") params.set("view", "outreach");
  else if (next === "conversations") params.set("view", "conversations");
  else if (next === "contacts") params.set("view", "contacts");
  else if (next === "tasks") params.set("view", "tasks");
  else if (next === "calendar") params.set("view", "calendar");
  else if (next === "runs") params.set("view", "runs");
  else if (next === "dashboard") params.set("view", "dashboard");
  else if (next === "boards") params.set("view", "boards");
  else if (next === "admin") params.set("view", "admin");
  else if (next === "admin-users") params.set("view", "admin-users");
  if (boardId && boardId !== "all") params.set("board", boardId);
  const q = params.toString();
  return q ? `?${q}` : "";
}

// ─── Studio root ─────────────────────────────────────────────────────────────

function LeadLoadRing({ loaded, total }: { loaded: number; total: number }) {
  const pct = total > 0 ? Math.min(1, loaded / total) : 0;
  const turn = 2 * Math.PI * 14;
  return (
    <div
      className="inline-flex items-center gap-2"
      role="status"
      aria-live="polite"
      aria-label={`Loading leads, ${loaded} of ${total}`}
      title={`${loaded} of ${total} leads loaded`}
    >
      <svg viewBox="0 0 36 36" className="h-8 w-8 -rotate-90" aria-hidden>
        <circle cx="18" cy="18" r="14" fill="none" strokeWidth="3" className="stroke-white/10" />
        <circle
          cx="18"
          cy="18"
          r="14"
          fill="none"
          strokeWidth="3"
          strokeLinecap="round"
          className="stroke-aurora-400 transition-[stroke-dasharray] duration-300"
          strokeDasharray={`${pct * turn} ${turn}`}
        />
      </svg>
      <span className="text-[11px] tabular-nums text-mist-400">
        {loaded}/{total}
      </span>
    </div>
  );
}

/** Largest CRM stage count (upper bound for any hydrate lane). */
function largestStage(data: { crmStageCounts?: Record<string, number> }): number {
  return Math.max(0, ...Object.values(data.crmStageCounts ?? {}));
}

export function Studio() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { data: session } = useSession();
  const actorName =
    (session?.user?.name as string | undefined)?.trim() ||
    (session?.user?.email as string | undefined)?.split("@")[0] ||
    null;
  const sessionUserId =
    session?.userId ??
    (session?.user as { id?: string } | undefined)?.id ??
    null;
  const sessionUserIdRef = useRef<string | null>(sessionUserId);
  sessionUserIdRef.current = sessionUserId;
  const rawView = searchParams.get("view");
  const view = viewFromParams(rawView);
  const boardParam = searchParams.get("board");

  // Prefer URL; if nav omitted `board`, keep the stored sidebar selection.
  const filterBoardId = (() => {
    if (boardParam === "all") return null;
    if (boardParam) return boardParam;
    if (typeof window === "undefined") return null;
    const stored = loadStoredBoardFilter();
    return !stored || stored === "all" ? null : stored;
  })();

  const [board, setBoard] = useState<BoardResponse | null>(null);
  const [boards, setBoards] = useState<BoardSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [pipelineFocus, setPipelineFocus] = useState<"stages" | "conversation">(
    "stages",
  );
  const hasLoadedRef = useRef(false);

  const [running, setRunning] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Board the user is on, deleted by someone else (tombstone from the poll).
  const [deletedBoard, setDeletedBoard] = useState<Deletion | null>(null);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [contactsReady, setContactsReady] = useState(false);
  const [contactsError, setContactsError] = useState<string | null>(null);
  const [contactsReloadKey, setContactsReloadKey] = useState(0);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [tasksReady, setTasksReady] = useState(false);
  const [tasksError, setTasksError] = useState<string | null>(null);
  /** Board leads could not load (first page) — show Retry instead of empty. */
  const [boardError, setBoardError] = useState<string | null>(null);
  const [boardReloadKey, setBoardReloadKey] = useState(0);
  /** Mirrors boardLiteRef so effects re-run when a lite (no-leads) board lands. */
  const [boardLite, setBoardLite] = useState(false);
  const [boardPeople, setBoardPeople] = useState<BoardPerson[]>([]);
  const [tasksAddOpen, setTasksAddOpen] = useState(false);
  const [selectedContactId, setSelectedContactId] = useState<string | null>(null);
  const [drawerMode, setDrawerMode] = useState<"info" | "draft">("info");
  const [drawerPromptNote, setDrawerPromptNote] = useState<
    false | "call" | "missed"
  >(false);
  const [layout, setLayout] = useState<LeadsLayout>("table");
  /** Toggle highlight — updates urgently; `layout` (pane) may lag in a transition. */
  const [layoutTab, setLayoutTab] = useState<LeadsLayout>("table");
  /** Explicit pick on narrow screens — does not overwrite the desktop-stored layout. */
  const [narrowLayout, setNarrowLayout] = useState<LeadsLayout | null>(null);
  const isLg = useMinBreakpoint("lg");
  const { setWarn: setQuotaWarn } = useQuotaHint();
  /** Keep each layout mounted after first visit so switching stays instant. */
  const [visitedLayouts, setVisitedLayouts] = useState<Set<LeadsLayout>>(
    () => new Set(["table"]),
  );
  /** Keep Pipeline / Outreach / Leads mounted so re-entering doesn’t rebuild. */
  const [visitedSticky, setVisitedSticky] = useState<Set<StickyView>>(
    () => new Set(),
  );
  const [pipelineFilter, setPipelineFilter] = useState<CrmStage | "all">("all");
  const [leadSearch, setLeadSearch] = useState("");
  /** Outreach-only company-type filter (chrome next to search). */
  const [outreachTypeFilter, setOutreachTypeFilter] = useState("all");
  /** Skip the first persist pass so we don’t overwrite sessionStorage with defaults. */
  const skipUiPrefsPersistRef = useRef(true);
  const [leadsHydrating, setLeadsHydrating] = useState(false);
  /** Latest board load wins: only it may clear loading / hydrating flags. */
  const loadTokenRef = useRef(0);
  /** Background pages after first paint — UI stays interactive. */
  const [leadsBackfilling, setLeadsBackfilling] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [noteUndo, setNoteUndo] = useState<{
    leadId: string;
    note: FollowUp;
  } | null>(null);
  const noteUndoTimerRef = useRef<number | null>(null);
  const [toastHost, setToastHost] = useState<HTMLElement | null>(null);
  const [upgrade, setUpgrade] = useState<UpgradePrompt | null>(null);
  const [verifyLimitPlan, setVerifyLimitPlan] = useState<PlanId | null>(null);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  /** Concurrent outreach actions — per lead/outreach id (send verify is non-blocking). */
  const [outreachBusyIds, setOutreachBusyIds] = useState<string[]>([]);
  const markOutreachBusy = useCallback((...ids: string[]) => {
    setOutreachBusyIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) next.add(id);
      return [...next];
    });
  }, []);
  const clearOutreachBusy = useCallback((...ids: string[]) => {
    setOutreachBusyIds((prev) => prev.filter((id) => !ids.includes(id)));
  }, []);
  const [addingLead, setAddingLead] = useState(false);
  const [importProgress, setImportProgress] = useState<{
    /** Smooth display value (may lead confirmed slightly). */
    done: number;
    total: number;
  } | null>(null);
  const [draftProgress, setDraftProgress] = useState<{
    done: number;
    total: number;
    failed: number;
  } | null>(null);
  const draftAbortRef = useRef<AbortController | null>(null);
  const [deletingLeads, setDeletingLeads] = useState(false);
  const [deleteProgress, setDeleteProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const importAbortRef = useRef<AbortController | null>(null);
  const importRunIdRef = useRef<string | null>(null);
  const importConfirmedRef = useRef(0);
  const [pendingSendId, setPendingSendId] = useState<string | null>(null);
  const [verifyWarn, setVerifyWarn] = useState<{
    outreachId: string;
    email: string | null;
    message: string;
    reason: string | null;
  } | null>(null);
  const [pendingSearch, setPendingSearch] = useState<SearchValues | null>(null);
  const [pendingImport, setPendingImport] = useState<ImportLeadRow[] | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [leadsMoreOpen, setLeadsMoreOpen] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [assignMode, setAssignMode] = useState<"search" | "import">("search");
  const [boardCreateReq, setBoardCreateReq] = useState(0);
  const [creatingContact, setCreatingContact] = useState(false);
  const activeRunIdRef = useRef<string | null>(null);
  const verifyLimitShownRef = useRef(false);
  const filterBoardIdRef = useRef<string | null>(filterBoardId);
  filterBoardIdRef.current = filterBoardId;
  const viewRef = useRef(view);
  viewRef.current = view;
  const prevViewRef = useRef(view);
  useEffect(() => {
    if (prevViewRef.current === view) return;
    prevViewRef.current = view;
    setLeadSearch("");
    if (view !== "contacts") setCreatingContact(false);
  }, [view]);
  const boardLiteRef = useRef(false);
  const boardRef = useRef<BoardResponse | null>(null);
  const leadsGenRef = useRef(0);
  /** Ids removed this session — stale polls must not push them back onto the board. */
  const droppedLeadIdsRef = useRef(new Set<string>());
  const leadsBackfillingRef = useRef(false);
  const loadInFlightRef = useRef(false);
  /** Serialize CRM PATCHes per lead so a heal cannot last-write-win over a newer journal. */
  const leadWriteTailRef = useRef(new Map<string, Promise<void>>());
  const setView = useCallback(
    (next: StudioView) => {
      const stored = loadStoredBoardFilter();
      const bid = stored === "all" ? null : stored;
      router.replace(`/app${queryForView(next, bid)}`, { scroll: false });
    },
    [router],
  );

  const toastTimers = useRef(new Map<string, number>());
  const toast = useCallback(
    (
      kind: Toast["kind"],
      text: string,
      ms = 4200,
      key?: string,
      action?: { label: string; onClick: () => void },
    ) => {
      const id = key ?? `t-${Date.now()}-${Math.random()}`;
      const prev = toastTimers.current.get(id);
      if (prev) window.clearTimeout(prev);
      setToasts((t) => [
        ...t.filter((x) => x.id !== id),
        {
          id,
          kind,
          text,
          actionLabel: action?.label,
          onAction: action?.onClick,
        },
      ]);
      const timer = window.setTimeout(() => {
        toastTimers.current.delete(id);
        setToasts((t) => t.filter((x) => x.id !== id));
      }, ms);
      toastTimers.current.set(id, timer);
    },
    [],
  );

  const dismissToast = useCallback((key: string) => {
    const prev = toastTimers.current.get(key);
    if (prev) window.clearTimeout(prev);
    toastTimers.current.delete(key);
    setToasts((t) => t.filter((x) => x.id !== key));
  }, []);

  useEffect(() => {
    setToastHost(document.body);
  }, []);

  useEffect(
    () => () => {
      if (noteUndoTimerRef.current != null) {
        window.clearTimeout(noteUndoTimerRef.current);
      }
    },
    [],
  );

  const handleError = useCallback(
    (e: unknown) => {
      if (e instanceof QuotaExceededError) {
        setQuotaWarn(true);
        if (e.kind === "verifies") setVerifyLimitPlan(e.planId);
        else setUpgrade({ kind: e.kind, planId: e.planId });
        toast(
          "err",
          e.message || "Plan limit reached.",
          8000,
          "quota-hit",
          {
            label: "Settings",
            onClick: () => router.push("/app/settings"),
          },
        );
      } else if (e instanceof RateLimitedError) {
        const sec = Math.max(1, Math.ceil(e.retryAfterMs / 1000));
        toast(
          "err",
          e.message ||
            `Sending too fast — try again in ${sec}s.`,
          Math.min(12_000, e.retryAfterMs + 2000),
          "rate-limit",
        );
      } else {
        toast("err", (e as Error).message);
      }
    },
    [toast, router, setQuotaWarn],
  );

  const refresh = useCallback(async (opts?: { forceFull?: boolean; replace?: boolean }) => {
    const replace = !!opts?.replace || !!opts?.forceFull;
    const v = viewRef.current;
    const lite =
      !opts?.forceFull &&
      (v === "dashboard" ||
        v === "boards" ||
        v === "admin" ||
        v === "admin-users");
    const boardKey = filterBoardIdRef.current;

    // Dashboard/boards/admin: keep cached leads so returning to Leads is instant.
    // Only reuse leads when the sidebar board filter matches — otherwise a board
    // switch poisons activeBoardId while leaving the previous board's rows.
    if (lite) {
      // A full load started while this lite request was in flight must win:
      // never let a late lite response overwrite its leads (H1 race).
      const genAtStart = leadsGenRef.current;
      const data = await api.board(boardKey, { lite: true });
      if (filterBoardIdRef.current !== boardKey) return data;
      setBoards(data.boards ?? []);
      {
        const gone = findBoardDeletion(data.deletions, boardKey);
        if (gone) setDeletedBoard(gone);
      }
      if (leadsGenRef.current !== genAtStart || loadInFlightRef.current) {
        return data;
      }
      const prevBoard = boardRef.current;
      const prevSame =
        (prevBoard?.activeBoardId ?? null) === (boardKey ?? null);
      const liteNow =
        prevSame && prevBoard?.leads?.length
          ? prevBoard.leadsHasMore !== false
          : true;
      boardLiteRef.current = liteNow;
      setBoardLite(liteNow);
      setBoard((prev) => {
        const sameBoard = (prev?.activeBoardId ?? null) === (boardKey ?? null);
        if (sameBoard && prev?.leads?.length) {
          return {
            ...data,
            leads: omitDroppedLeadIds(prev.leads, droppedLeadIdsRef.current),
            leadsTotal: prev.leadsTotal ?? prev.leads.length,
            leadsHasMore: prev.leadsHasMore ?? false,
          };
        }
        return {
          ...data,
          leads: omitDroppedLeadIds(
            sameBoard ? (prev?.leads ?? data.leads) : data.leads,
            droppedLeadIdsRef.current,
          ),
          leadsTotal: data.leadsTotal ?? 0,
          leadsHasMore: false,
        };
      });
      return data;
    }

    // Soft poll / mutation refresh must not cancel an in-flight first page or
    // restart paging from offset 100 — that left Pipeline spinning forever
    // (especially with two users sharing D1).
    if (!replace && (loadInFlightRef.current || leadsBackfillingRef.current)) {
      const cached = boardRef.current;
      if (cached) return cached;
    }

    const gen = replace ? ++leadsGenRef.current : leadsGenRef.current;
    if (replace) {
      leadsBackfillingRef.current = false;
      loadInFlightRef.current = true;
    }

    const beginBackfill = (
      g: number,
      key: string | null,
      /** Biggest CRM stage count — sizes the first wave so most boards finish in one. */
      largestLane = 0,
    ) => {
      if (leadsBackfillingRef.current) return;
      leadsBackfillingRef.current = true;
      setLeadsBackfilling(true);
      const ctrl = new AbortController();
      const stale = () =>
        leadsGenRef.current !== g || filterBoardIdRef.current !== key;
      void (async () => {
        // Bigger pages, a few in flight at once (was 100/lane strictly serial).
        let offset = LEAD_PAGE_PER_LANE;
        try {
          while (true) {
            if (stale()) return;
            // Fire every page the largest lane still needs at once (capped),
            // instead of fixed serial waves.
            const wave = Math.max(
              1,
              Math.min(
                LEAD_BACKFILL_CONCURRENCY,
                Math.ceil((largestLane - offset) / LEAD_BACKFILL_PER_LANE),
              ),
            );
            const offsets = Array.from(
              { length: wave },
              (_, i) => offset + i * LEAD_BACKFILL_PER_LANE,
            );
            offset += wave * LEAD_BACKFILL_PER_LANE;
            const chunks = await Promise.all(
              offsets.map((laneOffset) =>
                api.boardLeadsChunk(key, {
                  perLane: LEAD_BACKFILL_PER_LANE,
                  laneOffset,
                  signal: ctrl.signal,
                }),
              ),
            );
            if (stale()) return;
            const last = chunks[chunks.length - 1];
            const done = chunks.some(
              (c) => !c.leadsHasMore || c.leads.length === 0,
            );
            setBoard((b) => {
              if (!b || stale()) return b;
              let leads = b.leads;
              for (const c of chunks) {
                leads = appendUnseenLeads(leads, c.leads, droppedLeadIdsRef.current);
              }
              return {
                ...b,
                leads,
                leadsTotal: last.leadsTotal,
                leadsHasMore: !done,
              };
            });
            if (done) break;
          }
        } catch (e) {
          if (!isAbortError(e) && !stale()) {
            toast(
              "err",
              "Some leads could not be loaded. Refresh to try again.",
              6000,
              "leads-backfill",
            );
          }
        } finally {
          ctrl.abort();
          if (leadsGenRef.current === g) {
            leadsBackfillingRef.current = false;
            setLeadsBackfilling(false);
          }
        }
      })();
    };

    const pageOpts = { perLane: LEAD_PAGE_PER_LANE, laneOffset: 0 };
    const fetchStartedAt = performance.now();
    try {
      const data = await api.board(boardKey, pageOpts);
      if (leadsGenRef.current !== gen) return data;

      boardLiteRef.current = false;
      setBoardLite(false);
      setBoards(data.boards ?? []);

      // Requested board gone (deleted) — drop sticky filter + hard-replace leads.
      // Don't treat "summaries omitted the id" as deleted when the GET still
      // resolved that board (shared board + someone else live).
      if (
        boardKey &&
        data.activeBoardId !== boardKey &&
        !(data.boards ?? []).some((b) => b.id === boardKey)
      ) {
        // Deleted by another user: say so (who + when) and let them go back,
        // instead of silently swapping in "all boards".
        const gone = findBoardDeletion(data.deletions, boardKey);
        if (gone) {
          setDeletedBoard(gone);
          setBoard((b) => ({
            ...data,
            boards: data.boards ?? b?.boards ?? [],
            leads: [],
            leadsTotal: 0,
            leadsHasMore: false,
          }));
          leadsBackfillingRef.current = false;
          setLeadsBackfilling(false);
          return data;
        }
        storeBoardFilter("");
        if (typeof window !== "undefined") {
          const next = `/app${queryForView(viewRef.current, null)}`;
          window.history.replaceState({}, "", next);
        }
        setBoard((b) => {
          const dropped = droppedLeadIdsRef.current;
          const incomingLeads = omitDroppedLeadIds(data.leads, dropped);
          const prevById = new Map((b?.leads ?? []).map((l) => [l.id, l]));
          return {
            ...data,
            leads: incomingLeads.map((l) => {
              const old = prevById.get(l.id);
              return old
                ? mergeSlimIntoCached(old, l, { fetchStartedAt })
                : l;
            }),
            leadsTotal: data.leadsTotal ?? incomingLeads.length,
            leadsHasMore: !!data.leadsHasMore,
          };
        });
        if (data.leadsHasMore) beginBackfill(gen, null, largestStage(data));
        else {
          leadsBackfillingRef.current = false;
          setLeadsBackfilling(false);
        }
        return data;
      }

      const pinned = activeRunIdRef.current;
      if (pinned && pinned !== data.run?.id) {
        try {
          const { run, leads } = await api.runWithLeads(pinned);
          if (leadsGenRef.current !== gen) return data;
          setBoard((b) => {
            const incoming = omitDroppedLeadIds(
              leads,
              droppedLeadIdsRef.current,
            );
            const prevById = new Map((b?.leads ?? []).map((l) => [l.id, l]));
            return {
              ...data,
              run,
              leads: incoming.map((l) => {
                const old = prevById.get(l.id);
                return old
                  ? mergeSlimIntoCached(old, l, { fetchStartedAt })
                  : l;
              }),
              leadsHasMore: false,
            };
          });
          leadsBackfillingRef.current = false;
          setLeadsBackfilling(false);
          return data;
        } catch {
          activeRunIdRef.current = null;
          setActiveRunId(null);
        }
      }

      const hadBoard = !!boardRef.current;
      const replaceList = replace || !hadBoard;

      setBoard((b) => {
        const dropped = droppedLeadIdsRef.current;
        const incomingLeads = omitDroppedLeadIds(data.leads, dropped);
        const sameBoard = (b?.activeBoardId ?? null) === (boardKey ?? null);
        const prevById =
          sameBoard && b
            ? new Map(b.leads.map((l) => [l.id, l]))
            : null;

        if (replaceList || !b || !sameBoard) {
          return {
            ...data,
            leads: incomingLeads.map((l) => {
              const old = prevById?.get(l.id);
              return old
                ? mergeSlimIntoCached(old, l, { fetchStartedAt })
                : l;
            }),
            leadsTotal: data.leadsTotal ?? incomingLeads.length,
            leadsHasMore: !!data.leadsHasMore,
            crmStageCounts: data.crmStageCounts ?? b?.crmStageCounts,
          };
        }

        // Soft merge: patch page 1 into the already-loaded list. Never shrink
        // to a single page (that emptied Pipeline Contacted) and never resurrect
        // ids dropped this session.
        const patch = new Map(incomingLeads.map((l) => [l.id, l]));
        const merged = omitDroppedLeadIds(b.leads, dropped).map((l) => {
          const incoming = patch.get(l.id);
          return incoming
            ? mergeSlimIntoCached(l, incoming, { fetchStartedAt })
            : l;
        });
        const seen = new Set(merged.map((l) => l.id));
        for (const l of incomingLeads) {
          if (!seen.has(l.id)) merged.push(l);
        }
        return {
          ...b,
          ...data,
          leads: merged,
          leadsTotal: data.leadsTotal ?? b.leadsTotal ?? merged.length,
          leadsHasMore:
            b.leadsHasMore === false ? false : !!data.leadsHasMore,
          crmStageCounts: data.crmStageCounts ?? b.crmStageCounts,
        };
      });

      if (replaceList && data.leadsHasMore) {
        beginBackfill(gen, boardKey, largestStage(data));
      } else if (replaceList) {
        leadsBackfillingRef.current = false;
        setLeadsBackfilling(false);
      }
      return data;
    } finally {
      if (replace && leadsGenRef.current === gen) {
        loadInFlightRef.current = false;
      }
    }
  }, [toast]);

  boardRef.current = board;

  useEffect(() => {
    const ctrl = new AbortController();
    const boardId = filterBoardId;
    setContactsReady(false);
    setContactsError(null);
    void api
      .listContacts(boardId, ctrl.signal)
      .then(({ contacts: rows }) => {
        if (ctrl.signal.aborted) return;
        setContacts(rows);
        setContactsReady(true);
      })
      .catch((e) => {
        if (ctrl.signal.aborted || isAbortError(e)) return;
        setContactsError((e as Error).message || "Could not load contacts.");
      });
    return () => ctrl.abort();
  }, [filterBoardId, contactsReloadKey]);

  /** Cancel the previous tasks fetch so board A's tasks never land on board B. */
  const tasksAbortRef = useRef<AbortController | null>(null);
  const tasksBoardRef = useRef<string | null | undefined>(undefined);
  const refreshTasks = useCallback(() => {
    const boardId = filterBoardId;
    tasksAbortRef.current?.abort();
    const ctrl = new AbortController();
    tasksAbortRef.current = ctrl;
    if (tasksBoardRef.current !== boardId) {
      // Different board: never flash the previous board's tasks.
      tasksBoardRef.current = boardId;
      setTasks([]);
      setTasksReady(false);
    }
    setTasksError(null);
    void api
      .listTasks(boardId, ctrl.signal)
      .then(({ tasks: rows }) => {
        if (ctrl.signal.aborted) return;
        setTasks(rows);
        setTasksReady(true);
      })
      .catch((e) => {
        if (ctrl.signal.aborted || isAbortError(e)) return;
        setTasksError((e as Error).message || "Could not load tasks.");
      });
  }, [filterBoardId]);

  useEffect(() => () => tasksAbortRef.current?.abort(), []);

  useEffect(() => {
    if (view !== "tasks" && view !== "calendar") return;
    refreshTasks();
  }, [view, refreshTasks]);

  useEffect(() => {
    if (view !== "tasks" && view !== "calendar") return;
    let cancelled = false;
    const bid = filterBoardId;
    if (!bid) {
      setBoardPeople([]);
      return;
    }
    void api
      .listBoardInvites(bid)
      .then(({ people }) => {
        if (!cancelled) setBoardPeople(people ?? []);
      })
      .catch(() => {
        if (!cancelled) setBoardPeople([]);
      });
    return () => {
      cancelled = true;
    };
  }, [filterBoardId, view]);

  // Hydrate drafting profiles from the workspace (localStorage write-through).
  useEffect(() => {
    void hydrateOutreachProfilesFromServer();
  }, []);

  // Restore filters / layout from this browser tab (no DB).
  useEffect(() => {
    const prefs = loadStudioUiPrefs();
    setPipelineFilter(prefs.pipelineFilter);
    setOutreachTypeFilter(prefs.outreachTypeFilter);
    setLayout(prefs.layout);
    setLayoutTab(prefs.layout);
    setVisitedLayouts((prev) => {
      if (prev.has(prefs.layout)) return prev;
      const next = new Set(prev);
      next.add(prefs.layout);
      return next;
    });
  }, []);

  // Persist chrome prefs (survives Settings → back within the same tab).
  useEffect(() => {
    if (skipUiPrefsPersistRef.current) {
      skipUiPrefsPersistRef.current = false;
      return;
    }
    saveStudioUiPrefs({
      pipelineFilter,
      outreachTypeFilter,
      layout,
    });
  }, [pipelineFilter, outreachTypeFilter, layout]);

  // Initial load + re-fetch when sidebar board filter changes (single effect).
  // Soft-refresh after first paint so adding `?board=` mid-tour doesn't flash
  // the full-page spinner (that looked like a double render).
  // Board switch (not first mount): drop sticky filters so Outreach doesn’t look empty.
  const prevFilterBoardRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (prevFilterBoardRef.current === undefined) {
      prevFilterBoardRef.current = filterBoardId;
      return;
    }
    if (prevFilterBoardRef.current === filterBoardId) return;
    prevFilterBoardRef.current = filterBoardId;
    setOutreachTypeFilter("all");
    setLeadSearch("");
    setPipelineFilter("all");
  }, [filterBoardId]);

  useEffect(() => {
    if (boardParam) storeBoardFilter(boardParam);
    const first = !hasLoadedRef.current;
    if (first) setLoading(true);
    else setLeadsHydrating(true);
    setBoardError(null);
    const token = ++loadTokenRef.current;
    void refresh({ replace: true })
      .then(() => {
        hasLoadedRef.current = true;
      })
      .catch((e) => {
        if (loadTokenRef.current !== token) return;
        setBoardError((e as Error).message || "Could not load this board.");
      })
      .finally(() => {
        // A newer load owns the flags; clearing them here showed "No leads"
        // while the winning request was still in flight (H2).
        if (loadTokenRef.current !== token) return;
        setLoading(false);
        setLeadsHydrating(false);
      });
  }, [filterBoardId, boardParam, refresh, boardReloadKey]);

  // Import/search board picker must see boards created on the Boards page.
  useEffect(() => {
    if (!assignOpen) return;
    void api
      .listBoards()
      .then(({ boards: list }) => setBoards(list))
      .catch(() => undefined);
  }, [assignOpen]);

  // Leaving dashboard/boards/admin → reload full lead payload for pipeline/etc.
  useEffect(() => {
    const needsLeads =
      view === "pipeline" ||
      view === "leads" ||
      view === "outreach" ||
      view === "conversations" ||
      view === "calendar" ||
      view === "board" ||
      view === "runs";
    // `boardLite` is state (not just the ref) so this re-runs when a lite
    // response lands after the user already navigated here (H1 race).
    if (!needsLeads || !boardLite || !boardLiteRef.current) return;
    if (loadInFlightRef.current) return;
    setLeadsHydrating(true);
    setBoardError(null);
    const token = ++loadTokenRef.current;
    void refresh({ forceFull: true })
      .catch((e) => {
        if (loadTokenRef.current !== token) return;
        setBoardError((e as Error).message || "Could not load leads.");
      })
      .finally(() => {
        if (loadTokenRef.current !== token) return;
        setLoading(false);
        setLeadsHydrating(false);
      });
  }, [view, refresh, boardLite]);

  // Keep Pipeline / Outreach / Leads mounted after first visit (instant re-entry).
  useEffect(() => {
    if (view !== "pipeline" && view !== "outreach" && view !== "leads") return;
    setVisitedSticky((prev) => {
      if (prev.has(view)) return prev;
      const next = new Set(prev);
      next.add(view);
      return next;
    });
  }, [view]);

  // Pipeline: pick up webhook reply → In Conversation without a manual refresh.
  useEffect(() => {
    // Also Leads/Outreach, so a lead the other user adds shows up within ~10s.
    if (view !== "pipeline" && view !== "leads" && view !== "outreach") return;
    const id = window.setInterval(() => {
      // Don't burn Worker/D1 requests for a background tab.
      if (document.visibilityState === "hidden") return;
      if (loadInFlightRef.current || leadsBackfillingRef.current) return;
      void refresh().catch(() => {});
    }, 10_000);
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (loadInFlightRef.current || leadsBackfillingRef.current) return;
      void refresh().catch(() => {});
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [view, refresh]);

  // Short bulk lock: the board GET reports it only while ANOTHER user is
  // running an import / Find leads / bulk delete. Normal edits never lock.
  const otherBulkLock = filterBoardId ? board?.boardLock ?? null : null;
  const editLocked = Boolean(otherBulkLock);
  const lockHolder = otherBulkLock?.userName ?? (otherBulkLock ? "Someone else" : null);
  const lockKind = (otherBulkLock?.kind ?? null) as BulkLockKind | null;
  const editLockedRef = useRef(false);
  editLockedRef.current = editLocked;

  // Daily verify cap hit → warn once until usage resets.
  useEffect(() => {
    const ws = board?.workspace;
    if (!ws || !board?.capabilities.emailVerify || ws.emailVerifyEnabled === false) {
      return;
    }
    if (ws.verifiesLimit > 0 && ws.verifiesUsed >= ws.verifiesLimit) {
      if (!verifyLimitShownRef.current) {
        verifyLimitShownRef.current = true;
        setVerifyLimitPlan(ws.planId);
      }
    } else {
      verifyLimitShownRef.current = false;
    }
  }, [
    board?.capabilities.emailVerify,
    board?.workspace,
  ]);

  // Approaching quota (metered only) — toast once per session + Settings badge.
  useEffect(() => {
    const ws = board?.workspace;
    const pressure = quotaPressure(ws);
    setQuotaWarn(pressure.any);
    if (!ws?.metered || !pressure.any) return;
    if (pressure.leads) {
      try {
        if (!sessionStorage.getItem("hermes_quota_toast_leads")) {
          sessionStorage.setItem("hermes_quota_toast_leads", "1");
          toast(
            "ok",
            "Lead credits are at 80% or more. Usage is in Settings.",
            8000,
            "quota-warn-leads",
            {
              label: "Settings",
              onClick: () => router.push("/app/settings"),
            },
          );
        }
      } catch {
        /* private mode */
      }
    }
    if (
      pressure.verifies &&
      ws.verifiesUsed < ws.verifiesLimit
    ) {
      try {
        if (!sessionStorage.getItem("hermes_quota_toast_verifies")) {
          sessionStorage.setItem("hermes_quota_toast_verifies", "1");
          toast(
            "ok",
            "Daily email verifies are at 80% or more. Usage is in Settings.",
            8000,
            "quota-warn-verifies",
            {
              label: "Settings",
              onClick: () => router.push("/app/settings"),
            },
          );
        }
      } catch {
        /* private mode */
      }
    }
  }, [board?.workspace, toast, router, setQuotaWarn]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("upgraded") === "1") {
      toast("ok", "Upgrade complete — your new plan is active.");
      params.delete("upgraded");
      const q = params.toString();
      window.history.replaceState({}, "", q ? `/app?${q}` : "/app");
    }
  }, [toast]);

  const executeSearch = async (v: SearchValues, boardId: string) => {
    setRunning(true);
    // Heartbeat + release-on-tab-close for the short Find leads lock.
    const stopLock = boardId ? startBulkLockKeepalive(boardId) : null;
    try {
      activeRunIdRef.current = null;
      setActiveRunId(null);
      await api.createRun({
        niche: v.niche,
        location: v.location,
        senderName: v.senderName,
        offerNotes: v.offerNotes.trim() || undefined,
        subjectTemplate: v.subjectTemplate.trim() || undefined,
        autoDraft: v.autoDraft,
        staticBody: v.staticBody,
        aiPersonalize: v.aiPersonalize,
        searchStrategy: v.searchStrategy,
        maxLeads: v.maxLeads,
        boardId,
      });
      storeBoardFilter(boardId);
      const data = await refresh({ replace: true });
      const n = data.leadsTotal ?? data.run?.leadCount ?? data.leads.length;
      toast(
        "ok",
        `${data.run?.mode === "live" ? "Live search" : "Search"} complete — ${n} lead${n === 1 ? "" : "s"} charted.`,
      );
      setView("pipeline");
    } catch (e) {
      handleError(e);
    } finally {
      stopLock?.();
      setRunning(false);
    }
  };

  const requestSearch = (v: SearchValues) => {
    if (editLockedRef.current) return;
    const list = boards.length ? boards : board?.boards ?? [];
    const preferred =
      (filterBoardId && list.some((b) => b.id === filterBoardId)
        ? filterBoardId
        : null) ?? list[0]?.id ?? null;
    // Sidebar already names the board — skip the extra picker click.
    if (preferred) {
      void executeSearch(v, preferred);
      return;
    }
    setPendingSearch(v);
    setPendingImport(null);
    setAssignMode("search");
    setAssignOpen(true);
  };

  // Tour (and other chrome) can seed/refresh the board without a full remount.
  useEffect(() => {
    const onRefresh = () => {
      void refresh().catch(() => undefined);
    };
    window.addEventListener(BOARD_REFRESH_EVENT, onRefresh);
    return () => window.removeEventListener(BOARD_REFRESH_EVENT, onRefresh);
  }, [refresh]);

  const cancelImport = () => {
    const runId = importRunIdRef.current;
    importAbortRef.current?.abort();
    if (runId) {
      void fetch("/api/leads/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ leads: [], runId, cancel: true }),
      }).catch(() => undefined);
    }
  };

  const executeImport = async (leads: ImportLeadRow[], dest: BoardDestination) => {
    if (editLockedRef.current) return;
    // Larger chunks are fine now that import is spreadsheet-only (no HTTP enrich).
    const CHUNK = 250;
    const total = leads.length;
    let runId: string | undefined;
    let boardIdOut: string | undefined;
    let imported = 0;
    let merged = 0;
    let skipped = 0;

    importAbortRef.current?.abort();
    const ac = new AbortController();
    importAbortRef.current = ac;
    importRunIdRef.current = null;
    importConfirmedRef.current = 0;

    setImportProgress({ done: 0, total });

    // Short import lock: renewed every ~20s while chunks run; on tab close we
    // finalize the run (rows already imported stay saved) and release it.
    let stopLock: (() => void) | null = null;
    const startLock = (bid: string) => {
      if (stopLock) return;
      stopLock = startBulkLockKeepalive(bid, {
        onPageHide: () => {
          const rid = importRunIdRef.current;
          if (!rid) return;
          void fetch("/api/leads/import", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ leads: [], runId: rid, finalize: true }),
            keepalive: true,
          }).catch(() => undefined);
        },
      });
    };
    if (dest.boardId) startLock(dest.boardId);

    // Soft progress: ease toward the next chunk ceiling while a request is in flight.
    const softTimer = window.setInterval(() => {
      if (ac.signal.aborted) return;
      setImportProgress((p) => {
        if (!p || p.total <= 0) return p;
        const confirmed = importConfirmedRef.current;
        const softCap = Math.min(
          p.total - (confirmed >= p.total ? 0 : 1),
          confirmed + CHUNK * 0.9,
        );
        if (p.done >= softCap) return p;
        const step = Math.max(0.4, (softCap - p.done) * 0.12);
        return { ...p, done: Math.min(softCap, p.done + step) };
      });
    }, 80);

    try {
      for (let i = 0; i < leads.length; i += CHUNK) {
        if (ac.signal.aborted) throw new Error("Import cancelled");
        const chunk = leads.slice(i, i + CHUNK);
        const isLast = i + CHUNK >= leads.length;
        const profile = loadSenderProfile();
        const pitch = pitchForLang(
          profile,
          resolveDraftLang(profile, null),
        ).trim();
        const res = await fetch("/api/leads/import", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            leads: chunk,
            boardId: dest.boardId,
            newBoardName: dest.newBoardName,
            runId: runId ?? null,
            finalize: isLast,
            offerNotes: pitch || null,
          }),
          signal: ac.signal,
        });
        const data = (await res.json()) as {
          error?: string;
          imported?: number;
          merged?: number;
          skipped?: number;
          run?: { id: string };
          boardId?: string;
        };
        if (!res.ok) throw new Error(data.error ?? "Import failed");
        runId = data.run?.id ?? runId;
        importRunIdRef.current = runId ?? null;
        boardIdOut = data.boardId ?? boardIdOut;
        if (boardIdOut) startLock(boardIdOut);
        imported += data.imported ?? 0;
        merged += data.merged ?? 0;
        skipped += data.skipped ?? 0;
        const confirmed = Math.min(i + chunk.length, total);
        importConfirmedRef.current = confirmed;
        setImportProgress({ done: confirmed, total });
      }
      // Safety finalize if the last data chunk didn't flip status (network blip).
      if (runId && !ac.signal.aborted) {
        try {
          await fetch("/api/leads/import", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ leads: [], runId, finalize: true }),
            signal: ac.signal,
          });
        } catch {
          /* best-effort */
        }
      }
      if (boardIdOut) storeBoardFilter(boardIdOut);
      const parts = [
        imported ? `Added ${imported} new` : null,
        merged
          ? `updated ${merged} already in workspace (same company name)`
          : null,
        skipped
          ? `${skipped} already in workspace — no new fields`
          : null,
      ].filter(Boolean);
      toast(
        "ok",
        parts.length
          ? `${parts.join(" · ")}.`
          : "Import finished — no changes.",
      );
      activeRunIdRef.current = runId ?? null;
      setActiveRunId(runId ?? null);
      await refresh({ replace: true });
      setView("leads");
    } catch (e) {
      if (ac.signal.aborted || (e as Error).name === "AbortError") {
        toast("ok", "Import cancelled.");
        await refresh({ replace: true });
        return;
      }
      throw e;
    } finally {
      (stopLock as (() => void) | null)?.();
      window.clearInterval(softTimer);
      if (importAbortRef.current === ac) importAbortRef.current = null;
      importRunIdRef.current = null;
      importConfirmedRef.current = 0;
      setImportProgress(null);
    }
  };

  const onAssignConfirm = async (dest: BoardDestination) => {
    setAssignOpen(false);
    if (assignMode === "search" && pendingSearch) {
      const v = pendingSearch;
      setPendingSearch(null);
      await executeSearch(v, dest.boardId);
    } else if (assignMode === "import" && pendingImport) {
      const rows = pendingImport;
      setPendingImport(null);
      try {
        await executeImport(rows, dest);
      } catch (e) {
        handleError(e);
      }
    }
  };

  /**
   * Lead-level edit gate. Single-lead edits are never lock-bound (both users
   * work at once; the server merges or reports conflicts). Only a lead removed
   * this session is refused.
   */
  const canEditLeadNow = (leadId: string): boolean =>
    !droppedLeadIdsRef.current.has(leadId);

  const enqueueLeadWrite = (leadId: string, fn: () => Promise<void>) => {
    const tail = leadWriteTailRef.current;
    const prev = tail.get(leadId) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    tail.set(
      leadId,
      next.then(
        () => undefined,
        () => undefined,
      ),
    );
    return next;
  };

  const patchLeadLocal = (
    leadId: string,
    next: Partial<LeadWithOutreach>,
    opts?: { pending?: boolean },
  ) => {
    const lastWriteAt = performance.now();
    setBoard((b) =>
      b
        ? {
            ...b,
            leads: b.leads.map((l) =>
              l.id === leadId
                ? {
                    ...l,
                    ...next,
                    lastWriteAt,
                    writePending: opts?.pending ? true : l.writePending,
                  }
                : l,
            ),
          }
        : b,
    );
    return lastWriteAt;
  };

  /** Apply a PATCH lead without dropping optimistic journal / chip rows. */
  const applyServerLead = (
    leadId: string,
    lead: Lead,
    patch: Record<string, unknown>,
    writeAt?: number,
  ) => {
    setBoard((b) => {
      if (!b) return b;
      return {
        ...b,
        leads: b.leads.map((l) =>
          l.id === leadId
            ? mergeMutationIntoCached(l, lead, patch, writeAt)
            : l,
        ),
      };
    });
  };

  const onDraft = async (
    leadId: string,
    opts?: { silent?: boolean },
  ): Promise<string | null> => {
    try {
      const lead = board?.leads.find((l) => l.id === leadId);
      const profile = profileForBoardId(
        lead?.boardId ?? board?.activeBoardId,
        board?.boards ?? [],
      );
      const lang = resolveDraftLang(profile, lead ?? null);
      const flags = draftFlagsFromProfile(profile);
      const pitch = pitchForLang(profile, lang).trim();
      const { outreach } = await api.draft(leadId, {
        signOff: resolveSignature(profile),
        // Empty pitch → empty body (no stock opener / default pitch).
        // Always pass offerNotes so we never fall back to stale run.offerNotes.
        offerNotes: pitch || "",
        subjectTemplate: subjectForLang(profile, lang) || undefined,
        staticBody: true,
        aiPersonalize: flags.aiPersonalize,
        forceLang: lang,
      });
      patchLeadLocal(leadId, {
        outreach,
        status: "queued",
        detailLoaded: true,
      });
      if (!opts?.silent) {
        toast(
          "ok",
          pitch
            ? "Draft written — waiting for approval."
            : "Empty draft created — add your template in Settings, or edit the body.",
        );
      }
      return outreach.id;
    } catch (e) {
      if (!opts?.silent) toast("err", (e as Error).message);
      return null;
    }
  };

  const findLeadByOutreach = (outreachId: string) =>
    boardRef.current?.leads.find((l) => l.outreach?.id === outreachId);

  const onSaveDraft = async (
    outreachId: string,
    patch: { subject: string; body: string; toEmail: string | null },
    opts?: { silent?: boolean },
  ) => {
    try {
      const { outreach } = await api.updateOutreach(outreachId, patch);
      const lead = findLeadByOutreach(outreachId);
      if (lead) patchLeadLocal(lead.id, { outreach, detailLoaded: true });
      if (!opts?.silent) toast("ok", "Edits saved.");
    } catch (e) {
      toast("err", (e as Error).message);
      throw e;
    }
  };

  const onDecide = async (
    outreachId: string,
    decision: "approved" | "rejected",
    opts?: { silent?: boolean; leadId?: string },
  ) => {
    try {
      const { outreach } = await api.updateOutreach(outreachId, { decision });
      const leadId =
        opts?.leadId ?? findLeadByOutreach(outreachId)?.id ?? null;
      if (leadId) {
        const leadStatus =
          outreach.status === "approved"
            ? "approved"
            : outreach.status === "rejected"
              ? "rejected"
              : outreach.status === "sent"
                ? "sent"
                : outreach.status === "failed" || outreach.status === "uncertain"
                  ? "failed"
                  : "queued";
        patchLeadLocal(leadId, {
          outreach,
          status: leadStatus,
          detailLoaded: true,
        });
      }
      if (!opts?.silent) {
        toast("ok", decision === "approved" ? "Approved — ready to send." : "Rejected.");
      }
    } catch (e) {
      toast("err", (e as Error).message);
      if (opts?.silent) throw e;
    }
  };

  const backToAllBoards = useCallback(() => {
    setDeletedBoard(null);
    storeBoardFilter("");
    router.replace(`/app${queryForView(viewRef.current, "all")}`, { scroll: false });
  }, [router]);

  // Notice belongs to the deleted board only.
  useEffect(() => {
    setDeletedBoard((d) => (d && d.entityId !== filterBoardId ? null : d));
  }, [filterBoardId]);

  const closeLeadDrawer = useCallback(() => {
    setDrawerPromptNote(false);
    setSelectedId(null);
  }, []);

  const onSend = async (
    outreachId: string,
    opts?: { skipVerify?: boolean },
  ): Promise<boolean> => {
    try {
      const result = await api.send(outreachId, opts);
      const cur = boardRef.current;
      const warmupScope =
        cur?.boards.find((b) => b.id === cur.activeBoardId)?.outreachProfileId ??
        cur?.activeBoardId ??
        null;
      recordWarmupSend(warmupScope);
      // Patch in place — a full refresh on a large board reloads page 1 only
      // and can hide the just-sent lead from Outreach → Contacted.
      if (result.outreach) {
        const sent = result.outreach;
        const followUps = result.followUps;
        const lastWriteAt = performance.now();
        setBoard((b) => {
          if (!b) return b;
          const prevToday = b.workspace.sendsToday ?? 0;
          const target = b.leads.find(
            (l) => l.outreach?.id === outreachId || l.id === sent.leadId,
          );
          const movedToContacted = target?.crmStage === "new";
          const counts = b.crmStageCounts
            ? { ...b.crmStageCounts }
            : undefined;
          if (counts && movedToContacted) {
            counts.new = Math.max(0, (counts.new ?? 0) - 1);
            counts.contacted = (counts.contacted ?? 0) + 1;
          }
          return {
            ...b,
            workspace: {
              ...b.workspace,
              sendsToday: prevToday + 1,
            },
            ...(counts ? { crmStageCounts: counts } : {}),
            leads: b.leads.map((l) => {
              if (l.outreach?.id !== outreachId && l.id !== sent.leadId) {
                return l;
              }
              const methods = l.contactMethods.includes("email")
                ? l.contactMethods
                : ([...l.contactMethods, "email"] as ContactMethod[]);
              return {
                ...l,
                status: "sent" as const,
                crmStage: l.crmStage === "new" ? "contacted" : l.crmStage,
                contactMethods: methods,
                outreach: sent,
                lastWriteAt,
                writePending: undefined,
                ...(followUps
                  ? {
                      followUps: mergeFollowUpLists(
                        l.followUps ?? [],
                        followUps,
                        droppedFollowUpIdSet(l),
                      ),
                    }
                  : {}),
              };
            }),
          };
        });
      } else {
        await refresh();
      }
      {
        const lead = findLeadByOutreach(outreachId);
        const to =
          result.outreach?.toEmail ??
          lead?.outreach?.toEmail ??
          lead?.emails?.[0] ??
          null;
        dismissToast(`send-${outreachId}`);
        toast(
          "ok",
          result.provider === "demo"
            ? to
              ? `Sent to ${to} (simulated — not delivered).`
              : "Sent (simulated — not delivered)."
            : to
              ? `Sent to ${to}.`
              : "Email sent.",
          4200,
          `send-${outreachId}`,
        );
      }
      return true;
    } catch (e) {
      dismissToast(`send-${outreachId}`);
      await refresh();
      if (e instanceof QuotaExceededError && e.kind === "verifies") {
        setVerifyLimitPlan(e.planId);
        return false;
      }
      if (e instanceof QuotaExceededError && e.kind === "sends") {
        setUpgrade({ kind: "sends", planId: e.planId });
        return false;
      }
      const err = e as Error & {
        undeliverableRemoved?: boolean;
        verifyBlocked?: boolean;
        canForce?: boolean;
        verifyReason?: string | null;
      };
      const msg = err.message;
      if (err.verifyBlocked && err.canForce && !opts?.skipVerify) {
        const lead = findLeadByOutreach(outreachId);
        const email =
          lead?.outreach?.toEmail ?? lead?.emails?.[0] ?? null;
        setVerifyWarn({
          outreachId,
          email,
          message: msg,
          reason: err.verifyReason ?? null,
        });
        return false;
      }
      if (err.undeliverableRemoved || /isn.?t real|can.?t receive mail|undeliverable/i.test(msg)) {
        toast("err", msg);
      } else if (/not ready to send/i.test(msg)) {
        toast("err", "Draft this lead first, then send.");
      } else if (/domain|verified|from/i.test(msg)) {
        toast(
          "err",
          `${msg} — In Settings → Sending: set From email on the domain verified with the provider you selected (Resend or Maileroo), then retry.`,
        );
      } else {
        handleError(e);
      }
      return false;
    }
  };

  const runSend = async (
    outreachId: string,
    opts?: { skipVerify?: boolean },
  ): Promise<boolean> => {
    const lead = findLeadByOutreach(outreachId);
    const to =
      lead?.outreach?.toEmail ?? lead?.emails?.[0] ?? null;
    const busyKeys = [outreachId, ...(lead ? [lead.id] : [])];
    markOutreachBusy(...busyKeys);
    const verifyOn =
      !!boardRef.current?.capabilities.emailVerify &&
      boardRef.current?.workspace.emailVerifyEnabled !== false &&
      !opts?.skipVerify;
    const toastKey = `send-${outreachId}`;
    let phaseTimer: number | undefined;
    if (verifyOn && to) {
      // MEV can take up to ~25s — phase toast, then Sent… replaces the same key.
      toast("ok", `Verifying ${to}…`, 28000, toastKey);
      phaseTimer = window.setTimeout(() => {
        toast("ok", `Sending to ${to}…`, 28000, toastKey);
      }, 1600);
    } else if (to) {
      toast("ok", `Sending to ${to}…`, 28000, toastKey);
    }
    try {
      return await onSend(outreachId, opts);
    } finally {
      if (phaseTimer) window.clearTimeout(phaseTimer);
      clearOutreachBusy(...busyKeys);
    }
  };

  /** Real delivery needs a provider; otherwise confirm simulate-or-settings. */
  const requestSend = async (outreachId: string): Promise<boolean> => {
    // Per-lead Send click is the human gate (ADR 0029).
    const lead = findLeadByOutreach(outreachId);
    const st = lead?.outreach?.status;
    if (st === "sending") {
      // Fresh claim: don't start a second POST. Stale sending is reclaimable
      // server-side after 2 minutes — unless the provider already marked it sent
      // without Hermes recording sentAt (retry would risk a duplicate).
      if (isAmbiguousProviderSent(lead?.outreach)) {
        toast("err", AMBIGUOUS_SEND_ERROR);
        return false;
      }
      if (!isStaleSending(lead?.outreach)) {
        toast("err", "This email is already sending. Wait a moment and try again if it does not finish.");
        return false;
      }
    }
    if (st === "rejected") {
      await onDecide(outreachId, "approved", { silent: true });
    }
    if (!board?.capabilities.canSendEmail) {
      setPendingSendId(outreachId);
      return false;
    }
    const ws = board.workspace;
    if (
      !ws.unlimitedSends &&
      ws.sendsLimit > 0 &&
      ws.sendsUsed >= ws.sendsLimit
    ) {
      setUpgrade({ kind: "sends", planId: ws.planId });
      return false;
    }
    // Soft daily warmup recommend is non-blocking (Outreach Contacted column
    // hint only) — never interrupt Send with a modal.
    return runSend(outreachId);
  };

  const confirmSimulateSend = async () => {
    const id = pendingSendId;
    setPendingSendId(null);
    if (!id) return;
    const ok = await runSend(id);
    if (ok) closeLeadDrawer();
  };

  const confirmVerifyForceSend = async () => {
    const id = verifyWarn?.outreachId;
    setVerifyWarn(null);
    if (!id) return;
    const ok = await runSend(id, { skipVerify: true });
    if (ok) closeLeadDrawer();
  };

  const onSetDelivery = async (
    outreachId: string,
    deliveryStatus: "unknown" | "sent" | "bounced" | "replied",
  ) => {
    try {
      const { outreach } = await api.updateOutreach(outreachId, { deliveryStatus });
      await refresh();
      const lead = findLeadByOutreach(outreachId);
      if (lead) patchLeadLocal(lead.id, { outreach });
      toast(
        "ok",
        deliveryStatus === "replied"
          ? "Marked replied — moved to In Conversation."
          : "Delivery status updated.",
      );
    } catch (e) {
      toast("err", (e as Error).message);
    }
  };

  const onMoveStage = async (
    leadId: string,
    stage: CrmStage,
    contactMethods?: ContactMethod[] | null,
  ) => {
    if (!canEditLeadNow(leadId)) return;
    const patch: {
      crmStage: CrmStage;
      contactMethods?: ContactMethod[];
    } = {
      crmStage: stage,
    };
    if (contactMethods !== undefined) {
      patch.contactMethods = contactMethods ?? [];
    }
    // Moving back to New clears contact methods so cards don’t keep Contacted chrome.
    if (stage === "new" && contactMethods === undefined) {
      patch.contactMethods = [];
    }
    // Optimistic update first for instant feel.
    const droppedContactMethods = rememberDroppedContactMethods(
      boardRef.current?.leads.find((l) => l.id === leadId),
      patch.contactMethods,
    );
    const writeAt = patchLeadLocal(
      leadId,
      {
        ...patch,
        ...(droppedContactMethods ? { droppedContactMethods } : {}),
      },
      { pending: true },
    );
    try {
      await enqueueLeadWrite(leadId, async () => {
        const latest = boardRef.current?.leads.find((l) => l.id === leadId);
        const body = latest
          ? {
              crmStage: latest.crmStage,
              ...(patch.contactMethods !== undefined
                ? { contactMethods: latest.contactMethods }
                : {}),
            }
          : patch;
        const { lead } = await api.updateLead(leadId, body);
        applyServerLead(leadId, lead, body, writeAt);
      });
    } catch (e) {
      // Revert on failure by refreshing.
      await refresh();
      toast("err", (e as Error).message);
    }
  };

  const onSetConversationStep = async (
    leadId: string,
    step: ConversationStep,
  ) => {
    if (!canEditLeadNow(leadId)) return;
    const conversationStepAt = todayIsoDate();
    const writeAt = patchLeadLocal(
      leadId,
      {
        crmStage: "in_conversation",
        conversationStep: step,
        conversationStepAt,
      },
      { pending: true },
    );
    try {
      await enqueueLeadWrite(leadId, async () => {
        const { lead } = await api.updateLead(leadId, {
          crmStage: "in_conversation",
          conversationStep: step,
          conversationStepAt,
        });
        applyServerLead(
          leadId,
          lead,
          { crmStage: "in_conversation", conversationStep: step, conversationStepAt },
          writeAt,
        );
      });
    } catch (e) {
      await refresh();
      toast("err", (e as Error).message);
    }
  };

  const onMarkContacted = async (
    leadId: string,
    method: ContactMethod,
    opts?: { promptNote?: boolean; missed?: boolean },
  ) => {
    if (!canEditLeadNow(leadId)) return;
    markOutreachBusy(leadId);
    try {
      const existing =
        boardRef.current?.leads.find((l) => l.id === leadId)?.contactMethods ??
        [];
      const methods = existing.includes(method)
        ? existing
        : [...existing, method];
      await onMoveStage(leadId, "contacted", methods);
      toast(
        "ok",
        method === "phone"
          ? opts?.missed
            ? "Logged as missed call — moved to Contacted."
            : "Logged as called — moved to Contacted."
          : `Logged ${contactMethodLabel(method)} — moved to Contacted.`,
      );
      if (opts?.promptNote) {
        setDrawerPromptNote(opts.missed ? "missed" : "call");
        setDrawerMode("info");
        setSelectedId(leadId);
        void ensureLeadDetail(leadId);
      }
    } finally {
      clearOutreachBusy(leadId);
    }
  };

  const onLogCall = (leadId: string) => {
    setDrawerPromptNote("call");
    setDrawerMode("info");
    setSelectedId(leadId);
    void ensureLeadDetail(leadId);
  };

  const onUndoMarkContacted = async (leadId: string) => {
    await onMoveStage(leadId, "new", []);
    setDrawerPromptNote(false);
    toast("ok", "Cancelled — lead moved back to New.");
  };

  const onUpdateLeadCrm = async (
    leadId: string,
    patch: Parameters<typeof api.updateLead>[1],
  ) => {
    if (!canEditLeadNow(leadId)) return;
    const prior = boardRef.current?.leads.find((l) => l.id === leadId);
    // Simultaneous editing: send what this field looked like before the edit
    // so the server can merge around teammates' changes (lead-merge.ts).
    const base: Record<string, unknown> | undefined = prior
      ? Object.fromEntries(
          Object.keys(patch).map((k) => [
            k,
            (prior as unknown as Record<string, unknown>)[k] ?? null,
          ]),
        )
      : undefined;
    const droppedFollowUpIds = rememberDroppedFollowUps(
      prior,
      patch.followUps,
    );
    const droppedContactMethods = rememberDroppedContactMethods(
      prior,
      patch.contactMethods,
    );
    const writeAt = patchLeadLocal(
      leadId,
      {
        ...(patch as Partial<LeadWithOutreach>),
        ...(droppedFollowUpIds ? { droppedFollowUpIds } : {}),
        ...(droppedContactMethods ? { droppedContactMethods } : {}),
      },
      { pending: true },
    );
    try {
      await enqueueLeadWrite(leadId, async () => {
        const latest = boardRef.current?.leads.find((l) => l.id === leadId);
        const body: typeof patch = { ...patch };
        if (latest) {
          for (const key of Object.keys(patch) as (keyof typeof patch)[]) {
            if (key === "followUps") body.followUps = latest.followUps;
            else if (key === "contactMethods") {
              body.contactMethods = latest.contactMethods;
            } else if (key === "crmStage") body.crmStage = latest.crmStage;
            else if (key === "emails") body.emails = latest.emails;
            else if (key === "phones") body.phones = latest.phones;
            else if (key === "company") body.company = latest.company;
            else if (key === "website") body.website = latest.website;
            else if (key === "location") body.location = latest.location;
            else if (key === "aboutBlurb") body.aboutBlurb = latest.aboutBlurb;
            else if (key === "notes") body.notes = latest.notes;
            else if (key === "companyType") {
              body.companyType = latest.companyType;
            }             else if (key === "customFields") {
              body.customFields = latest.customFields;
            } else if (key === "waitingOnUs") {
              body.waitingOnUs = latest.waitingOnUs;
            } else if (key === "demoDone") {
              body.demoDone = latest.demoDone;
            } else if (key === "conversationStep") {
              body.conversationStep = latest.conversationStep;
            } else if (key === "conversationStepAt") {
              body.conversationStepAt = latest.conversationStepAt;
            } else if (key === "leadTree") {
              body.leadTree = latest.leadTree;
            }
          }
        }
        const { lead } = await api.updateLead(leadId, body, { base });
        applyServerLead(leadId, lead, body, writeAt);
        // Activation date → server upserts the follow-up tasks.
        if (body.followUps || body.customFields) refreshTasks();
      });
    } catch (e) {
      const conflict = (e as { conflict?: { changedBy: string | null; fields: string[] } })
        .conflict;
      await refresh();
      if (conflict) {
        // Theirs is on screen now (refresh); "Keep yours" re-applies this edit.
        const who = conflict.changedBy || "a teammate";
        toast(
          "err",
          `Changed by ${who} — showing theirs. Keep yours instead?`,
          12000,
          `conflict-${leadId}`,
          {
            label: "Keep yours",
            onClick: () => {
              void (async () => {
                try {
                  const { lead } = await api.updateLead(leadId, patch, { force: true });
                  applyServerLead(leadId, lead, patch, patchLeadLocal(leadId, {}));
                  toast("ok", "Kept your version.");
                } catch (err) {
                  toast("err", (err as Error).message);
                }
              })();
            },
          },
        );
        return;
      }
      toast("err", (e as Error).message);
    }
  };

  const onCompletePendingTask = (leadId: string) => {
    if (!canEditLeadNow(leadId)) return;
    const lead = boardRef.current?.leads.find((l) => l.id === leadId);
    if (!lead) return;
    const updated = markNewestPendingTaskDone(lead.followUps ?? []);
    if (!updated) return;
    void onUpdateLeadCrm(leadId, { followUps: updated });
  };

  const onCompletePendingFollowUp = (leadId: string) => {
    if (!canEditLeadNow(leadId)) return;
    const lead = boardRef.current?.leads.find((l) => l.id === leadId);
    if (!lead) return;
    const updated = markNewestPendingFollowUpDone(lead.followUps ?? []);
    if (!updated) return;
    void onUpdateLeadCrm(leadId, { followUps: updated });
  };

  const clearNoteUndoTimer = () => {
    if (noteUndoTimerRef.current != null) {
      window.clearTimeout(noteUndoTimerRef.current);
      noteUndoTimerRef.current = null;
    }
  };

  const restoreDeletedNote = async (leadId: string, note: FollowUp) => {
    clearNoteUndoTimer();
    setNoteUndo(null);
    dismissToast(`undo-note-${note.id}`);
    const current =
      boardRef.current?.leads.find((l) => l.id === leadId)?.followUps ?? [];
    const updated = current.some((f) => f.id === note.id)
      ? current
      : [...current, note];
    await onUpdateLeadCrm(leadId, { followUps: updated });
  };

  const offerNoteUndo = (leadId: string, note: FollowUp) => {
    clearNoteUndoTimer();
    setNoteUndo({ leadId, note });
    toast("ok", "Note deleted.", 8000, `undo-note-${note.id}`, {
      label: "Undo",
      onClick: () => void restoreDeletedNote(leadId, note),
    });
    noteUndoTimerRef.current = window.setTimeout(() => {
      setNoteUndo(null);
      noteUndoTimerRef.current = null;
    }, 8000);
  };

  const cancelDraftAll = useCallback(() => {
    draftAbortRef.current?.abort();
  }, []);

  const onDraftAllOutreach = async (opts?: { redraft?: boolean }) => {
    if (editLockedRef.current || !board) return;
    const redraft = Boolean(opts?.redraft);
    const targets = board.leads.filter((lead) =>
      redraft
        ? canRedraftOutreach(lead) || needsOutreachDraft(lead)
        : needsOutreachDraft(lead),
    );
    if (targets.length === 0) return;

    const ac = new AbortController();
    draftAbortRef.current = ac;
    markOutreachBusy("draft-all");
    setDraftProgress({ done: 0, total: targets.length, failed: 0 });

    // Template-only drafts are cheap; AI personalize needs a smaller pool.
    const profile = loadSenderProfile();
    const concurrency = draftFlagsFromProfile(profile).aiPersonalize ? 4 : 8;

    let cursor = 0;
    let done = 0;
    let failed = 0;
    let ok = 0;

    const worker = async () => {
      while (true) {
        if (ac.signal.aborted) return;
        const i = cursor++;
        if (i >= targets.length) return;
        const lead = targets[i]!;
        const id = await onDraft(lead.id, { silent: true });
        if (ac.signal.aborted) return;
        if (!id) failed += 1;
        else ok += 1;
        done += 1;
        setDraftProgress({ done, total: targets.length, failed });
      }
    };

    try {
      await Promise.all(
        Array.from({ length: Math.min(concurrency, targets.length) }, () =>
          worker(),
        ),
      );
      const unit = `draft${ok === 1 ? "" : "s"}`;
      const verb = redraft
        ? "rewritten or added to the send list"
        : "added to the send list";
      if (ac.signal.aborted) {
        toast(
          "ok",
          `Stopped — ${ok} ${unit} ${verb}${
            failed ? ` (${failed} failed)` : ""
          }.`,
        );
      } else if (failed === 0) {
        toast("ok", `${ok} ${unit} ${verb}.`);
      } else {
        toast(
          "err",
          `${ok} of ${targets.length} ${redraft ? "rewritten" : "drafted"} — ${failed} failed.`,
        );
      }
    } finally {
      clearOutreachBusy("draft-all");
      setDraftProgress(null);
      draftAbortRef.current = null;
    }
  };

  const ensureLeadDetail = useCallback(
    async (id: string) => {
      const cur = boardRef.current?.leads.find((l) => l.id === id);
      // Only skip when we already have a full drawer payload.
      if (!cur || cur.detailLoaded === true) return;
      const fetchStartedAt = performance.now();
      try {
        const { lead } = await api.getLead(id);
        setBoard((b) => {
          if (!b) return b;
          return {
            ...b,
            leads: b.leads.map((l) =>
              l.id === id
                ? mergeSlimIntoCached(
                    l,
                    { ...lead, detailLoaded: true },
                    { fetchStartedAt },
                  )
                : l,
            ),
          };
        });
      } catch (e) {
        toast("err", (e as Error).message);
      }
    },
    [toast],
  );

  const openInfo = (id: string) => {
    setDrawerPromptNote(false);
    setDrawerMode("info");
    setSelectedId(id);
    void ensureLeadDetail(id);
  };
  const onAddLead = async () => {
    // Creating a lead is allowed under someone else's lock (new row, no clash).
    if (addingLead || !board) return;
    setAddingLead(true);
    try {
      const { lead } = await api.createLead({ boardId: filterBoardId });
      setBoard((b) =>
        b
          ? {
              ...b,
              leads: [lead, ...b.leads],
            }
          : b,
      );
      setBoards((list) =>
        list.map((b) =>
          b.id === lead.boardId ? { ...b, leadCount: b.leadCount + 1 } : b,
        ),
      );
      openInfo(lead.id);
    } catch (e) {
      handleError(e);
    } finally {
      setAddingLead(false);
    }
  };

  const selected = board?.leads.find((l) => l.id === selectedId) ?? null;
  // Remember the open lead so we can explain it if a refresh drops it.
  const openLeadRef = useRef<{ id: string; boardId: string | null; openedAt: string } | null>(null);
  if (selected) {
    if (openLeadRef.current?.id !== selected.id) {
      openLeadRef.current = {
        id: selected.id,
        boardId: selected.boardId ?? null,
        openedAt: new Date().toISOString(),
      };
    }
  } else if (!selectedId) {
    openLeadRef.current = null;
  }
  const openLeadDeletion =
    selectedId && !selected && openLeadRef.current?.id === selectedId
      ? findLeadDeletion(board?.deletions, openLeadRef.current, openLeadRef.current.openedAt)
      : null;
  const selectedContact =
    contacts.find((c) => c.id === selectedContactId) ?? null;

  /** Accent-fold + every token must appear (company, email, location, …). */
  const leadMatchesSearch = useCallback((l: LeadWithOutreach, raw: string) => {
    const q = raw.trim();
    if (!q) return true;
    const fold = (s: string) =>
      s
        .normalize("NFD")
        .replace(/\p{M}/gu, "")
        .toLowerCase();
    const tokens = fold(q).split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return true;
    const hay = fold(
      [
        l.company,
        l.location,
        l.companyType,
        l.contactName,
        l.aboutBlurb,
        l.notes,
        l.website,
        ...(l.emails ?? []),
        ...(l.phones ?? []),
        ...(l.tags ?? []),
        ...Object.entries(l.customFields ?? {})
          .filter(([key]) => !isSystemCustomField(key))
          .map(([, value]) => value),
        ...(l.followUps ?? []).map((f) => f.note),
      ]
        .filter(Boolean)
        .join(" "),
    );
    return tokens.every((t) => hay.includes(t));
  }, []);

  // Input/select update immediately; heavy filter+render catches up via deferred values.
  const deferredLeadSearch = useDeferredValue(leadSearch);
  const deferredPipelineFilter = useDeferredValue(pipelineFilter);
  const [, startLayoutTransition] = useTransition();

  const searchFilteredLeads = useMemo(() => {
    const all = omitDroppedLeadIds(
      board?.leads ?? [],
      droppedLeadIdsRef.current,
    );
    return all.filter((l) => leadMatchesSearch(l, deferredLeadSearch));
  }, [board?.leads, deferredLeadSearch, leadMatchesSearch]);

  const tasksByLeadId = useMemo(() => {
    const map = new Map<string, Task[]>();
    for (const t of tasks) {
      if (!t.leadId) continue;
      const list = map.get(t.leadId) ?? [];
      list.push(t);
      map.set(t.leadId, list);
    }
    return map;
  }, [tasks]);

  const currentUserId =
    session?.userId ??
    (session?.user as { id?: string } | undefined)?.id ??
    null;

  const outreachCompanyTypes = useMemo(() => {
    const groups = new Map<string, string[]>();
    for (const l of board?.leads ?? []) {
      const t = l.companyType?.trim();
      if (!t) continue;
      const key = companyTypeKey(t);
      const list = groups.get(key) ?? [];
      list.push(t);
      groups.set(key, list);
    }
    return [...groups.values()]
      .map((variants) => canonicalCompanyType(variants))
      .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  }, [board?.leads]);

  const outreachFilteredLeads = useMemo(() => {
    if (outreachTypeFilter === "all") return searchFilteredLeads;
    const want = companyTypeKey(outreachTypeFilter);
    return searchFilteredLeads.filter(
      (l) => companyTypeKey(l.companyType ?? "") === want,
    );
  }, [searchFilteredLeads, outreachTypeFilter]);

  const filteredLeads = useMemo(() => {
    if (deferredPipelineFilter === "all") return searchFilteredLeads;
    return searchFilteredLeads.filter(
      (l) => (l.crmStage ?? "new") === deferredPipelineFilter,
    );
  }, [searchFilteredLeads, deferredPipelineFilter]);

  const leadsFilterPending =
    leadSearch !== deferredLeadSearch ||
    pipelineFilter !== deferredPipelineFilter;

  /** Tab highlight updates immediately; pane mount/swap is deferred. */
  const selectLayout = (next: LeadsLayout) => {
    if (!isLg) setNarrowLayout(next);
    setLayoutTab(next);
    if (next === layout && visitedLayouts.has(next)) return;
    startLayoutTransition(() => {
      setLayout(next);
      setVisitedLayouts((prev) => {
        if (prev.has(next)) return prev;
        const copy = new Set(prev);
        copy.add(next);
        return copy;
      });
    });
  };

  const shownLayout: LeadsLayout = isLg ? layout : (narrowLayout ?? layout);
  const shownLayoutTab: LeadsLayout = isLg
    ? layoutTab
    : (narrowLayout ?? layoutTab);

  const tableLeads = useActiveLeads(shownLayout === "table", filteredLeads);
  const mapLeads = useActiveLeads(shownLayout === "map", filteredLeads);

  // Background geocode for the whole board — any studio page, not only Map.
  // Hash locations so CRM/status patches don’t cancel an in-flight prefetch.
  const geocodePrefetchKey = useMemo(() => {
    const leads = board?.leads ?? [];
    let h = leads.length >>> 0;
    for (const l of leads) {
      const s = l.location?.trim().toLowerCase() ?? "";
      for (let i = 0; i < s.length; i++) {
        h = (Math.imul(h, 31) + s.charCodeAt(i)) >>> 0;
      }
    }
    return `${board?.activeBoardId ?? ""}|${board?.run?.location?.trim() ?? ""}|${h}`;
  }, [board?.activeBoardId, board?.leads, board?.run?.location]);

  useEffect(() => {
    if (!board?.leads.length) return;
    prefetchLeadGeocodes({
      locations: board.leads.map((l) => l.location),
      locationHint: board.run?.location ?? null,
    });
  }, [geocodePrefetchKey, board]);

  // Yield one frame so Leads chrome paints before mounting the table/map.
  // Warm revisits (data + current layout already known) skip the blank frame.
  const [leadsBodyReady, setLeadsBodyReady] = useState(false);
  const [, startLeadsBodyTransition] = useTransition();
  const layoutTabRef = useRef(shownLayoutTab);
  layoutTabRef.current = shownLayoutTab;
  const visitedLayoutsRef = useRef(visitedLayouts);
  visitedLayoutsRef.current = visitedLayouts;
  const boardLeadsLenRef = useRef(board?.leads.length ?? 0);
  boardLeadsLenRef.current = board?.leads.length ?? 0;
  useEffect(() => {
    if (view !== "leads") {
      // Leave body mounted while the pane is sticky-hidden — don’t tear down.
      return;
    }
    const warm =
      visitedLayoutsRef.current.has(layoutTabRef.current) &&
      boardLeadsLenRef.current > 0;
    if (warm) {
      setLeadsBodyReady(true);
      return;
    }
    setLeadsBodyReady(false);
    const id = window.requestAnimationFrame(() => {
      startLeadsBodyTransition(() => setLeadsBodyReady(true));
    });
    return () => window.cancelAnimationFrame(id);
  }, [view]);

  const hasLeads = (board?.leads.length ?? 0) > 0;
  /** Lead views: skeleton until a full (non-lite) board for this filter is in. */
  const leadsPending = loading || leadsHydrating || !board || boardLite;
  const retryBoard = () => setBoardReloadKey((k) => k + 1);
  const searchHref = `/app${queryForView("board", filterBoardId)}`;
  const canSearchLive = board?.capabilities.canSearchLive ?? false;
  /** Pipeline / outreach / leads fill the shell; other views scroll inside it. */
  const fillViewport =
    view === "pipeline" ||
    view === "outreach" ||
    view === "leads" ||
    view === "conversations" ||
    view === "contacts" ||
    view === "tasks" ||
    view === "calendar";
  const showLeadSearch =
    hasLeads &&
    (view === "leads" ||
      view === "pipeline" ||
      view === "outreach" ||
      view === "conversations" ||
      view === "calendar" ||
      view === "tasks");
  const phoneHeader =
    view === "boards" || view === "contacts";

  // Skeleton for hydrate / first body / first visit to a layout tab only.
  const layoutPaneReady = visitedLayouts.has(shownLayoutTab);
  const leadsContentPending =
    view === "leads" &&
    (leadsPending ||
      (hasLeads && (!leadsBodyReady || !layoutPaneReady)));
  const showLeadsContentSkeleton = useDeferredLoading(leadsContentPending, 0);

  // Views that need the board payload. Boards / dashboard / admin fetch their
  // own data — don't block them (avoids a second skeleton flash).
  const needsBoardPayload =
    view === "board" ||
    view === "pipeline" ||
    view === "leads" ||
    view === "outreach" ||
    view === "conversations" ||
    view === "contacts" ||
    view === "tasks" ||
    view === "calendar" ||
    view === "runs";
  if (loading && !board && needsBoardPayload) {
    return <StudioViewSkeleton view={view} />;
  }

  const dropLeadsLocally = (ids: string[]) => {
    const idSet = new Set(ids);
    for (const id of ids) droppedLeadIdsRef.current.add(id);
    setSelectedId((cur) => (cur && idSet.has(cur) ? null : cur));
    setBoard((b) => {
      if (!b) return b;
      const removing = b.leads.filter((l) => idSet.has(l.id));
      const counts = b.crmStageCounts ? { ...b.crmStageCounts } : undefined;
      if (counts) {
        for (const l of removing) {
          const stage = l.crmStage ?? "new";
          counts[stage] = Math.max(0, (counts[stage] ?? 0) - 1);
        }
      }
      return {
        ...b,
        leads: b.leads.filter((l) => !idSet.has(l.id)),
        leadsTotal: Math.max(
          0,
          (b.leadsTotal ?? b.leads.length) - removing.length,
        ),
        ...(counts ? { crmStageCounts: counts } : {}),
      };
    });
  };

  const onDeleteLead = async (leadId: string) => {
    if (!canEditLeadNow(leadId)) return;
    // Stop any in-flight CSV import so rows don’t reappear after delete.
    importAbortRef.current?.abort();
    dropLeadsLocally([leadId]);
    try {
      // Queue behind pending PATCHes for this lead (e.g. a field saved on
      // blur as the Delete button was clicked) so nothing races the DELETE.
      await enqueueLeadWrite(leadId, async () => {
        try {
          await api.deleteLead(leadId);
        } catch (e) {
          // Already gone on the server = deleted; anything else is a failure.
          if ((e as { status?: number }).status !== 404) throw e;
        }
      });
      toast("ok", "Lead deleted.");
    } catch (e) {
      droppedLeadIdsRef.current.delete(leadId);
      await refresh();
      toast("err", `Lead was not deleted: ${(e as Error).message}`);
    }
  };

  const onDeleteLeads = async (leadIds: string[]) => {
    if (leadIds.length === 0) return;
    if (!leadIds.every((id) => canEditLeadNow(id))) {
      toast("err", "Those leads were just removed — refresh and try again.");
      return;
    }
    const idSet = new Set(leadIds);
    const boardLeads = board?.leads ?? [];
    // Full wipe of the filtered board view → one set-based API call (avoids
    // the 500-id cap / huge POST that was 400’ing on production).
    const clearingBoard =
      Boolean(filterBoardId) &&
      boardLeads.length > 0 &&
      leadIds.length >= boardLeads.length &&
      boardLeads.every((l) => idSet.has(l.id));
    importAbortRef.current?.abort();
    setDeletingLeads(true);
    setDeleteProgress({ done: 0, total: leadIds.length });
    dropLeadsLocally(leadIds);
    try {
      const { deleted } = await api.deleteLeads(leadIds, {
        boardId: filterBoardId,
        clearBoard: clearingBoard,
        onProgress: (done, total) => setDeleteProgress({ done, total }),
      });
      if (!clearingBoard && deleted < leadIds.length) {
        // Some ids were not removed server-side — resync so the list is honest.
        await refresh();
        toast(
          "err",
          `Deleted ${deleted} of ${leadIds.length} leads — the rest were already gone or could not be deleted.`,
        );
      } else {
        toast("ok", `Deleted ${deleted} lead${deleted === 1 ? "" : "s"}.`);
      }
    } catch (e) {
      for (const id of leadIds) droppedLeadIdsRef.current.delete(id);
      await refresh();
      toast("err", (e as Error).message);
    } finally {
      setDeletingLeads(false);
      setDeleteProgress(null);
    }
  };

  return (
    <BoardLockUiProvider locked={editLocked} holder={lockHolder} kind={lockKind}>
    <main className="mx-auto flex h-full min-w-0 w-full max-w-[1600px] flex-col overflow-hidden px-3 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4 sm:px-4 sm:pt-8 lg:px-6 lg:pt-8">
      <div
        className={`flex min-w-0 shrink-0 flex-col gap-2 sm:flex-row sm:items-end sm:justify-between lg:gap-3 ${
          phoneHeader ? "mb-2 lg:mb-6" : "mb-0 lg:mb-6"
        }`}
      >
        <div className="hidden min-w-0 flex-1 lg:block">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="font-display text-3xl font-semibold tracking-tight lg:text-4xl">
              {view === "dashboard"
                ? "Dashboard"
                : view === "boards"
                  ? "Boards"
                  : view === "pipeline"
                    ? "Pipeline"
                    : view === "leads"
                      ? "Leads"
                      : view === "outreach"
                        ? "Outreach"
                        : view === "conversations"
                          ? "Conversations"
                          : view === "contacts"
                            ? "Collaborators"
                          : view === "tasks"
                            ? "Tasks"
                        : view === "calendar"
                          ? "Calendar"
                        : view === "runs"
                          ? "Search runs"
                          : view === "admin"
                            ? "Dashboard"
                            : view === "admin-users"
                              ? "Users"
                              : "Search"}
            </h1>
            {view === "pipeline" ? (
              <PipelineFocusToggle
                value={pipelineFocus}
                onChange={setPipelineFocus}
              />
            ) : null}
            {view === "boards" ? (
              <button
                type="button"
                onClick={() => setBoardCreateReq((n) => n + 1)}
                className="rounded-full bg-aurora-400 px-4 py-1.5 text-sm font-medium text-on-accent transition-transform hover:scale-[1.02]"
              >
                Create board
              </button>
            ) : null}
            {view === "contacts" ? (
                <button
                  type="button"
                  disabled={boards.length === 0}
                  title={
                    boards.length === 0
                        ? "Create a board first"
                        : "Add collaborator"
                  }
                  onClick={() => {
                    setSelectedContactId(null);
                    setCreatingContact(true);
                  }}
                  className="rounded-full bg-aurora-400 px-4 py-1.5 text-sm font-medium text-on-accent transition-transform hover:scale-[1.02] disabled:opacity-50"
                >
                  Add collaborator
                </button>
            ) : null}
            {view === "leads" && hasLeads ? (
              <span className="inline-flex items-center gap-2">
                <FindEmailsButton
                  boardId={filterBoardId}
                  onFinished={() => void refresh()}
                />
                <ExportButton boardId={filterBoardId} />
              </span>
            ) : null}
            {editLocked ? <BulkActivityChip holder={lockHolder} kind={lockKind} /> : null}
          </div>
          <p className="mt-0.5 text-sm text-mist-500">
            {view === "dashboard"
              ? "Overview of leads and activity across your boards."
              : view === "boards"
                ? "Named lists for campaigns or niches. Invite collaborators to work on them together."
                : view === "pipeline"
                  ? pipelineFocus === "conversation"
                    ? "In-conversation leads, from pre-demo through onboarding. A red clock means unresponsive."
                    : "Drag leads between stages as conversations progress."
                  : view === "leads"
                    ? "All prospects on this board — filter, edit, and export."
                    : view === "outreach"
                      ? "Review the queue, confirm From, then send one lead at a time."
                      : view === "conversations"
                        ? "Active dialogues — step, waiting, and recent notes."
                        : view === "contacts"
                          ? "Collaborators on this board — notes and follow-ups land on Calendar."
                        : view === "tasks"
                          ? "Workspace to-dos — assign an owner and a deadline."
                      : view === "calendar"
                        ? "Follow-ups, tasks, emails sent, and phone calls — day by day."
                      : view === "runs"
                        ? "History of searches in this workspace."
                        : view === "admin"
                          ? "Cross-workspace health — workspaces, usage, and billing signals."
                          : view === "admin-users"
                            ? "Plan, usage, and send setup across workspaces."
                            : "Find prospects by niche and location."}
          </p>
        </div>
        {editLocked ? (
          <PhoneTopBarSlot id="studio-phone-live">
            <BulkActivityChip holder={lockHolder} kind={lockKind} />
          </PhoneTopBarSlot>
        ) : null}
        {showLeadSearch ? (
          <PhoneTopBarSlot id="studio-phone-search">
            <CollapsibleLeadSearch
              value={leadSearch}
              onChange={setLeadSearch}
              mode="icon"
            />
          </PhoneTopBarSlot>
        ) : null}
        {phoneHeader ? (
          <div className="flex min-w-0 flex-col gap-2 lg:hidden">
            {view === "boards" ? (
              <button
                type="button"
                onClick={() => setBoardCreateReq((n) => n + 1)}
                className="self-start rounded-full bg-aurora-400 px-4 py-1.5 text-sm font-medium text-on-accent"
              >
                Create board
              </button>
            ) : null}
            {view === "contacts" ? (
                <button
                  type="button"
                  disabled={boards.length === 0}
                  title={
                    boards.length === 0
                        ? "Create a board first"
                        : "Add collaborator"
                  }
                  onClick={() => {
                    setSelectedContactId(null);
                    setCreatingContact(true);
                  }}
                  className="rounded-full bg-aurora-400 px-4 py-1.5 text-sm font-medium text-on-accent disabled:opacity-50"
                >
                  Add collaborator
                </button>
            ) : null}
          </div>
        ) : null}

        <div className="flex min-w-0 flex-wrap items-center justify-end gap-2 sm:gap-3">
          {leadsBackfilling && (board?.leadsTotal ?? 0) > 0 ? (
            <LeadLoadRing
              loaded={board?.leads.length ?? 0}
              total={board?.leadsTotal ?? 0}
            />
          ) : null}
          {view === "dashboard" && boards.length > 0 ? (
            <label className="inline-flex items-center">
              <span className="sr-only">Filter by board</span>
              <select
                value={filterBoardId ?? boards[0]!.id}
                onChange={(e) => {
                  const v = e.target.value;
                  storeBoardFilter(v);
                  router.replace(`/app?view=dashboard&board=${v}`, {
                    scroll: false,
                  });
                }}
                className="select-glass glass rounded-xl border border-stroke py-2 pl-4 text-sm font-medium text-mist-100 outline-none transition-colors hover:border-stroke-strong focus:border-aurora-400/50 focus-visible:ring-2 focus-visible:ring-aurora-400/70"
              >
                {boards.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {showLeadSearch && view !== "leads" ? (
            <div className="hidden min-h-9 items-center justify-end gap-2 lg:flex">
              {view === "outreach" ? (
                <TypeFilterMenu
                  value={outreachTypeFilter}
                  options={outreachCompanyTypes}
                  onChange={setOutreachTypeFilter}
                />
              ) : null}
              <CollapsibleLeadSearch
                value={leadSearch}
                onChange={setLeadSearch}
                mode="field"
              />
            </div>
          ) : null}
          {showLeadSearch && view === "leads" ? (
            <div className="hidden lg:flex min-h-9 items-center justify-end">
              <CollapsibleLeadSearch
                value={leadSearch}
                onChange={setLeadSearch}
                mode="field"
              />
            </div>
          ) : null}
          {view === "tasks" ? (
              <button
                type="button"
                disabled={boards.length === 0}
                title={
                  boards.length === 0
                      ? "Create a board first"
                      : "Add task"
                }
                onClick={() => setTasksAddOpen(true)}
                className="rounded-full bg-aurora-400 px-4 py-1.5 text-sm font-medium text-on-accent transition-transform hover:scale-[1.02] disabled:opacity-50"
              >
                Add task
              </button>
          ) : null}
        </div>
      </div>

      <div
        className={
          fillViewport
            ? "flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden"
            : "min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain"
        }
      >
      {/* Dashboard */}
      {view === "dashboard" && (
        <DashboardView boardFilterId={filterBoardId} boards={boards} />
      )}

      {/* Admin (platform + users) — nav gated in StudioShell */}
      {view === "admin" && <AdminPlatformView />}
      {view === "admin-users" && <AdminUsersView />}

      {/* Boards management */}
      {view === "boards" && (
        <BoardsView
          createRequestId={boardCreateReq}
          initialBoards={boards}
          onBoardsChange={setBoards}
          onSelectBoard={(id) => {
            storeBoardFilter(id);
            router.replace(`/app?view=pipeline&board=${id}`, { scroll: false });
          }}
        />
      )}

      {deletedBoard && deletedBoard.entityId === filterBoardId ? (
        <div className="mx-auto mb-4 w-full max-w-3xl">
          <DeletedNotice
            text={deletionNoticeText(deletedBoard, "board")}
            actionLabel="Back to all boards"
            onAction={backToAllBoards}
          />
        </div>
      ) : null}

      {/* Search view — always show the full panel */}
      {view === "board" && (
        <div className="mx-auto mb-8 w-full max-w-3xl">
          <SearchPanel
            onSearch={requestSearch}
            running={running}
            compact={false}
            planId={board?.workspace?.planId ?? "free"}
            findLeadsEnabled={board?.workspace?.findLeadsEnabled !== false}
            leadsRemaining={
              board?.workspace?.planId === "insider"
                ? (board.workspace.firecrawlCreditsRemaining ?? null)
                : !board?.workspace?.metered
                  ? null
                  : Math.max(
                      0,
                      board.workspace.leadsLimit - board.workspace.leadsUsed,
                    )
            }
          />
          {running && <SearchProgress running={running} />}
          {!canSearchLive && !running && (
            <p className="mt-3 text-xs text-mist-500">
              No Firecrawl key — live search is unavailable. Add a key in Settings, or
              import leads below.
            </p>
          )}
          {!running && (
            <ImportLeadsPanel
              onPickFile={async (leads) => {
                const list = boards.length ? boards : board?.boards ?? [];
                const preferred =
                  (filterBoardId && list.some((b) => b.id === filterBoardId)
                    ? filterBoardId
                    : null) ?? list[0]?.id ?? null;
                if (preferred) {
                  try {
                    await executeImport(leads, { boardId: preferred });
                  } catch (e) {
                    handleError(e);
                  }
                  return;
                }
                setPendingImport(leads);
                setPendingSearch(null);
                setAssignMode("import");
                setAssignOpen(true);
              }}
            />
          )}
        </div>
      )}

      {/* Pipeline — kept mounted after first visit for instant re-entry */}
      {(view === "pipeline" || visitedSticky.has("pipeline")) && (
        <div
          data-tour="pipeline-board"
          className={
            view === "pipeline" ? "min-h-0 flex-1" : "hidden"
          }
          aria-hidden={view !== "pipeline"}
        >
          {boardError && !board?.leads.length ? (
            <LoadError what="leads" message={boardError} onRetry={retryBoard} />
          ) : leadsPending ? (
            <div role="status" aria-busy="true" aria-label="Loading pipeline">
              <PipelineSkeleton />
            </div>
          ) : !hasLeads ? (
            <EmptyState actionHref={searchHref} />
          ) : (
            <>
              <PipelineView
                leads={searchFilteredLeads}
                stageCounts={board.crmStageCounts}
                backfilling={leadsBackfilling}
                filterActive={Boolean(deferredLeadSearch.trim())}
                tasksByLeadId={tasksByLeadId}
                onOpen={openInfo}
                onCompleteTask={onCompletePendingTask}
                onCompleteFollowUp={onCompletePendingFollowUp}
                onMoveStage={onMoveStage}
                focus={pipelineFocus}
                onFocusChange={setPipelineFocus}
                onSetConversationStep={onSetConversationStep}
              />
            </>
          )}
        </div>
      )}

      {/* All leads — kept mounted after first visit (filters / sort / scroll) */}
      {(view === "leads" || visitedSticky.has("leads")) && (
        <div
          data-tour="leads-table"
          className={
            view === "leads"
              ? "flex min-h-0 flex-1 flex-col gap-3 overflow-hidden"
              : "hidden"
          }
          aria-hidden={view !== "leads"}
        >
          <div className="flex shrink-0 items-center gap-1.5 lg:hidden">
            <p className="min-w-0 flex-1 truncate text-xs uppercase tracking-widest text-mist-500">
              <span className="font-semibold text-mist-200">
                {loading ||
                leadsHydrating ||
                !board ||
                leadsFilterPending ||
                (hasLeads && !leadsBodyReady)
                  ? "…"
                  : filteredLeads.length}
              </span>
              {board &&
              hasLeads &&
              (pipelineFilter !== "all" || leadSearch.trim()) ? (
                <>
                  {" "}
                  of{" "}
                  <span className="font-semibold text-mist-200">
                    {board.leadsTotal ?? board.leads.length}
                  </span>
                </>
              ) : null}{" "}
              leads
            </p>
            <LeadsFilterMenu
              layout={shownLayoutTab}
              onLayout={selectLayout}
              stage={pipelineFilter}
              onStage={setPipelineFilter}
            />
            <div className="relative sm:hidden">
              <button
                type="button"
                onClick={() => setLeadsMoreOpen((v) => !v)}
                aria-expanded={leadsMoreOpen}
                aria-haspopup="menu"
                className="inline-flex h-11 min-w-11 items-center justify-center rounded-xl border border-stroke px-3 text-sm font-medium text-mist-200"
              >
                More
              </button>
              {leadsMoreOpen ? (
                <div
                  role="menu"
                  className="absolute right-0 z-30 mt-1 min-w-[10rem] overflow-hidden rounded-xl border border-stroke bg-ink-900 py-1 shadow-xl"
                >
                  {hasLeads ? (
                    <button
                      type="button"
                      role="menuitem"
                      className="block w-full px-3 py-2.5 text-left text-sm text-mist-200 hover:bg-white/5"
                      onClick={() => {
                        setLeadsMoreOpen(false);
                        setImportOpen(true);
                      }}
                    >
                      Import
                    </button>
                  ) : (
                    <button
                      type="button"
                      role="menuitem"
                      className="block w-full px-3 py-2.5 text-left text-sm text-mist-200 hover:bg-white/5"
                      onClick={() => {
                        setLeadsMoreOpen(false);
                        setImportOpen(true);
                      }}
                    >
                      Import
                    </button>
                  )}
                  {hasLeads ? (
                    <div className="px-2 py-1">
                      <FindEmailsButton
                        boardId={filterBoardId}
                        onFinished={() => void refresh()}
                      />
                    </div>
                  ) : null}
                  {hasLeads ? (
                    <div className="px-2 py-1">
                      <ExportButton boardId={filterBoardId} />
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
            <div className="hidden items-center gap-1.5 sm:flex">
            {hasLeads ? (
              <FindEmailsButton
                compact
                boardId={filterBoardId}
                onFinished={() => void refresh()}
              />
            ) : null}
            {hasLeads ? <ExportButton compact boardId={filterBoardId} /> : null}
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              className="inline-flex h-11 items-center rounded-xl border border-stroke px-3 text-sm text-mist-200"
            >
              Import
            </button>
            </div>
            {board ? (
              <>
                <button
                  type="button"
                  onClick={() => void onAddLead()}
                  disabled={
                    addingLead || loading || leadsHydrating
                  }
                  aria-label="Add lead"
                  className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-stroke text-aurora-300 transition-colors hover:border-stroke-strong disabled:opacity-50"
                >
                  {addingLead ? (
                    <Spinner className="h-4 w-4" />
                  ) : (
                    <PlusIcon className="h-4 w-4" />
                  )}
                </button>
              </>
            ) : null}
          </div>
          <div className="hidden shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-2 lg:grid">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs uppercase tracking-widest text-mist-500">
                <span className="font-semibold text-mist-200">
                  {loading ||
                  leadsHydrating ||
                  !board ||
                  leadsFilterPending ||
                  (hasLeads && !leadsBodyReady)
                    ? "…"
                    : filteredLeads.length}
                </span>
                {board &&
                hasLeads &&
                (pipelineFilter !== "all" || leadSearch.trim()) ? (
                  <>
                    {" "}
                    of{" "}
                    <span className="font-semibold text-mist-200">
                      {board.leadsTotal ?? board.leads.length}
                    </span>
                  </>
                ) : null}{" "}
                leads
              </p>
              {board ? (
                <>
                  <button
                    type="button"
                    onClick={() => void onAddLead()}
                    disabled={
                      addingLead || loading || leadsHydrating
                    }
                    className="glass inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium text-mist-100 transition-transform hover:scale-[1.02] disabled:opacity-50"
                  >
                    {addingLead ? (
                      <Spinner className="h-3 w-3 text-aurora-300" />
                    ) : (
                      <span className="text-aurora-300" aria-hidden>
                        +
                      </span>
                    )}
                    Add lead
                  </button>
                  <button
                    type="button"
                    onClick={() => setImportOpen(true)}
                    className="glass inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium text-mist-100"
                  >
                    Import
                  </button>
                </>
              ) : null}
            </div>
            <div className="glass inline-flex items-center justify-self-start rounded-full p-1 text-sm sm:justify-self-center">
              <LayoutToggle active={shownLayoutTab === "table"} onClick={() => selectLayout("table")}>
                Table
              </LayoutToggle>
              <LayoutToggle active={shownLayoutTab === "map"} onClick={() => selectLayout("map")}>
                Map
              </LayoutToggle>
            </div>
            <div className="flex items-center justify-start gap-2 sm:justify-end">
              <Select
                value={pipelineFilter}
                onChange={(e) =>
                  setPipelineFilter(
                    e.target.value === "all" ? "all" : (e.target.value as CrmStage),
                  )
                }
                className="min-w-0 py-1.5 text-xs sm:min-w-[9rem]"
                aria-label="Filter by pipeline stage"
              >
                <option value="all">All stages</option>
                {CRM_STAGE_FILTERS.map((s) => (
                  <option key={s} value={s}>
                    {crmStageLabel(s)}
                  </option>
                ))}
              </Select>
            </div>
          </div>
          <div className="relative min-h-0 flex-1 overflow-hidden">
            {boardError && !board?.leads.length ? (
            <LoadError what="leads" message={boardError} onRetry={retryBoard} />
          ) : leadsPending ? (
              <LeadsLayoutSkeleton layout={shownLayoutTab} />
            ) : !hasLeads ? (
              <EmptyState actionHref={searchHref} />
            ) : (
              <>
                {/* Mount heavy panes only after Leads chrome has painted. */}
                {leadsBodyReady && visitedLayouts.has("map") ? (
                  <div
                    className={
                      shownLayout === "map"
                        ? "absolute inset-0"
                        : "pointer-events-none invisible absolute inset-0 -z-10"
                    }
                    aria-hidden={shownLayout !== "map"}
                  >
                    <LeadMap
                      leads={mapLeads}
                      locationHint={board.run?.location ?? null}
                      boardId={board.activeBoardId}
                      onOpen={openInfo}
                    />
                  </div>
                ) : null}
                {leadsBodyReady && visitedLayouts.has("table") ? (
                  <div
                    className={
                      shownLayout === "table"
                        ? "absolute inset-0 flex min-h-0 flex-col"
                        : "pointer-events-none invisible absolute inset-0 -z-10 overflow-hidden"
                    }
                    aria-hidden={shownLayout !== "table"}
                  >
                    <LeadTable
                      leads={tableLeads}
                      statusFilter={pipelineFilter}
                      onStatusFilterChange={setPipelineFilter}
                      onOpen={openInfo}
                      onMoveStage={onMoveStage}
                      onUpdateLead={onUpdateLeadCrm}
                      onDeleteLead={(id) => void onDeleteLead(id)}
                      onDeleteLeads={onDeleteLeads}
                      onBulkUpdate={() => {
                        void refresh();
                      }}
                    />
                  </div>
                ) : null}
                {showLeadsContentSkeleton ? (
                  <div
                    className="absolute inset-0 z-10 bg-ink-950/80"
                    role="status"
                    aria-busy="true"
                    aria-label="Loading leads"
                  >
                  <LeadsLayoutSkeleton layout={shownLayoutTab} />
                </div>
              ) : null}
              </>
            )}
          </div>
        </div>
      )}

      {/* Outreach — kept mounted after first visit for instant re-entry */}
      {(view === "outreach" || visitedSticky.has("outreach")) && (
        <div
          className={view === "outreach" ? "min-h-0 flex-1" : "hidden"}
          aria-hidden={view !== "outreach"}
        >
          {boardError && !board?.leads.length ? (
            <LoadError what="leads" message={boardError} onRetry={retryBoard} />
          ) : leadsPending ? (
            <div role="status" aria-busy="true" aria-label="Loading outreach">
              <OutreachSkeleton />
            </div>
          ) : !hasLeads ? (
            <EmptyState actionHref={searchHref} />
          ) : (
            <OutreachView
              key={filterBoardId ?? "all"}
              leads={outreachFilteredLeads}
              langRouting={profileLangRouting(
                profileForBoardId(
                  filterBoardId ?? board?.activeBoardId,
                  board?.boards ?? [],
                ),
              )}
              sendsToday={board.workspace.sendsToday ?? 0}
              warmupScopeId={
                board.boards.find((b) => b.id === board.activeBoardId)
                  ?.outreachProfileId ?? board.activeBoardId
              }
              boardName={
                board.boards.find((b) => b.id === (filterBoardId ?? board.activeBoardId))
                  ?.name ?? null
              }
              typeFilter={outreachTypeFilter}
              typeOptions={outreachCompanyTypes}
              onTypeFilterChange={setOutreachTypeFilter}
              canSendEmail={!!board.capabilities.canSendEmail}
              busyIds={outreachBusyIds}
              backfilling={leadsBackfilling}
              loadedCount={board.leads.length}
              totalCount={board.leadsTotal ?? board.leads.length}
              onOpenInfo={openInfo}
              onEnsureDetail={(id) => void ensureLeadDetail(id)}
              onSaveDraft={onSaveDraft}
              onSend={requestSend}
              onDraftAll={onDraftAllOutreach}
              onMarkContacted={onMarkContacted}
              onLogCall={onLogCall}
              onDeleteLead={onDeleteLead}
            />
          )}
        </div>
      )}

      {view === "conversations" && (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto pb-6">
          {boardError && !board?.leads.length ? (
            <LoadError what="leads" message={boardError} onRetry={retryBoard} />
          ) : leadsPending ? (
            <div role="status" aria-busy="true" aria-label="Loading conversations">
              <ConversationsSkeleton />
            </div>
          ) : (
            <ConversationsView
              leads={searchFilteredLeads}
              emptyHref={`/app${queryForView("pipeline", filterBoardId)}`}
              tasksByLeadId={tasksByLeadId}
              onOpen={openInfo}
              onCompleteTask={onCompletePendingTask}
            />
          )}
        </div>
      )}

      {view === "tasks" && (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-6">
          {tasksError ? (
            <LoadError what="tasks" message={tasksError} onRetry={refreshTasks} />
          ) : !tasksReady ? (
            <div role="status" aria-busy="true" aria-label="Loading tasks">
              <ContactsSkeleton />
            </div>
          ) : (
            <TasksView
              tasks={tasks}
              leads={searchFilteredLeads}
              boards={board?.boards ?? boards}
              filterBoardId={filterBoardId}
              currentUserId={currentUserId}
              people={boardPeople}
              searchQuery={deferredLeadSearch}
              onRefresh={refreshTasks}
              onToast={toast}
              addOpenSignal={tasksAddOpen}
              onAddOpenConsumed={() => setTasksAddOpen(false)}
            />
          )}
        </div>
      )}

      {view === "contacts" && (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-6">
          {contactsError ? (
            <LoadError
              what="collaborators"
              message={contactsError}
              onRetry={() => setContactsReloadKey((k) => k + 1)}
            />
          ) : !contactsReady ? (
            <div role="status" aria-busy="true" aria-label="Loading collaborators">
              <ContactsSkeleton />
            </div>
          ) : (
          <ContactsView
            contacts={contacts}
            boards={board?.boards ?? boards}
            filterBoardId={filterBoardId}
            onSelect={(id) => {
              setCreatingContact(false);
              setSelectedContactId(id);
            }}
          />
          )}
        </div>
      )}

      {/* Calendar — follow-ups, sends, and calls by day */}
      {view === "calendar" && (
        <div className="flex min-h-0 flex-1 flex-col pb-6">
          {boardError && !board?.leads.length ? (
            <LoadError what="leads" message={boardError} onRetry={retryBoard} />
          ) : leadsPending ? (
            <div role="status" aria-busy="true" aria-label="Loading calendar">
              <CalendarSkeleton />
            </div>
          ) : !hasLeads && contacts.length === 0 ? (
            <EmptyState actionHref={searchHref} actionLabel="Find leads to follow up" />
          ) : (
            <CalendarView
              leads={searchFilteredLeads}
              contacts={contacts}
              tasks={tasks}
              onOpenEvent={(ev) => {
                if (ev.source === "task" && ev.taskId) {
                  if (ev.leadId) {
                    openInfo(ev.leadId);
                    return;
                  }
                  if (ev.contactId) {
                    setSelectedContactId(ev.contactId);
                    setView("contacts");
                    return;
                  }
                  setView("tasks");
                  return;
                }
                if (ev.source === "contact" && ev.contactId) {
                  setSelectedContactId(ev.contactId);
                  setView("contacts");
                  return;
                }
                if (ev.leadId) openInfo(ev.leadId);
              }}
              onToggleTask={(ev, done) => {
                if (isUsageChargeEventId(ev.id) && ev.leadId) {
                  const lead = board.leads.find((l) => l.id === ev.leadId);
                  if (!lead) return;
                  const customFields = toggleUsageChargeDone(
                    lead.customFields,
                    ev.date,
                    done,
                  );
                  void onUpdateLeadCrm(ev.leadId, { customFields });
                  return;
                }
                if (ev.taskId) {
                  void api
                    .updateTask(ev.taskId, {
                      status: done ? "completed" : "todo",
                    })
                    .then(() => refreshTasks())
                    .catch((e) => toast("err", (e as Error).message));
                  return;
                }
                if (ev.leadId) {
                  const lead = board.leads.find((l) => l.id === ev.leadId);
                  if (!lead) return;
                  const followUps = (lead.followUps ?? []).map((f) =>
                    f.id === ev.id ? { ...f, done } : f,
                  );
                  void onUpdateLeadCrm(ev.leadId, { followUps });
                }
              }}
              onToggleFollowUp={(ev, done) => {
                if (ev.source === "contact" && ev.contactId) {
                  const contact = contacts.find((c) => c.id === ev.contactId);
                  if (!contact) return;
                  const followUps = (contact.followUps ?? []).map((f) =>
                    f.id === ev.id ? { ...f, done } : f,
                  );
                  setContacts((prev) =>
                    prev.map((c) =>
                      c.id === ev.contactId ? { ...c, followUps } : c,
                    ),
                  );
                  void api
                    .updateContact(ev.contactId, { followUps })
                    .then(({ contact }) => {
                      setContacts((prev) =>
                        prev.map((c) => (c.id === contact.id ? contact : c)),
                      );
                    })
                    .catch((e) => toast("err", (e as Error).message));
                  return;
                }
                const lead = board.leads.find((l) => l.id === ev.leadId);
                if (!lead) return;
                const followUps = (lead.followUps ?? []).map((f) =>
                  f.id === ev.id ? { ...f, done } : f,
                );
                void onUpdateLeadCrm(ev.leadId, { followUps });
              }}
            />
          )}
        </div>
      )}

      {/* Runs view */}
      {view === "runs" && (
        <RunsView
          activeRunId={activeRunId ?? board?.run?.id ?? null}
          onOpenRun={(runId) => {
            activeRunIdRef.current = runId;
            setActiveRunId(runId);
            setView("leads");
            void refresh({ forceFull: true }).catch((e) =>
              toast("err", (e as Error).message),
            );
          }}
        />
      )}
      </div>

      {creatingContact || selectedContact ? (
        <ContactDrawer
          contact={selectedContact}
          boardName={
            selectedContact
              ? ((board?.boards ?? boards).find(
                  (b) => b.id === selectedContact.boardId,
                )?.name ?? "Board")
              : filterBoardId && filterBoardId !== "all"
                ? ((board?.boards ?? boards).find((b) => b.id === filterBoardId)
                    ?.name ?? "Board")
                : ((board?.boards ?? boards)[0]?.name ?? "Board")
          }
          boards={board?.boards ?? boards}
          filterBoardId={filterBoardId}
          actorName={actorName}
          onClose={() => {
            setSelectedContactId(null);
            setCreatingContact(false);
          }}
          onCreate={async (input) => {
            try {
              const { contact } = await api.createContact(input);
              setContacts((prev) => [
                contact,
                ...prev.filter((c) => c.id !== contact.id),
              ]);
              setSelectedContactId(contact.id);
              setCreatingContact(false);
              return contact;
            } catch (e) {
              toast("err", (e as Error).message);
              throw e;
            }
          }}
          onUpdate={async (id, patch) => {
            setContacts((prev) =>
              prev.map((c) => (c.id === id ? { ...c, ...patch } : c)),
            );
            try {
              const { contact } = await api.updateContact(id, patch);
              setContacts((prev) =>
                prev.map((c) => (c.id === id ? contact : c)),
              );
            } catch (e) {
              toast("err", (e as Error).message);
              const { contacts: rows } = await api.listContacts(filterBoardId);
              setContacts(rows);
            }
          }}
          onDelete={async (id) => {
            setSelectedContactId(null);
            setContacts((prev) => prev.filter((c) => c.id !== id));
            try {
              await api.deleteContact(id);
              toast("ok", "Collaborator deleted.");
            } catch (e) {
              toast("err", (e as Error).message);
              const { contacts: rows } = await api.listContacts(filterBoardId);
              setContacts(rows);
            }
          }}
        />
      ) : null}

      {openLeadDeletion ? (
        <div className="fixed inset-x-3 bottom-4 z-50 mx-auto max-w-lg sm:right-4 sm:left-auto">
          <DeletedNotice
            text={deletionNoticeText(openLeadDeletion, "lead")}
            onDismiss={closeLeadDrawer}
          />
        </div>
      ) : null}

      {selected && board && (
        <BoardLockUiProvider
          locked={editLocked}
          holder={lockHolder}
          kind={lockKind}
        >
        <LeadDrawer
          key={selected.id}
          lead={selected}
          mode={drawerMode}
          promptNote={drawerPromptNote}
          actorName={actorName}
          capabilities={board.capabilities}
          profileId={
            board.boards.find((b) => b.id === board.activeBoardId)
              ?.outreachProfileId ?? board.activeBoardId
          }
          onClose={closeLeadDrawer}
          onUndoMarkContacted={
            drawerPromptNote && (selected.crmStage ?? "new") !== "new"
              ? () => onUndoMarkContacted(selected.id)
              : undefined
          }
          onPromptNoteDone={() => setDrawerPromptNote(false)}
          onDraft={onDraft}
          onSaveDraft={onSaveDraft}
          onSend={requestSend}
          onSetDelivery={onSetDelivery}
          onUpdateCrm={onUpdateLeadCrm}
          deletedNote={
            noteUndo && selected.id === noteUndo.leadId ? noteUndo.note : null
          }
          onNoteDeleted={(note) => offerNoteUndo(selected.id, note)}
          onUndoDeletedNote={() => {
            if (!noteUndo) return;
            void restoreDeletedNote(noteUndo.leadId, noteUndo.note);
          }}
          onDeleteLead={async (id) => {
            closeLeadDrawer();
            await onDeleteLead(id);
          }}
        />
        </BoardLockUiProvider>
      )}

      <Modal
        open={deletingLeads}
        onClose={() => {}}
        dismissible={false}
        showClose={false}
        title="Deleting leads…"
        className="max-w-sm border-aurora-400/20"
      >
        <div className="space-y-3">
          <p className="text-sm text-mist-300">
            {deleteProgress ? (
              <>
                <span className="tabular-nums text-mist-100">
                  {deleteProgress.done}
                </span>
                {" / "}
                <span className="tabular-nums">{deleteProgress.total}</span>
                {" leads"}
              </>
            ) : (
              "Removing from the board…"
            )}
          </p>
          <div className="h-2 overflow-hidden rounded-full bg-ink-950/60">
            <div
              className={`h-full rounded-full bg-aurora-400 transition-[width] duration-300 ease-out ${
                !deleteProgress || deleteProgress.done === 0
                  ? "animate-pulse w-1/3"
                  : ""
              }`}
              style={
                deleteProgress && deleteProgress.total > 0 && deleteProgress.done > 0
                  ? {
                      width: `${Math.min(
                        100,
                        (deleteProgress.done / deleteProgress.total) * 100,
                      )}%`,
                    }
                  : undefined
              }
            />
          </div>
        </div>
      </Modal>

      <Modal
        open={!!draftProgress}
        onClose={() => {}}
        dismissible={false}
        showClose={false}
        title="Drafting outreach…"
        className="max-w-sm border-aurora-400/20"
      >
        {draftProgress ? (
          <>
            <p className="text-sm text-mist-300">
              <span className="tabular-nums text-mist-100">
                {draftProgress.done}
              </span>
              {" / "}
              <span className="tabular-nums">{draftProgress.total}</span> leads
              {draftProgress.failed > 0 ? (
                <span className="text-mist-500">
                  {" "}
                  · {draftProgress.failed} failed
                </span>
              ) : null}
            </p>
            <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-ink-950/60">
              <div
                className="h-full rounded-full bg-aurora-400 transition-[width] duration-150 ease-out"
                style={{
                  width: `${
                    draftProgress.total
                      ? Math.min(
                          100,
                          Math.round(
                            (draftProgress.done / draftProgress.total) * 100,
                          ),
                        )
                      : 0
                  }%`,
                }}
              />
            </div>
            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={cancelDraftAll}
                className="rounded-full border border-white/10 px-4 py-2 text-sm font-medium text-mist-100 transition-colors hover:bg-white/5"
              >
                Cancel
              </button>
            </div>
          </>
        ) : null}
      </Modal>

      <Modal
        open={!!importProgress}
        onClose={() => {}}
        dismissible={false}
        showClose={false}
        title="Importing leads…"
        className="max-w-sm border-aurora-400/20"
      >
        {importProgress ? (
          <>
            <p className="text-sm text-mist-300">
              <span className="tabular-nums text-mist-100">
                {Math.floor(importProgress.done)}
              </span>
              {" / "}
              <span className="tabular-nums">{importProgress.total}</span> rows
            </p>
            <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-ink-950/60">
              <div
                className="h-full rounded-full bg-aurora-400 transition-[width] duration-150 ease-out"
                style={{
                  width: `${
                    importProgress.total
                      ? Math.min(
                          100,
                          Math.round(
                            (importProgress.done / importProgress.total) * 100,
                          ),
                        )
                      : 0
                  }%`,
                }}
              />
            </div>
            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={cancelImport}
                className="rounded-full border border-white/10 px-4 py-2 text-sm font-medium text-mist-100 transition-colors hover:bg-white/5"
              >
                Cancel
              </button>
            </div>
          </>
        ) : null}
      </Modal>

      <Modal
        open={!!pendingSendId}
        onClose={() => setPendingSendId(null)}
        title="Simulate send?"
      >
        <p className="text-sm text-mist-300">
          No email provider is configured yet, so this won&apos;t leave the app. Add your
          provider key under Settings → Sending for real inbox delivery — or continue to
          simulate.
        </p>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <a
            href="/app/settings"
            className="rounded-full border border-white/10 px-4 py-2 text-sm font-medium text-mist-100 transition-colors hover:bg-white/5"
          >
            Open Settings
          </a>
          <button
            type="button"
            onClick={() => setPendingSendId(null)}
            className="rounded-full px-4 py-2 text-sm font-medium text-mist-400 hover:text-mist-100"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void confirmSimulateSend()}
            className="rounded-full bg-aurora-400 px-4 py-2 text-sm font-medium text-on-accent transition-transform hover:scale-[1.03]"
          >
            Simulate send
          </button>
        </div>
      </Modal>

      <Modal
        open={!!verifyWarn}
        onClose={() => setVerifyWarn(null)}
        title="Verifier unsure"
        className="max-w-md border-amber-400/20"
      >
        {verifyWarn ? (
          <>
            {verifyWarn.email ? (
              <p className="mb-2 break-all font-mono text-sm text-mist-100">
                {verifyWarn.email}
              </p>
            ) : null}
            <p className="text-sm text-mist-300">{verifyWarn.message}</p>
            {verifyWarn.reason ? (
              <p className="mt-2 text-xs text-mist-500">
                Provider detail: {verifyWarn.reason}
              </p>
            ) : null}
            <p className="mt-2 text-xs text-mist-500">
              MyEmailVerifier often flags working info@ / SMB addresses as
              Invalid — delivered mail means it was a false positive.
            </p>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setVerifyWarn(null)}
                className="rounded-full px-4 py-2 text-sm font-medium text-mist-400 hover:text-mist-100"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void confirmVerifyForceSend()}
                className="rounded-full bg-aurora-400 px-4 py-2 text-sm font-medium text-on-accent transition-transform hover:scale-[1.03]"
              >
                Send anyway
              </button>
            </div>
          </>
        ) : null}
      </Modal>

      {upgrade && (
        <UpgradeModal
          kind={upgrade.kind}
          planId={upgrade.planId}
          onClose={() => setUpgrade(null)}
        />
      )}

      {verifyLimitPlan && (
        <VerifyLimitModal
          planId={verifyLimitPlan}
          onClose={() => setVerifyLimitPlan(null)}
        />
      )}

      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="Import leads"
        className="max-w-lg"
      >
        <ImportLeadsPanel
          onPickFile={async (leads) => {
            setImportOpen(false);
            const list = boards.length ? boards : board?.boards ?? [];
            const preferred =
              (filterBoardId && list.some((b) => b.id === filterBoardId)
                ? filterBoardId
                : null) ?? list[0]?.id ?? null;
            if (preferred) {
              try {
                await executeImport(leads, { boardId: preferred });
              } catch (e) {
                handleError(e);
              }
              return;
            }
            setPendingImport(leads);
            setPendingSearch(null);
            setAssignMode("import");
            setAssignOpen(true);
          }}
        />
      </Modal>

      <BoardAssignModal
        open={assignOpen}
        title={assignMode === "search" ? "Save leads to which board?" : "Import to which board?"}
        subtitle={
          assignMode === "search"
            ? "Search results will be added to the board you pick."
            : "Rows land on this board. If the same company name already exists anywhere in your workspace, that lead is updated instead of duplicated."
        }
        boards={boards.length ? boards : board?.boards ?? []}
        preferredBoardId={filterBoardId}
        confirmLabel={assignMode === "search" ? "Find leads" : "Import"}
        onConfirm={onAssignConfirm}
        onBoardsChange={setBoards}
        onClose={() => {
          setAssignOpen(false);
          setPendingSearch(null);
          setPendingImport(null);
        }}
      />

      {/* Toasts — portaled so overflow-hidden main / drawer overlay cannot hide Undo */}
      {toastHost
        ? createPortal(
            <div
              className="pointer-events-none fixed bottom-[max(1.5rem,env(safe-area-inset-bottom))] left-4 right-4 z-[2000] flex flex-col gap-2 sm:left-6 sm:right-auto"
              role="status"
              aria-live="polite"
            >
              {toasts.map((t) => (
                <div
                  key={t.id}
                  className={`animate-float-up pointer-events-auto flex items-center gap-3 rounded-xl px-4 py-3 text-sm shadow-xl ring-1 ${
                    t.kind === "ok"
                      ? "bg-ink-800 text-aurora-200 ring-aurora-400/25"
                      : "bg-ink-800 text-rose-200 ring-rose-400/30"
                  }`}
                >
                  {t.kind === "ok" ? (
                    <CheckIcon className="h-4 w-4 shrink-0" />
                  ) : (
                    <span>⚠</span>
                  )}
                  <span className="min-w-0">{t.text}</span>
                  {t.actionLabel && t.onAction ? (
                    <button
                      type="button"
                      className="shrink-0 rounded-full bg-aurora-400/20 px-2.5 py-1 text-xs font-medium text-aurora-100 hover:bg-aurora-400/30"
                      onClick={() => {
                        t.onAction?.();
                        dismissToast(t.id);
                      }}
                    >
                      {t.actionLabel}
                    </button>
                  ) : null}
                </div>
              ))}
            </div>,
            toastHost,
          )
        : null}
    </main>
    </BoardLockUiProvider>
  );
}
