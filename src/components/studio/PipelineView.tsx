"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
import type { ContactMethod, ConversationStep, CrmStage, LeadWithOutreach, Task } from "@/lib/types";
import {
  CONVERSATION_STEPS,
  conversationBucket,
  isConversationStep,
  isConversationUnresponsive,
} from "@/lib/conversation-steps";
import { MailIcon, PhoneIcon, FormIcon, InstagramIcon, WhatsAppIcon, GlobeIcon, CalendarIcon, UnresponsiveIcon, WaitingIcon } from "@/components/icons";
import { CRM_STAGE_DOT } from "@/components/ui";
import {
  leadHasMissedCall,
  hasPendingTask,
  pendingUserFollowUpCount,
  resolveFollowUpKind,
  todayIsoDate,
} from "@/lib/follow-ups";
import { Bone, useStableDuringLoad } from "./skeletons";
import { VirtualColumnList } from "./virtual-list";
import {
  countryFlagEmoji,
  countryIso,
  daysSinceLastContact,
  LEAD_SOURCE_LABEL,
  nextActionOf,
  resolveLeadOwner,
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
    title: step.label,
    empty: step.hint,
    color: step.dotClass,
    acceptsDrop: true,
  })),
];

const ALL_STAGE_TABS = [...MAIN_COLUMNS, ...PARKED_COLUMNS];

const TAB_SHORT: Record<CrmStage, string> = {
  new: "New",
  contacted: "Contacted",
  in_conversation: "In convo",
  closed: "Closed",
  not_interested: "Not interested",
};

