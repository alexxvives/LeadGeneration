"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  pointerWithin,
  useSensor,
  useSensors,
  useDroppable,
  useDraggable,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import type { ContactMethod, ContactedStep, ConversationStep, CrmStage, LeadWithOutreach, Task } from "@/lib/types";
import {
  CONVERSATION_STEPS,
  conversationBucket,
  isConversationStep,
} from "@/lib/conversation-steps";
import {
  CONTACTED_STEPS,
  contactedBucket,
  isContactedStep,
} from "@/lib/contacted-steps";
import { PipelineIcon, WaitingIcon } from "@/components/icons";
import { CRM_STAGE_DOT } from "@/components/ui";
import { hasPendingTask } from "@/lib/follow-ups";
import { Bone, useStableDuringLoad } from "./skeletons";
import { MobileSheet, SheetChoice } from "./MobileSheet";
import { VirtualColumnList } from "./virtual-list";
import {
  countryFlagEmoji,
  countryIso,
  daysSinceLastResponse,
} from "@/lib/lead-fields";

// ─── CRM Pipeline columns ────────────────────────────────────────────────────

const MAIN_COLUMNS: {
  id: string;
  stage: CrmStage;
  title: string;
  empty: string;
  color: string;
}[] = [
  {
    id: "new",
    stage: "new",
    title: "New",
    empty: "No untouched leads — run a search to add more.",
    color: CRM_STAGE_DOT.new,
  },
  {
    id: "contacted",
    stage: "contacted",
    title: "Contacted",
    empty: "Send an email or drag a card here.",
    color: CRM_STAGE_DOT.contacted,
  },
  {
    id: "in_conversation",
    stage: "in_conversation",
    title: "In Conversation",
    empty: "Replies land here from email webhooks.",
    color: CRM_STAGE_DOT.in_conversation,
  },
  {
    id: "closed",
    stage: "closed",
    title: "Closed",
    empty: "Move here when you close the deal.",
    color: CRM_STAGE_DOT.closed,
  },
];

const PARKED_COLUMNS: {
  id: string;
  stage: CrmStage;
  title: string;
  empty: string;
  color: string;
}[] = [
  {
    id: "not_interested",
    stage: "not_interested",
    title: "Not Interested",
    empty: "Move here when they decline.",
    color: CRM_STAGE_DOT.not_interested,
  },
];

const CONVERSATION_COLUMNS: {
  id: string;
  title: string;
  empty: string;
  color: string;
  acceptsDrop: boolean;
}[] = [
  ...CONVERSATION_STEPS.map((step) => ({
    id: step.id,
    // Short column titles so Pre-demo and Post-demo stay distinct at normal widths.
    title:
      step.id === "evaluating_pre_demo"
        ? "Pre-demo"
        : step.id === "evaluating_post_demo"
          ? "Post-demo"
          : step.label,
    empty: step.hint,
    color: step.dotClass,
    acceptsDrop: true,
  })),
];

const CONTACTED_COLUMNS: {
  id: ContactedStep;
  title: string;
  empty: string;
  color: string;
  acceptsDrop: boolean;
}[] = CONTACTED_STEPS.map((step) => ({
  id: step.id,
  title: step.label,
  empty: step.hint,
  color: step.dotClass,
  acceptsDrop: true,
}));

const ALL_STAGE_TABS = [...MAIN_COLUMNS, ...PARKED_COLUMNS];

export type PipelineFocus = "stages" | "conversation" | "contacted";

const TAB_SHORT: Record<CrmStage, string> = {
  new: "New",
  contacted: "Contacted",
  in_conversation: "In conversation",
  closed: "Closed",
  not_interested: "Not interested",
};

const PipelineCardActions = createContext<{
  onOpen: (id: string) => void;
  tasksByLeadId?: Map<string, Task[]>;
} | null>(null);

function usePipelineCardActions() {
  const ctx = useContext(PipelineCardActions);
  if (!ctx) throw new Error("PipelineCardActions missing");
  return ctx;
}

// ─── Pipeline (CRM kanban with drag-and-drop) ─────────────────────────────────

function compareColumnLeads(stage: CrmStage) {
  return (a: LeadWithOutreach, b: LeadWithOutreach) => {
    if (stage === "contacted") {
      const aSent = a.outreach?.sentAt ?? "";
      const bSent = b.outreach?.sentAt ?? "";
      if (aSent !== bSent) return bSent.localeCompare(aSent);
    }
    return a.company.localeCompare(b.company, undefined, { sensitivity: "base" });
  };
}

function useStageLeads(
  allLeads: LeadWithOutreach[],
  stage: CrmStage,
  backfilling: boolean,
): LeadWithOutreach[] {
  const raw = useMemo(
    () => allLeads.filter((l) => l.crmStage === stage),
    [allLeads, stage],
  );
  const compare = useMemo(() => compareColumnLeads(stage), [stage]);
  return useStableDuringLoad(raw, compare, backfilling);
}

function MainStageColumn({
  col,
  allLeads,
  stageCount,
  backfilling,
  filterActive,
  onOpen,
  activeId,
  zoomed,
  onToggleZoom,
  dropEnabled = true,
}: {
  col: (typeof MAIN_COLUMNS)[number];
  allLeads: LeadWithOutreach[];
  stageCount?: number;
  backfilling: boolean;
  filterActive: boolean;
  onOpen: (id: string) => void;
  activeId: string | null;
  zoomed?: boolean;
  onToggleZoom?: () => void;
  dropEnabled?: boolean;
}) {
  const colLeads = useStageLeads(allLeads, col.stage, backfilling);
  return (
    <PipelineColumn
      col={col}
      leads={colLeads}
      count={filterActive ? colLeads.length : (stageCount ?? colLeads.length)}
      backfilling={backfilling}
      filterActive={filterActive}
      onOpen={onOpen}
      activeId={activeId}
      zoomed={zoomed}
      onToggleZoom={onToggleZoom}
      dropEnabled={dropEnabled}
    />
  );
}

function ParkedStageColumn({
  col,
  allLeads,
  stageCount,
  backfilling,
  filterActive,
  open,
  onToggle,
  onOpen,
  activeId,
  dropEnabled = true,
}: {
  col: (typeof PARKED_COLUMNS)[number];
  allLeads: LeadWithOutreach[];
  stageCount?: number;
  backfilling: boolean;
  filterActive: boolean;
  open: boolean;
  onToggle: () => void;
  onOpen: (id: string) => void;
  activeId: string | null;
  dropEnabled?: boolean;
}) {
  const colLeads = useStageLeads(allLeads, col.stage, backfilling);
  return (
    <ParkedStage
      col={col}
      leads={colLeads}
      count={filterActive ? colLeads.length : (stageCount ?? colLeads.length)}
      filterActive={filterActive}
      open={open}
      onToggle={onToggle}
      onOpen={onOpen}
      activeId={activeId}
      dropEnabled={dropEnabled}
    />
  );
}

export function PipelineFocusToggle({
  value,
  onChange,
  className = "",
  showContacted = false,
  compact = false,
}: {
  value: PipelineFocus;
  onChange: (next: PipelineFocus) => void;
  className?: string;
  showContacted?: boolean;
  compact?: boolean;
}) {
  const options: Array<[PipelineFocus, string]> = [
    ["stages", "Stages"],
    ["conversation", "In conversation"],
  ];
  if (showContacted) options.push(["contacted", "Contacted"]);
  return (
    <div
      role="group"
      aria-label="Pipeline focus"
      className={`inline-flex rounded-full border border-white/10 bg-ink-900/60 p-0.5 ${className}`}
    >
      {options.map(([id, label]) => {
        const on = value === id;
        return (
          <button
            key={id}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(id)}
            className={`inline-flex items-center rounded-full font-medium transition-colors ${
              compact
                ? "min-h-11 px-2.5 text-xs"
                : "min-h-11 px-3 text-sm md:min-h-0 md:py-1 md:text-xs"
            } ${
              on
                ? "bg-aurora-400 text-on-accent"
                : "text-mist-300 hover:text-mist-100"
            }`}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

export function PipelineView({
  leads,
  stageCounts,
  backfilling = false,
  filterActive = false,
  focus = "stages",
  onFocusChange,
  tasksByLeadId,
  onOpen,
  onMoveStage,
  onSetConversationStep,
  onSetContactedStep,
  showContacted = false,
}: {
  leads: LeadWithOutreach[];
  /** DB totals — column badges stay honest while leads are still paging in. */
  stageCounts?: Record<CrmStage, number>;
  /** While true, new cards append at column bottoms (no top pop-in). */
  backfilling?: boolean;
  /** Search is filtering — don't treat empty columns as still paging. */
  filterActive?: boolean;
  /** Stages = CRM kanban. Conversation = in-conversation buckets. */
  focus?: PipelineFocus;
  /** Phone title row is hidden — the toggle sits on the board instead. */
  onFocusChange?: (next: PipelineFocus) => void;
  showContacted?: boolean;
  tasksByLeadId?: Map<string, Task[]>;
  onOpen: (id: string) => void;
  onCompleteTask?: (leadId: string) => void;
  onCompleteFollowUp?: (leadId: string) => void;
  onMoveStage: (
    leadId: string,
    stage: CrmStage,
    contactMethods?: ContactMethod[] | null,
  ) => void;
  onSetConversationStep?: (leadId: string, step: ConversationStep) => void;
  onSetContactedStep?: (leadId: string, step: ContactedStep) => void;
}) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const dragStartedRef = useRef(false);
  const [parkedOpen, setParkedOpen] = useState<Record<string, boolean>>({
    not_interested: false,
  });
  const [unresponsiveOpen, setUnresponsiveOpen] = useState(false);
  const [narrowStage, setNarrowStage] = useState<CrmStage>("new");
  const [moveLeadId, setMoveLeadId] = useState<string | null>(null);
  const [narrowBucket, setNarrowBucket] = useState<string>(CONVERSATION_STEPS[0]!.id);
  const pickedNarrowStage = useRef(false);
  const swipeStartX = useRef<number | null>(null);
  const [zoomedColumnId, setZoomedColumnId] = useState<string | null>(null);
  const wideBoard = useWideBoard();

  // Mouse: drag after a short move. Touch: hold, then drag, so the list can still scroll.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 10 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 180, tolerance: 8 },
    }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const toggleZoom = (id: string) => {
    setZoomedColumnId((cur) => (cur === id ? null : id));
  };

  useEffect(() => {
    setZoomedColumnId(null);
  }, [focus]);

  useEffect(() => {
    if (pickedNarrowStage.current || leads.length === 0) return;
    const currentCount = leads.filter(
      (l) => (l.crmStage ?? "new") === narrowStage,
    ).length;
    if (currentCount > 0) {
      pickedNarrowStage.current = true;
      return;
    }
    const first = ALL_STAGE_TABS.find((col) =>
      leads.some((l) => (l.crmStage ?? "new") === col.stage),
    );
    if (first) setNarrowStage(first.stage);
    pickedNarrowStage.current = true;
  }, [leads, narrowStage]);

  const activeLead = activeId ? leads.find((l) => l.id === activeId) : null;

  function handleDragStart(event: DragStartEvent) {
    dragStartedRef.current = true;
    setActiveId(String(event.active.id));
  }

  function handleDragEnd(event: DragEndEvent) {
    setActiveId(null);
    // Suppress the trailing click that browsers fire after a drag.
    window.setTimeout(() => {
      dragStartedRef.current = false;
    }, 0);
    const { active, over } = event;
    if (!over) return;
    const lead = leads.find((l) => l.id === active.id);
    if (!lead) return;
    if (focus === "conversation") {
      const bucket = String(over.id).replace(/^tab:/, "");
      if (!isConversationStep(bucket) || !onSetConversationStep) return;
      const current = conversationBucket(lead);
      if (current === bucket) return;
      onSetConversationStep(lead.id, bucket);
      return;
    }
    if (focus === "contacted") {
      const bucket = String(over.id).replace(/^tab:/, "");
      if (!isContactedStep(bucket) || !onSetContactedStep) return;
      if (contactedBucket(lead) === bucket) return;
      onSetContactedStep(lead.id, bucket);
      return;
    }
    const newStage = String(over.id).replace(/^tab:/, "") as CrmStage;
    if (lead.crmStage === newStage) return;
    onMoveStage(String(active.id), newStage);
  }

  const openIfClick = (id: string) => {
    if (dragStartedRef.current) return;
    onOpen(id);
  };

  const narrowCol =
    ALL_STAGE_TABS.find((c) => c.stage === narrowStage) ?? MAIN_COLUMNS[0]!;
  const narrowLeads = useStageLeads(leads, narrowCol.stage, backfilling);
  const narrowCount = filterActive
    ? narrowLeads.length
    : (stageCounts?.[narrowCol.stage] ?? narrowLeads.length);

  const inConversation = useMemo(
    () => leads.filter((l) => (l.crmStage ?? "new") === "in_conversation"),
    [leads],
  );
  const unresponsiveLeads = useMemo(() => {
    return inConversation
      .filter((lead) => lead.conversationStep === "unresponsive")
      .sort((a, b) =>
        a.company.localeCompare(b.company, undefined, { sensitivity: "base" }),
      );
  }, [inConversation]);
  const byBucket = useMemo(() => {
    const groups = new Map<string, LeadWithOutreach[]>();
    for (const col of CONVERSATION_COLUMNS) groups.set(col.id, []);
    for (const lead of inConversation) {
      const bucket = conversationBucket(lead);
      groups.get(bucket)?.push(lead);
    }
    for (const list of groups.values()) {
      list.sort((a, b) =>
        a.company.localeCompare(b.company, undefined, { sensitivity: "base" }),
      );
    }
    return groups;
  }, [inConversation]);
  const contactedLeads = useMemo(
    () => leads.filter((l) => (l.crmStage ?? "new") === "contacted"),
    [leads],
  );
  const byContacted = useMemo(() => {
    const groups = new Map<string, LeadWithOutreach[]>();
    for (const col of CONTACTED_COLUMNS) groups.set(col.id, []);
    for (const lead of contactedLeads) {
      groups.get(contactedBucket(lead))?.push(lead);
    }
    for (const list of groups.values()) {
      list.sort((a, b) =>
        a.company.localeCompare(b.company, undefined, { sensitivity: "base" }),
      );
    }
    return groups;
  }, [contactedLeads]);
  const [narrowContacted, setNarrowContacted] = useState<ContactedStep>("sent");
  const narrowBucketCol =
    CONVERSATION_COLUMNS.find((c) => c.id === narrowBucket) ??
    CONVERSATION_COLUMNS[0]!;
  const showingUnresponsive =
    focus === "conversation" && narrowBucket === "unresponsive";
  const narrowBucketLeads = showingUnresponsive
    ? unresponsiveLeads
    : (byBucket.get(narrowBucketCol.id) ?? []);
  const narrowContactedCol =
    CONTACTED_COLUMNS.find((c) => c.id === narrowContacted) ?? CONTACTED_COLUMNS[0]!;
  const narrowContactedLeads = byContacted.get(narrowContactedCol.id) ?? [];
  const headCount =
    focus === "conversation"
      ? inConversation.length
      : focus === "contacted"
        ? contactedLeads.length
        : leads.length;
  const mobileLeads =
    focus === "conversation"
      ? narrowBucketLeads
      : focus === "contacted"
        ? narrowContactedLeads
        : narrowLeads;
  const mobileTitle = showingUnresponsive
    ? "Unresponsive"
    : focus === "conversation"
      ? narrowBucketCol.title
      : focus === "contacted"
        ? narrowContactedCol.title
        : narrowCol.title;
  const mobileEmpty = showingUnresponsive
    ? "Drag a conversation here when they go quiet."
    : focus === "conversation"
      ? narrowBucketCol.empty
      : focus === "contacted"
        ? narrowContactedCol.empty
        : narrowCol.empty;
  const mobileCount =
    focus === "conversation"
      ? narrowBucketLeads.length
      : focus === "contacted"
        ? narrowContactedLeads.length
        : narrowCount;
  const stageTabsRef = useRef<HTMLDivElement>(null);
  const activeStageKey =
    focus === "contacted"
      ? narrowContacted
      : focus === "conversation"
        ? narrowBucket
        : narrowStage;

  useEffect(() => {
    const root = stageTabsRef.current;
    if (!root) return;
    const active = root.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!active) return;
    const left = active.offsetLeft - (root.clientWidth - active.offsetWidth) / 2;
    root.scrollTo({ left: Math.max(0, left), behavior: "smooth" });
  }, [activeStageKey, focus]);

  return (
    <PipelineCardActions.Provider
      value={{
        onOpen: openIfClick,
        tasksByLeadId,
      }}
    >
    <div className="flex h-full min-h-0 min-w-0 flex-col gap-3">
      <DndContext
        sensors={sensors}
        collisionDetection={pointerWithin}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      >
      <>
      <div className="flex shrink-0 items-center justify-between gap-2 lg:hidden">
        <p className="text-sm text-mist-500">
          <span className="tabular-nums text-mist-300">{headCount}</span>{" "}
          {focus === "conversation"
            ? `conversation${headCount === 1 ? "" : "s"}`
            : `lead${headCount === 1 ? "" : "s"}`}
        </p>
        {onFocusChange ? (
          <PipelineFocusToggle
            value={focus}
            onChange={onFocusChange}
            showContacted={showContacted}
            compact
          />
        ) : null}
      </div>
      <p className="hidden shrink-0 text-xs uppercase tracking-widest text-mist-500 lg:block">
        <span className="font-semibold text-mist-200">{headCount}</span>{" "}
        {focus === "conversation"
          ? `conversation${headCount === 1 ? "" : "s"}`
          : `lead${headCount === 1 ? "" : "s"}`}
        {focus === "conversation" || focus === "contacted"
          ? " · drag to change where they are"
          : " · drag to change stage"}
      </p>

      <div className="flex min-h-0 flex-1 flex-col gap-2 lg:hidden">
        <div
          ref={stageTabsRef}
          className="pipeline-stage-strip -mx-4 flex shrink-0 flex-nowrap gap-2 overflow-x-auto px-4 pb-1 pr-8 [scrollbar-width:none]"
          role="tablist"
          aria-label={
            focus === "conversation"
              ? "Conversation step"
              : focus === "contacted"
                ? "Contacted step"
                : "Pipeline stage"
          }
          data-testid="pipeline-stage-tabs"
        >
          {focus === "contacted"
            ? CONTACTED_COLUMNS.map((col) => {
                const count = byContacted.get(col.id)?.length ?? 0;
                const active = narrowContacted === col.id;
                return (
                  <DroppableTab
                    key={col.id}
                    id={`tab:${col.id}`}
                    active={active}
                    dropEnabled={!wideBoard}
                    onClick={() => setNarrowContacted(col.id)}
                    className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-sm font-medium transition-colors ${
                      active
                        ? "bg-aurora-400 text-on-accent"
                        : "border border-white/10 bg-ink-900/60 text-mist-300 hover:text-mist-100"
                    }`}
                  >
                    <span className={`h-2 w-2 rounded-full ${col.color} ${active ? "ring-1 ring-ink-950/40" : ""}`} />
                    {col.title}
                    <span className="tabular-nums opacity-80">{count}</span>
                  </DroppableTab>
                );
              })
            : focus === "conversation"
            ? CONVERSATION_COLUMNS.map((col) => {
                const count = byBucket.get(col.id)?.length ?? 0;
                const active = narrowBucket === col.id;
                return (
                  <DroppableTab
                    key={col.id}
                    id={`tab:${col.id}`}
                    active={active}
                    dropEnabled={!wideBoard}
                    onClick={() => setNarrowBucket(col.id)}
                    className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-sm font-medium transition-colors ${
                      active
                        ? "bg-aurora-400 text-on-accent"
                        : "border border-white/10 bg-ink-900/60 text-mist-300 hover:text-mist-100"
                    }`}
                  >
                    <span className={`h-2 w-2 rounded-full ${col.color} ${active ? "ring-1 ring-ink-950/40" : ""}`} />
                    {col.title}
                    <span className="tabular-nums opacity-80">{count}</span>
                  </DroppableTab>
                );
              }).concat([
                <DroppableTab
                  key="unresponsive"
                  id="tab:unresponsive"
                  active={narrowBucket === "unresponsive"}
                  dropEnabled={!wideBoard}
                  onClick={() => setNarrowBucket("unresponsive")}
                  className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-sm font-medium transition-colors ${
                    narrowBucket === "unresponsive"
                      ? "bg-aurora-400 text-on-accent"
                      : "border border-white/10 bg-ink-900/60 text-mist-300 hover:text-mist-100"
                  }`}
                >
                  <span className={`h-2 w-2 rounded-full bg-rose-400 ${narrowBucket === "unresponsive" ? "ring-1 ring-ink-950/40" : ""}`} />
                  Unresponsive
                  <span className="tabular-nums opacity-80">{unresponsiveLeads.length}</span>
                </DroppableTab>,
              ])
            : ALL_STAGE_TABS.map((col) => {
            const count = filterActive
              ? leads.filter((l) => l.crmStage === col.stage).length
              : (stageCounts?.[col.stage] ??
                leads.filter((l) => l.crmStage === col.stage).length);
            const active = narrowStage === col.stage;
            return (
              <DroppableTab
                key={col.stage}
                id={`tab:${col.stage}`}
                active={active}
                dropEnabled={!wideBoard}
                onClick={() => setNarrowStage(col.stage)}
                className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-sm font-medium transition-colors ${
                  active
                    ? "bg-aurora-400 text-on-accent"
                    : "border border-white/10 bg-ink-900/60 text-mist-300 hover:text-mist-100"
                }`}
              >
                <span className={`h-2 w-2 rounded-full ${col.color} ${active ? "ring-1 ring-ink-950/40" : ""}`} />
                {TAB_SHORT[col.stage]}
                <span className="tabular-nums opacity-80">{count}</span>
              </DroppableTab>
            );
          })}
        </div>
        <div
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
          onTouchStart={(e) => {
            swipeStartX.current = e.changedTouches[0]?.clientX ?? null;
          }}
          onTouchEnd={(e) => {
            const start = swipeStartX.current;
            swipeStartX.current = null;
            if (start == null) return;
            const dx = (e.changedTouches[0]?.clientX ?? start) - start;
            if (Math.abs(dx) < 56) return;
            const dir = dx < 0 ? 1 : -1;
            if (focus === "contacted") {
              const ids = CONTACTED_COLUMNS.map((c) => c.id);
              const i = ids.indexOf(narrowContacted);
              const next = ids[i + dir];
              if (next) setNarrowContacted(next);
              return;
            }
            if (focus === "conversation") {
              const ids = [
                ...CONVERSATION_COLUMNS.map((c) => c.id),
                "unresponsive",
              ];
              const i = ids.indexOf(narrowBucket);
              const next = ids[i + dir];
              if (next) setNarrowBucket(next);
              return;
            }
            const ids = ALL_STAGE_TABS.map((c) => c.stage);
            const i = ids.indexOf(narrowStage);
            const next = ids[i + dir];
            if (next) setNarrowStage(next);
          }}
        >
          {mobileLeads.length === 0 ? (
            backfilling && !filterActive && focus !== "conversation" && mobileCount > 0 ? (
              <div
                className="flex flex-col gap-2 p-3"
                role="status"
                aria-busy="true"
                aria-label={`Loading ${mobileTitle} leads`}
              >
                {Array.from({ length: Math.min(3, mobileCount) }, (_, i) => (
                  <div
                    key={i}
                    className="rounded-xl border border-white/8 bg-ink-950/50 p-3"
                  >
                    <Bone className="h-4 w-3/4 max-w-[12rem]" />
                  </div>
                ))}
              </div>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-16 text-center">
                <span className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-white/5 text-mist-400" aria-hidden>
                  <PipelineIcon className="h-6 w-6" />
                </span>
                <p className="text-base text-mist-300">
                  {filterActive ? "No matching leads." : mobileEmpty}
                </p>
              </div>
            )
          ) : (
            <VirtualColumnList
              items={mobileLeads}
              estimateSize={72}
              padding={0}
              gap={0}
              itemClassName=""
              className="-mx-4"
              renderItem={(l) => (
                <PhonePipelineCard
                  lead={l}
                  onOpen={openIfClick}
                  onLongPress={() => setMoveLeadId(l.id)}
                />
              )}
            />
          )}
        </div>
      </div>

      <div className="hidden min-h-0 flex-1 flex-col gap-3 lg:flex">
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <div className="min-h-0 min-w-0 flex-1 overflow-x-auto pb-1">
          <div
            className="grid h-full min-h-0 w-full gap-3"
            style={{
              minWidth: pipelineGridMinWidth(
                focus === "conversation"
                  ? CONVERSATION_COLUMNS.map((c) => c.id)
                  : focus === "contacted"
                    ? CONTACTED_COLUMNS.map((c) => c.id)
                    : MAIN_COLUMNS.map((c) => c.id),
                zoomedColumnId,
                focus === "conversation" || focus === "contacted",
              ),
              gridTemplateColumns: pipelineGridTemplate(
                focus === "conversation"
                  ? CONVERSATION_COLUMNS.map((c) => c.id)
                  : focus === "contacted"
                    ? CONTACTED_COLUMNS.map((c) => c.id)
                    : MAIN_COLUMNS.map((c) => c.id),
                zoomedColumnId,
                focus === "conversation" || focus === "contacted",
              ),
            }}
          >
            {focus === "contacted"
              ? CONTACTED_COLUMNS.map((col) => (
                  <PipelineColumn
                    key={col.id}
                    col={col}
                    leads={byContacted.get(col.id) ?? []}
                    count={(byContacted.get(col.id) ?? []).length}
                    backfilling={false}
                    filterActive={filterActive}
                    onOpen={openIfClick}
                    activeId={activeId}
                    zoomed={zoomedColumnId === col.id}
                    onToggleZoom={() => toggleZoom(col.id)}
                    dropEnabled={wideBoard}
                  />
                ))
              : focus === "conversation"
              ? CONVERSATION_COLUMNS.map((col) => (
                  <PipelineColumn
                    key={col.id}
                    col={col}
                    leads={byBucket.get(col.id) ?? []}
                    count={(byBucket.get(col.id) ?? []).length}
                    backfilling={false}
                    filterActive={filterActive}
                    onOpen={openIfClick}
                    activeId={activeId}
                    zoomed={zoomedColumnId === col.id}
                    onToggleZoom={() => toggleZoom(col.id)}
                    dropEnabled={wideBoard}
                  />
                ))
              : MAIN_COLUMNS.map((col) => (
              <MainStageColumn
                key={col.stage}
                col={col}
                allLeads={leads}
                stageCount={stageCounts?.[col.stage]}
                backfilling={backfilling}
                filterActive={filterActive}
                onOpen={openIfClick}
                activeId={activeId}
                zoomed={zoomedColumnId === col.id}
                onToggleZoom={() => toggleZoom(col.id)}
                dropEnabled={wideBoard}
              />
            ))}
          </div>
          </div>

          {focus === "contacted" ? null : focus === "conversation" ? (
          <ParkedStrip
            title="Unresponsive"
            empty="Drag a conversation here when they go quiet."
            color="bg-rose-400"
            leads={unresponsiveLeads}
            open={unresponsiveOpen}
            onToggle={() => setUnresponsiveOpen((open) => !open)}
            onOpen={openIfClick}
            activeId={activeId}
            dropEnabled={wideBoard}
          />
          ) : (
          <div className="grid shrink-0 gap-2 sm:grid-cols-1">
            {PARKED_COLUMNS.map((col) => (
              <ParkedStageColumn
                key={col.stage}
                col={col}
                allLeads={leads}
                stageCount={stageCounts?.[col.stage]}
                backfilling={backfilling}
                filterActive={filterActive}
                open={parkedOpen[col.stage] ?? false}
                onToggle={() =>
                  setParkedOpen((prev) => ({
                    ...prev,
                    [col.stage]: !prev[col.stage],
                  }))
                }
                onOpen={openIfClick}
                activeId={activeId}
                dropEnabled={wideBoard}
              />
            ))}
          </div>
          )}
        </div>

        <DragOverlay>
          {activeLead ? (
            <div className="w-60 rotate-2 cursor-grabbing rounded-xl border border-aurora-400/40 bg-ink-800 px-3 py-3 shadow-2xl">
              <p className="truncate text-sm font-medium text-mist-100">{activeLead.company}</p>
            </div>
          ) : null}
        </DragOverlay>
      </div>
      </>
      </DndContext>
    </div>
      <MobileSheet
        open={Boolean(moveLeadId)}
        title="Move to stage"
        onClose={() => setMoveLeadId(null)}
      >
        {ALL_STAGE_TABS.map((col) => (
          <SheetChoice
            key={col.stage}
            label={col.title}
            selected={
              leads.find((l) => l.id === moveLeadId)?.crmStage === col.stage
            }
            onClick={() => {
              if (!moveLeadId) return;
              onMoveStage(moveLeadId, col.stage);
              setMoveLeadId(null);
            }}
          />
        ))}
      </MobileSheet>
    </PipelineCardActions.Provider>
  );
}