const PipelineCardActions = createContext<{
  onOpen: (id: string) => void;
  onCompleteTask: ((id: string) => void) | undefined;
  onCompleteFollowUp: ((id: string) => void) | undefined;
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
  const compare = useCallback(compareColumnLeads(stage), [stage]);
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
}: {
  value: "stages" | "conversation";
  onChange: (next: "stages" | "conversation") => void;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label="Pipeline focus"
      className={`inline-flex rounded-full border border-white/10 bg-ink-900/60 p-0.5 ${className}`}
    >
      {(
        [
          ["stages", "Stages"],
          ["conversation", "In conversation"],
        ] as const
      ).map(([id, label]) => {
        const on = value === id;
        return (
          <button
            key={id}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(id)}
            className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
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
  onCompleteTask,
  onCompleteFollowUp,
}: {
  leads: LeadWithOutreach[];
  /** DB totals — column badges stay honest while leads are still paging in. */
  stageCounts?: Record<CrmStage, number>;
  /** While true, new cards append at column bottoms (no top pop-in). */
  backfilling?: boolean;
  /** Search is filtering — don't treat empty columns as still paging. */
  filterActive?: boolean;
  /** Stages = CRM kanban. Conversation = in-conversation buckets. */
  focus?: "stages" | "conversation";
  /** Phone title row is hidden — the toggle sits on the board instead. */
  onFocusChange?: (next: "stages" | "conversation") => void;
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
}) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const dragStartedRef = useRef(false);
  const [parkedOpen, setParkedOpen] = useState<Record<string, boolean>>({
    not_interested: false,
  });
  const [unresponsiveOpen, setUnresponsiveOpen] = useState(false);
  const [narrowStage, setNarrowStage] = useState<CrmStage>("new");
  const [narrowBucket, setNarrowBucket] = useState<string>(CONVERSATION_STEPS[0]!.id);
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
  const narrowBucketCol =
    CONVERSATION_COLUMNS.find((c) => c.id === narrowBucket) ??
    CONVERSATION_COLUMNS[0]!;
  const showingUnresponsive =
    focus === "conversation" && narrowBucket === "unresponsive";
  const narrowBucketLeads = showingUnresponsive
    ? unresponsiveLeads
    : (byBucket.get(narrowBucketCol.id) ?? []);
  const headCount = focus === "conversation" ? inConversation.length : leads.length;
  const mobileLeads = focus === "conversation" ? narrowBucketLeads : narrowLeads;
  const mobileTitle = showingUnresponsive
    ? "Unresponsive"
    : focus === "conversation"
      ? narrowBucketCol.title
      : narrowCol.title;
  const mobileEmpty = showingUnresponsive
    ? "Drag a conversation here when they go quiet."
    : focus === "conversation"
      ? narrowBucketCol.empty
      : narrowCol.empty;
  const mobileCount =
    focus === "conversation" ? narrowBucketLeads.length : narrowCount;

  return (
    <PipelineCardActions.Provider
      value={{
        onOpen: openIfClick,
        onCompleteTask,
        onCompleteFollowUp,
        tasksByLeadId,
      }}
    >
    <div className="flex h-full min-h-0 min-w-0 flex-col gap-3">
      {onFocusChange ? (
        <PipelineFocusToggle
          value={focus}
          onChange={onFocusChange}
          className="self-start lg:hidden"
        />
      ) : null}
      <DndContext
        sensors={sensors}
        collisionDetection={pointerWithin}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      >
      <>
      <p className="shrink-0 text-xs uppercase tracking-widest text-mist-500">
        <span className="font-semibold text-mist-200">{headCount}</span>{" "}
        {focus === "conversation"
          ? `conversation${headCount === 1 ? "" : "s"}`
          : `lead${headCount === 1 ? "" : "s"}`}
          <span className="hidden lg:inline">
            {focus === "conversation"
              ? " · drag to change where they are"
              : " · drag to change stage"}
          </span>
      </p>

      <div className="flex min-h-0 flex-1 flex-col gap-3 lg:hidden">
        <div
          className="flex shrink-0 flex-nowrap gap-1 overflow-x-auto overscroll-x-contain pb-0.5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          role="tablist"
          aria-label={focus === "conversation" ? "Conversation step" : "Pipeline stage"}
          data-testid="pipeline-stage-tabs"
        >
          {focus === "conversation"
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
                    className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors ${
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
                  className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors ${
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
                className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors ${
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
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl2 border border-white/10 bg-ink-950/40">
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
              <p className="px-2 py-6 text-center text-xs leading-relaxed text-mist-500">
                {filterActive ? "No matching leads." : mobileEmpty}
              </p>
            )
          ) : (
            <VirtualColumnList
              items={mobileLeads}
              estimateSize={148}
              padding={12}
              gap={8}
              renderItem={(l) => (
                <DraggablePipelineCard
                  lead={l}
                  onOpen={openIfClick}
                  isDragging={l.id === activeId}
                />
              )}
            />
          )}
        </div>
      </div>

      <div className="hidden min-h-0 flex-1 flex-col gap-3 lg:flex">
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <div
            className="grid min-h-0 min-w-0 flex-1 gap-3 overflow-x-auto pb-1"
            style={{
              gridTemplateColumns: pipelineGridTemplate(
                focus === "conversation"
                  ? CONVERSATION_COLUMNS.map((c) => c.id)
                  : MAIN_COLUMNS.map((c) => c.id),
                zoomedColumnId,
                focus === "conversation",
              ),
            }}
          >
            {focus === "conversation"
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

          {focus === "conversation" ? (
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
        isOver ? "border-aurora-400/40 bg-aurora-400/5" : "border-white/10 bg-ink-950/40"
      }`}
    >
      <div className="flex min-h-[2.75rem] shrink-0 items-center gap-2 border-b border-white/5 px-3 py-2.5 sm:px-4">
        <span className={`h-2 w-2 shrink-0 rounded-full ${col.color}`} />
        <h3 className="truncate text-sm font-semibold leading-none text-mist-100" title={col.title}>{col.title}</h3>
        <span className="ml-auto font-display text-lg leading-none tabular-nums text-aurora-300">
          {count}
        </span>
        {onToggleZoom ? (
          <button
            type="button"
            data-testid={`pipeline-zoom-${col.id}`}
            aria-pressed={zoomed}
            aria-label={zoomed ? `Restore ${col.title} column` : `Expand ${col.title} column`}
            onClick={onToggleZoom}
            className={`min-h-8 rounded-md px-1.5 py-1 text-[11px] font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-aurora-400/70 ${
              zoomed
                ? "bg-aurora-400/20 text-aurora-200"
                : "text-mist-500 hover:bg-white/5 hover:text-mist-200"
            }`}
          >
            {zoomed ? "Restore" : "Expand"}
          </button>
        ) : null}
      </div>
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

function MethodIcons({ methods }: { methods: ContactMethod[] }) {
  return (
    <>
      {methods.includes("email") && <MailIcon className="h-2.5 w-2.5" />}
      {methods.includes("phone") && <PhoneIcon className="h-2.5 w-2.5" />}
      {methods.includes("contact_form") && <FormIcon className="h-2.5 w-2.5" />}
      {methods.includes("instagram") && <InstagramIcon className="h-2.5 w-2.5" />}
      {methods.includes("whatsapp") && <WhatsAppIcon className="h-2.5 w-2.5" />}
      {methods.includes("organic") && <GlobeIcon className="h-2.5 w-2.5" />}
    </>
  );
}

function pipelineCardChrome(
  lead: LeadWithOutreach,
  tasksByLeadId?: Map<string, Task[]>,
) {
  const pendingFollowUps = pendingUserFollowUpCount(lead.followUps);
  const waitingOnUs = hasPendingTask(
    lead.followUps,
    tasksByLeadId?.get(lead.id),
  );
  const journalNotes =
    lead.followUps?.filter((f) => {
      const k = resolveFollowUpKind(f);
      return k === "note";
    }).length ?? 0;
  const noteCount = journalNotes > 0 ? journalNotes : lead.notes?.trim() ? 1 : 0;
  const replied = lead.outreach?.deliveryStatus === "replied";
  const methods = lead.contactMethods ?? [];
  const missedCall = leadHasMissedCall(lead);
  const unresponsive = isConversationUnresponsive(
    lead,
    tasksByLeadId?.get(lead.id),
  );
  const iconMethods: ContactMethod[] =
    missedCall && !methods.includes("phone")
      ? [...methods, "phone"]
      : methods;
  const needsMethod = lead.crmStage === "contacted" && methods.length === 0;
  return { pendingFollowUps, waitingOnUs, noteCount, replied, methods, missedCall, iconMethods, needsMethod, unresponsive };
}

function PipelineCardFace({
  lead,
  onOpen,
  className = "",
}: {
  lead: LeadWithOutreach;
  onOpen: (id: string) => void;
  className?: string;
}) {
  const { onCompleteTask, onCompleteFollowUp, tasksByLeadId } =
    usePipelineCardActions();
  const { pendingFollowUps, waitingOnUs, noteCount, replied, methods, missedCall, iconMethods, needsMethod, unresponsive } =
    pipelineCardChrome(lead, tasksByLeadId);

  return (
    <div
      onClick={() => onOpen(lead.id)}
      data-testid="pipeline-lead-card"
      className={`group relative flex h-auto cursor-pointer items-start gap-1 rounded-xl px-3 py-2.5 transition-all ${
        replied
          ? "border border-sky-400/50 bg-sky-400/10 shadow-[0_0_0_1px_rgba(56,189,248,0.25)] ring-1 ring-sky-400/30 hover:bg-sky-400/15"
          : needsMethod
            ? "border border-amber-400/50 bg-amber-400/10 ring-1 ring-amber-400/30 hover:bg-amber-400/15"
            : "border border-white/5 bg-ink-900/60 hover:bg-white/[0.03]"
      } ${className}`}
    >
      {unresponsive ? (
        <span
          className="absolute right-1.5 top-1.5 text-rose-400"
          title="Unresponsive"
        >
          <UnresponsiveIcon
            className="h-3.5 w-3.5"
            aria-label="Unresponsive"
            role="img"
          />
        </span>
      ) : null}
      <div className={`min-w-0 flex-1 ${unresponsive ? "pr-4" : ""}`}>
        <div className="flex min-w-0 items-center gap-1.5">
          {replied ? (
            <span
              className="pulse-ring relative inline-flex h-1.5 w-1.5 shrink-0 rounded-full bg-sky-400"
              aria-hidden
            />
          ) : needsMethod ? (
            <span
              className="pulse-ring relative inline-flex h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400"
              aria-hidden
            />
          ) : null}
          <p className="truncate text-sm font-medium leading-snug text-mist-100">
            {lead.company}
          </p>
          {waitingOnUs ? (
            <WaitingIcon
              className="h-3 w-3 shrink-0 text-amber-300"
              aria-label="Waiting on us"
            />
          ) : null}
        </div>
        <div className="mt-1.5 flex min-w-0 flex-nowrap items-center gap-1.5 overflow-hidden">
          {pendingFollowUps > 0 ? (
            <button
              type="button"
              disabled={!onCompleteFollowUp}
              title={
                pendingFollowUps === 1
                    ? "Mark follow-up done"
                    : `Mark ${pendingFollowUps} follow-ups done`
              }
              aria-label="Mark follow-up done"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onCompleteFollowUp?.(lead.id);
              }}
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-violet-400/15 px-1.5 py-0.5 text-[10px] font-medium text-violet-300 ring-1 ring-violet-400/30 hover:bg-violet-400/25 disabled:opacity-50"
            >
              <CalendarIcon className="h-2.5 w-2.5" />
              {pendingFollowUps === 1
                ? "Follow-up"
                : `${pendingFollowUps} follow-ups`}
            </button>
          ) : null}
          {waitingOnUs ? (
            <button
              type="button"
              disabled={!onCompleteTask}
              title={
                "Mark task done"
              }
              aria-label="Mark task done"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onCompleteTask?.(lead.id);
              }}
              className="inline-flex shrink-0 items-center rounded-full bg-aurora-400/20 px-1.5 py-0.5 text-[10px] font-medium text-aurora-200 ring-1 ring-aurora-400/35 hover:bg-aurora-400/30 disabled:opacity-50"
            >
              Task
            </button>
          ) : null}
          {noteCount > 0 ? (
            <span className="shrink-0 rounded-full bg-amber-400/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
              {noteCount} note{noteCount === 1 ? "" : "s"}
            </span>
          ) : null}
          {(lead.crmStage !== "new" || missedCall) && iconMethods.length > 0 ? (
            <span
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-ink-800/80 px-1.5 py-0.5 text-[10px] font-medium text-mist-300 ring-1 ring-ink-600/40"
              title={
                missedCall && !methods.includes("phone")
                  ? ["missed call", ...methods].filter(Boolean).join(", ")
                  : iconMethods.join(", ")
              }
            >
              <MethodIcons methods={iconMethods} />
            </span>
          ) : null}
          {replied ? (
            <span className="shrink-0 rounded-full bg-sky-400/20 px-1.5 py-0.5 text-[10px] font-medium text-sky-200">
              Replied
            </span>
          ) : null}
          {needsMethod ? (
            <span className="shrink-0 whitespace-nowrap rounded-full bg-amber-400/25 px-1.5 py-0.5 text-[10px] font-medium text-amber-200">
              How contacted?
            </span>
          ) : null}
        </div>
        <PipelineCardTags lead={lead} />
      </div>
    </div>
  );
}

function PipelineCardTags({ lead }: { lead: LeadWithOutreach }) {
  const source = lead.leadSource ? LEAD_SOURCE_LABEL[lead.leadSource] : null;
  const flag = countryFlagEmoji(countryIso(lead.country, lead.location));
  const country = countryIso(lead.country, lead.location);
  const type = lead.companyType?.trim() || null;
  const owner = resolveLeadOwner(lead);
  const days = daysSinceLastContact(lead);
  const next = nextActionOf(lead.followUps);
  const overdue = Boolean(next && next.due < todayIsoDate());
  const tags: { key: string; label: string; title: string; className: string }[] =
    [];
  if (source) {
    tags.push({
      key: "source",
      label: source,
      title: `Source: ${source}`,
      className: "bg-ink-800/80 text-mist-300 ring-1 ring-ink-600/40",
    });
  }
  if (flag && country) {
    tags.push({
      key: "country",
      label: flag,
      title: country,
      className: "bg-ink-800/80 text-mist-200 ring-1 ring-ink-600/40",
    });
  }
  if (type) {
    tags.push({
      key: "type",
      label: type,
      title: `Business type: ${type}`,
      className: "bg-ink-800/80 text-mist-300 ring-1 ring-ink-600/40",
    });
  }
  if (owner) {
    tags.push({
      key: "owner",
      label: owner,
      title: `Owner: ${owner}`,
      className: "bg-aurora-400/15 text-aurora-200 ring-1 ring-aurora-400/30",
    });
  }
  if (days != null) {
    tags.push({
      key: "days",
      label: days === 0 ? "Today" : `${days}d`,
      title:
        days === 0
          ? "Last contact today"
          : `${days} day${days === 1 ? "" : "s"} since last contact`,
      className: "bg-ink-800/80 text-mist-300 ring-1 ring-ink-600/40",
    });
  }
  if (next) {
    tags.push({
      key: "next",
      label: next.note.trim() || "Next action",
      title: overdue
        ? `Overdue next action (${next.due})`
        : `Next action ${next.due}`,
      className: overdue
        ? "bg-rose-400/20 text-rose-200 ring-1 ring-rose-400/40"
        : "bg-violet-400/15 text-violet-300 ring-1 ring-violet-400/30",
    });
  }
  if (tags.length === 0) return null;
  return (
    <div
      className="mt-1.5 flex min-w-0 flex-wrap items-center gap-1"
      data-testid="pipeline-card-tags"
    >
      {tags.map((tag) => (
        <span
          key={tag.key}
          title={tag.title}
          className={`max-w-full truncate rounded-full px-1.5 py-0.5 text-[10px] font-medium ${tag.className}`}
        >
          {tag.key === "country" ? (
            <span aria-label={tag.title}>{tag.label}</span>
          ) : (
            tag.label
          )}
        </span>
      ))}
    </div>
  );
}

function pipelineGridTemplate(
  ids: string[],
  zoomedId: string | null,
  conversation: boolean,
): string {
  if (!zoomedId || !ids.includes(zoomedId)) {
    return conversation
      ? `repeat(${ids.length}, minmax(12rem, 1fr))`
      : `repeat(${ids.length}, minmax(0, 1fr))`;
  }
  return ids
    .map((id) =>
      id === zoomedId
        ? "minmax(20rem, 2.4fr)"
        : conversation
          ? "minmax(11rem, 0.7fr)"
          : "minmax(9.5rem, 0.7fr)",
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