function ParkedStrip({
  title,
  empty,
  color,
  leads,
  open,
  onToggle,
  onOpen,
  activeId,
  dropEnabled = true,
}: {
  title: string;
  empty: string;
  color: string;
  leads: LeadWithOutreach[];
  open: boolean;
  onToggle: () => void;
  onOpen: (id: string) => void;
  activeId: string | null;
  dropEnabled?: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: "unresponsive",
    disabled: !dropEnabled,
  });
  return (
    <div
      ref={setNodeRef}
      className={`flex min-w-0 shrink-0 flex-col overflow-hidden rounded-xl2 border transition-colors ${
        isOver
          ? "border-rose-400/50 bg-rose-400/10"
          : "border-white/10 bg-ink-950/40"
      }`}
    >
      <button
        type="button"
        onClick={onToggle}
        className={`flex min-h-[2.75rem] w-full shrink-0 items-center gap-2 px-3 py-2.5 text-left transition-colors hover:bg-white/[0.03] sm:px-4 ${
          open ? "border-b border-white/5" : ""
        }`}
      >
        <span className={`h-2 w-2 shrink-0 rounded-full ${color}`} />
        <span className="truncate text-sm font-semibold leading-none text-mist-100">
          {title}
        </span>
        <span className="ml-auto font-display text-lg leading-none tabular-nums text-aurora-300">
          {leads.length}
        </span>
        <span className="text-xs text-mist-600">{open ? "▾" : "▸"}</span>
      </button>
      {open ? (
        <div className="max-h-[28vh] min-h-0">
          {leads.length === 0 ? (
            <p className="px-2 py-6 text-center text-xs leading-relaxed text-mist-500">
              {empty}
            </p>
          ) : (
            <VirtualColumnList
              items={leads}
              estimateSize={148}
              padding={12}
              gap={8}
              className="max-h-[28vh]"
              renderItem={(l) => (
                <DraggablePipelineCard
                  lead={l}
                  onOpen={onOpen}
                  isDragging={l.id === activeId}
                />
              )}
            />
          )}
        </div>
      ) : null}
    </div>
  );
}

function ParkedStage({
  col,
  leads,
  count,
  filterActive,
  open,
  onToggle,
  onOpen,
  activeId,
  dropEnabled = true,
}: {
  col: (typeof PARKED_COLUMNS)[number];
  leads: LeadWithOutreach[];
  count: number;
  filterActive: boolean;
  open: boolean;
  onToggle: () => void;
  onOpen: (id: string) => void;
  activeId: string | null;
  dropEnabled?: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: col.id,
    disabled: !dropEnabled,
  });
  return (
    <div
      ref={setNodeRef}
      className={`flex min-w-0 flex-col overflow-hidden rounded-xl2 border transition-colors ${
        isOver
          ? "border-aurora-400/40 bg-aurora-400/5"
          : "border-white/10 bg-ink-950/40"
      }`}
    >
      <button
        type="button"
        onClick={onToggle}
        className={`flex min-h-[2.75rem] w-full shrink-0 items-center gap-2 px-3 py-2.5 text-left transition-colors hover:bg-white/[0.03] sm:px-4 ${
          open ? "border-b border-white/5" : ""
        }`}
      >
        <span className={`h-2 w-2 shrink-0 rounded-full ${col.color}`} />
        <span className="truncate text-sm font-semibold leading-none text-mist-100">
          {col.title}
        </span>
        <span className="ml-auto font-display text-lg leading-none tabular-nums text-aurora-300">
          {count}
        </span>
        <span className="text-xs text-mist-600">{open ? "▾" : "▸"}</span>
      </button>
      {open ? (
        <div className="max-h-[28vh] min-h-0">
          {leads.length === 0 ? (
            <p className="px-2 py-6 text-center text-xs leading-relaxed text-mist-500">
              {filterActive ? "No matching leads." : col.empty}
            </p>
          ) : (
            <VirtualColumnList
              items={leads}
              estimateSize={148}
              padding={12}
              gap={8}
              className="max-h-[28vh]"
              renderItem={(l) => (
                <DraggablePipelineCard
                  lead={l}
                  onOpen={onOpen}
                  isDragging={l.id === activeId}
                />
              )}
            />
          )}
        </div>
      ) : null}
    </div>
  );
}

function PipelineColumn({
  col,
  leads,
  count,
  backfilling,
  filterActive,
  onOpen,
  activeId,
  zoomed = false,
  onToggleZoom,
  dropEnabled = true,
}: {
  col: {
    id: string;
    title: string;
    empty: string;
    color: string;
    acceptsDrop?: boolean;
  };
  leads: LeadWithOutreach[];
  count: number;
  backfilling: boolean;
  filterActive: boolean;
  onOpen: (id: string) => void;
  activeId: string | null;
  zoomed?: boolean;
  onToggleZoom?: () => void;
  dropEnabled?: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: col.id,
    disabled: col.acceptsDrop === false || !dropEnabled,
  });
  return (
    <div
      ref={setNodeRef}
      className={`flex h-full min-h-0 min-w-0 flex-col rounded-xl2 border transition-colors ${
        isOver
          ? "border-aurora-400/40 bg-aurora-400/5"
          : zoomed
            ? "border-aurora-400/35 bg-aurora-400/[0.04]"
            : "border-white/10 bg-ink-950/40"
      }`}
    >
      {onToggleZoom ? (
        <button
          type="button"
          data-testid={`pipeline-zoom-${col.id}`}
          aria-pressed={zoomed}
          aria-label={
            zoomed
              ? `Restore ${col.title} column width`
              : `Widen ${col.title} column`
          }
          onClick={onToggleZoom}
          className={`flex min-h-[2.75rem] w-full shrink-0 items-center gap-2 border-b border-white/5 px-3 py-2.5 text-left sm:px-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-aurora-400/70 ${
            zoomed ? "bg-aurora-400/10" : "hover:bg-white/[0.03]"
          }`}
        >
          <span className={`h-2 w-2 shrink-0 rounded-full ${col.color}`} />
          <h3 className="min-w-0 whitespace-nowrap text-sm font-semibold leading-none text-mist-100">
            {col.title}
          </h3>
          <span className="ml-auto font-display text-lg leading-none tabular-nums text-aurora-300">
            {count}
          </span>
        </button>
      ) : (
        <div className="flex min-h-[2.75rem] shrink-0 items-center gap-2 border-b border-white/5 px-3 py-2.5 sm:px-4">
          <span className={`h-2 w-2 shrink-0 rounded-full ${col.color}`} />
          <h3 className="min-w-0 whitespace-nowrap text-sm font-semibold leading-none text-mist-100">
            {col.title}
          </h3>
          <span className="ml-auto font-display text-lg leading-none tabular-nums text-aurora-300">
            {count}
          </span>
        </div>
      )}
      {leads.length === 0 ? (
          backfilling && !filterActive && count > 0 ? (
            <div
              className="flex flex-col gap-2 p-3"
              role="status"
              aria-busy="true"
              aria-label={`Loading ${col.title} leads`}
            >
              {Array.from({ length: Math.min(3, count) }, (_, i) => (
                <div
                  key={i}
                  className="rounded-xl border border-white/8 bg-ink-950/50 p-3"
                >
                  <Bone className="h-4 w-3/4 max-w-[12rem]" />
                </div>
              ))}
            </div>
          ) : (
            <p className="px-2 py-6 text-center text-xs leading-relaxed text-mist-500">
              {filterActive ? "No matching leads." : col.empty}
            </p>
          )
        ) : (
          <VirtualColumnList
            items={leads}
            estimateSize={148}
            padding={12}
            gap={8}
            renderItem={(l) => (
              <DraggablePipelineCard
                lead={l}
                onOpen={onOpen}
                isDragging={l.id === activeId}
              />
            )}
          />
        )}
    </div>
  );
}

function pipelineCardChrome(
  lead: LeadWithOutreach,
  tasksByLeadId?: Map<string, Task[]>,
) {
  const waitingOnUs = hasPendingTask(
    lead.followUps,
    tasksByLeadId?.get(lead.id),
  );
  const replied = lead.outreach?.deliveryStatus === "replied";
  return { waitingOnUs, replied };
}

function PipelineCardFace({
  lead,
  onOpen,
  className = "",
  phone = false,
}: {
  lead: LeadWithOutreach;
  onOpen: (id: string) => void;
  className?: string;
  phone?: boolean;
}) {
  const { tasksByLeadId } = usePipelineCardActions();
  const { waitingOnUs, replied } =
    pipelineCardChrome(lead, tasksByLeadId);
  const flag = countryFlagEmoji(countryIso(lead.country, lead.location));
  const country = countryIso(lead.country, lead.location);
  const type = lead.companyType?.trim() || null;
  const days = daysSinceLastResponse(lead);
  const daysStale = days != null && days > 10;

  return (
    <div
      onClick={() => onOpen(lead.id)}
      data-testid="pipeline-lead-card"
      className={`group relative flex h-auto min-h-11 cursor-pointer items-start gap-1 transition-all ${
        phone
          ? `min-h-[4.5rem] border-b border-stroke px-4 py-3 ${
              replied ? "bg-sky-400/10" : "bg-transparent active:bg-white/[0.04]"
            }`
          : `rounded-xl px-3 py-3 lg:py-2.5 ${
              replied
                ? "border border-sky-400/50 bg-sky-400/10 shadow-[0_0_0_1px_rgba(56,189,248,0.25)] ring-1 ring-sky-400/30 hover:bg-sky-400/15"
                : "border border-white/5 bg-ink-900/60 hover:bg-white/[0.03]"
            }`
      } ${className}`}
    >
      {lead.unseenNote ? (
        <span
          className={`absolute h-2.5 w-2.5 rounded-full bg-rose-500 ring-2 ring-ink-950 ${
            phone ? "right-4 top-3" : "-right-1 -top-1"
          }`}
          title="Unseen note"
          aria-label="Unseen note"
          data-testid="pipeline-unseen-note"
        />
      ) : null}
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-start gap-1.5">
          {replied ? (
            <span
              className="pulse-ring relative mt-1.5 inline-flex h-1.5 w-1.5 shrink-0 rounded-full bg-sky-400"
              aria-hidden
            />
          ) : null}
          <p className="min-w-0 break-words text-base font-medium leading-snug text-mist-100 lg:text-sm">
            {lead.company}
          </p>
          {flag && country ? (
            <span
              className="shrink-0 text-sm leading-snug"
              title={country}
              aria-label={country}
            >
              {flag}
            </span>
          ) : null}
          {waitingOnUs ? (
            <WaitingIcon
              className="mt-0.5 h-3 w-3 shrink-0 text-amber-300"
              aria-label="Waiting on us"
            />
          ) : null}
        </div>
        {type || days != null ? (
          <div
            className="mt-1.5 flex min-w-0 items-center gap-2"
            data-testid="pipeline-card-tags"
          >
            {type ? (
              <span
                className="max-w-[70%] truncate rounded-full bg-ink-800/80 px-2 py-0.5 text-xs font-medium text-mist-300 ring-1 ring-ink-600/40 lg:px-1.5 lg:text-[10px]"
                title={`Business type: ${type}`}
              >
                {type}
              </span>
            ) : (
              <span />
            )}
            {days != null ? (
              <span
                className={`ml-auto shrink-0 tabular-nums text-xs font-medium lg:text-[10px] ${
                  daysStale ? "text-rose-500" : "text-mist-500"
                }`}
                title={
                  days === 0
                    ? "Last response today"
                    : `${days} day${days === 1 ? "" : "s"} since last response`
                }
                data-testid="pipeline-days-counter"
              >
                {days === 0 ? "0d" : `${days}d`}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function pipelineTrackRem(conversation: boolean): { base: number; wide: number } {
  // ~25% wider than the resting track. Resting mins fit "In Conversation",
  // "Not Interested", "Waiting on demo", "Pre-demo", and "Post-demo".
  return conversation
    ? { base: 13.5, wide: 16.875 }
    : { base: 12.75, wide: 15.9375 };
}

function pipelineGridMinWidth(
  ids: string[],
  zoomedId: string | null,
  conversation: boolean,
): string {
  const { base, wide } = pipelineTrackRem(conversation);
  const zoomed = Boolean(zoomedId && ids.includes(zoomedId));
  const tracks = zoomed ? wide + (ids.length - 1) * base : ids.length * base;
  const gaps = Math.max(0, ids.length - 1) * 0.75;
  return `${tracks + gaps}rem`;
}

function pipelineGridTemplate(
  ids: string[],
  zoomedId: string | null,
  conversation: boolean,
): string {
  const { base, wide } = pipelineTrackRem(conversation);
  if (!zoomedId || !ids.includes(zoomedId)) {
    return `repeat(${ids.length}, minmax(${base}rem, 1fr))`;
  }
  return ids
    .map((id) =>
      id === zoomedId
        ? `minmax(${wide}rem, 1.25fr)`
        : `minmax(${base}rem, 0.9167fr)`,
    )
    .join(" ");
}

function useWideBoard() {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const sync = () => setWide(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  return wide;
}

function DroppableTab({
  id,
  active,
  dropEnabled = true,
  onClick,
  className,
  children,
}: {
  id: string;
  active: boolean;
  dropEnabled?: boolean;
  onClick: () => void;
  className: string;
  children: ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id, disabled: !dropEnabled });
  return (
    <button
      ref={setNodeRef}
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`${className} ${isOver ? "ring-2 ring-aurora-400/70" : ""}`}
    >
      {children}
    </button>
  );
}

function PhonePipelineCard({
  lead,
  onOpen,
  onLongPress,
}: {
  lead: LeadWithOutreach;
  onOpen: (id: string) => void;
  onLongPress: () => void;
}) {
  const timer = useRef<number | null>(null);
  const held = useRef(false);
  const clear = () => {
    if (timer.current != null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
  };
  return (
    <div
      onPointerDown={() => {
        held.current = false;
        clear();
        timer.current = window.setTimeout(() => {
          held.current = true;
          onLongPress();
        }, 480);
      }}
      onPointerUp={clear}
      onPointerCancel={clear}
      onPointerMove={clear}
      onClickCapture={(e) => {
        if (!held.current) return;
        e.preventDefault();
        e.stopPropagation();
        held.current = false;
      }}
    >
      <PipelineCardFace lead={lead} onOpen={onOpen} phone />
    </div>
  );
}

function DraggablePipelineCard({
  lead,
  onOpen,
  isDragging,
}: {
  lead: LeadWithOutreach;
  onOpen: (id: string) => void;
  isDragging: boolean;
}) {
  const { attributes, listeners, setNodeRef } = useDraggable({
    id: lead.id,
  });

  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      className={`cursor-grab touch-pan-y active:cursor-grabbing ${isDragging ? "opacity-30" : ""}`}
    >
      <PipelineCardFace lead={lead} onOpen={onOpen} />
    </div>
  );
}
