"use client";
import { Select } from "@/components/ui/Select";
import { useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { ContactMethod, CrmStage, LeadWithOutreach } from "@/lib/types";
import { CrmStagePill, StatusPill, crmStageLabel } from "@/components/ui";

import { CheckIcon, MailIcon, PhoneIcon, TrashIcon, XIcon } from "@/components/icons";
import { displayWebsite } from "@/lib/website";
import { shortLocation } from "@/lib/format-location";
import { useLeadColumnState } from "@/components/studio/LeadColumnsMenu";
import { BulkLockable, useBoardLockUi } from "@/components/studio/board-lock";
import { useDraftField } from "@/components/studio/use-draft-field";
import { api } from "@/lib/client-api";

const STAGE_OPTIONS: CrmStage[] = [
  "new",
  "contacted",
  "in_conversation",
  "closed",
  "not_interested",
];

/** Pipeline priority (not alphabetical): Closed → In convo → Contacted → New → Not interested. */
const STAGE_ORDER: Record<CrmStage, number> = {
  closed: 0,
  in_conversation: 1,
  contacted: 2,
  new: 3,
  not_interested: 4,
};

/** Approx row height (py-3.5 + two-line company/contact). */
const ROW_ESTIMATE_PX = 56;

type SortKey = "company" | "location" | "contact" | "status" | "companyType" | "created" | "fit";

export function LeadTable({
  leads,
  statusFilter,
  onStatusFilterChange,
  onOpen,
  onMoveStage,
  onUpdateLead,
  onDeleteLead,
  onDeleteLeads,
  onBulkUpdate,
}: {
  leads: LeadWithOutreach[];
  /** Already filtered by Studio; used for header filter menu sync. */
  statusFilter: CrmStage | "all";
  onStatusFilterChange: (v: CrmStage | "all") => void;
  onOpen: (id: string) => void;
  onMoveStage?: (
    leadId: string,
    stage: CrmStage,
    contactMethods?: ContactMethod[] | null,
  ) => void;
  onUpdateLead?: (
    leadId: string,
    patch: {
      notes?: string | null;
      companyType?: string | null;
      customFields?: Record<string, string>;
    },
  ) => void;
  onDeleteLead?: (leadId: string) => void;
  /** Bulk delete — preferred when selecting multiple. */
  onDeleteLeads?: (leadIds: string[]) => void | Promise<void>;
  onBulkUpdate?: () => void | Promise<void>;
}) {

  const { bulkLocked, hint: lockHint } = useBoardLockUi();
  const [openId, setOpenId] = useState<string | null>(null);
  const [pipelineMenuOpen, setPipelineMenuOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [confirmBulk, setConfirmBulk] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" }>({
    key: "created",
    dir: "asc",
  });
  const menuRef = useRef<HTMLDivElement | null>(null);
  const pipelineMenuRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const { customCols, vis } = useLeadColumnState();
  const visibleCustom = customCols.filter((c) => !!vis.custom[c.id]);
  const showNotes = !!vis.notes;
  const canDelete = Boolean(onDeleteLead || onDeleteLeads);
  const colCount =
    (canDelete ? 1 : 0) + 7 + (showNotes ? 1 : 0) + visibleCustom.length;

  const sortedLeads = useMemo(() => {
    const dir = sort.dir === "asc" ? 1 : -1;
    return [...leads].sort((a, b) => {
      let cmp = 0;
      switch (sort.key) {
        case "company":
          cmp = a.company.localeCompare(b.company, undefined, { sensitivity: "base" });
          break;
        case "location":
          cmp = (a.location ?? "").localeCompare(b.location ?? "", undefined, {
            sensitivity: "base",
          });
          break;
        case "contact":
          cmp = (a.emails[0] ?? "").localeCompare(b.emails[0] ?? "", undefined, {
            sensitivity: "base",
          });
          break;
        case "created":
          cmp = a.createdAt.localeCompare(b.createdAt);
          break;
        case "fit":
          cmp = (a.fitScore ?? 0) - (b.fitScore ?? 0);
          break;
        case "companyType":
          cmp = (a.companyType ?? "").localeCompare(b.companyType ?? "", undefined, {
            sensitivity: "base",
          });
          break;
        case "status":
          cmp =
            (STAGE_ORDER[a.crmStage ?? "new"] ?? 0) -
            (STAGE_ORDER[b.crmStage ?? "new"] ?? 0);
          break;
      }
      return cmp * dir;
    });
  }, [leads, sort]);

  const rowVirtualizer = useVirtualizer({
    count: sortedLeads.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_ESTIMATE_PX,
    overscan: 16,
    getItemKey: (index) => sortedLeads[index]?.id ?? index,
  });
  const virtualRows = rowVirtualizer.getVirtualItems();
  const totalSize = rowVirtualizer.getTotalSize();
  const padTop = virtualRows[0]?.start ?? 0;
  const padBottom = Math.max(0, totalSize - (virtualRows[virtualRows.length - 1]?.end ?? 0));

  const allSelected =
    sortedLeads.length > 0 && selected.size === sortedLeads.length;
  const someSelected = selected.size > 0 && !allSelected;

  const toggleSort = (key: SortKey) => {
    setSort((prev) => {
      if (prev.key === key) {
        return { key, dir: prev.dir === "asc" ? "desc" : "asc" };
      }
      const dir = "asc";
      return { key, dir };
    });
  };

  const sortMark = (key: SortKey) =>
    sort.key === key ? (sort.dir === "asc" ? " ↑" : " ↓") : "";

  useEffect(() => {
    setSelected((prev) => {
      const ids = new Set(leads.map((l) => l.id));
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (ids.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [leads]);

  useEffect(() => {
    if (!openId && !pipelineMenuOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpenId(null);
      }
      if (
        pipelineMenuRef.current &&
        !pipelineMenuRef.current.contains(e.target as Node)
      ) {
        setPipelineMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [openId, pipelineMenuOpen]);

  const toggleOne = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    if (allSelected) setSelected(new Set());
    else setSelected(new Set(sortedLeads.map((l) => l.id)));
  };

  const runBulk = async (body: {
    crmStage?: CrmStage;
    companyType?: string | null;
    addTags?: string[];
    removeTags?: string[];
    redraft?: boolean;
  }) => {
    const ids = [...selected];
    if (ids.length === 0) return;
    await api.bulkUpdateLeads({ ids, ...body });
    await onBulkUpdate?.();
  };

  const runBulkDelete = async () => {
    const ids = [...selected];
    if (ids.length === 0) return;
    setDeleting(true);
    // Hide selection chrome immediately — parent also optimistically removes rows.
    setSelected(new Set());
    setConfirmBulk(false);
    try {
      if (onDeleteLeads) await onDeleteLeads(ids);
      else if (onDeleteLead) {
        for (const id of ids) onDeleteLead(id);
      }
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="relative flex h-full min-h-0 flex-col overflow-hidden rounded-xl2 border border-stroke">
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain md:hidden">
        <ul className="divide-y divide-[color:var(--row-divider)]">
          {sortedLeads.map((l) => {
            const stage = l.crmStage ?? "new";
            const email = l.emails.find((e) => e.trim()) ?? null;
            const phone = l.phones.find((p) => p.trim()) ?? null;
            return (
              <li key={l.id}>
                <div className="flex items-start gap-2 px-3 pt-3">
                  <label className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center">
                    <input
                      type="checkbox"
                      checked={selected.has(l.id)}
                      onChange={() => toggleOne(l.id)}
                      aria-label={`Select ${l.company}`}
                      className="h-4 w-4 accent-aurora-400"
                    />
                  </label>
                <button
                  type="button"
                  onClick={() => onOpen(l.id)}
                  className="flex min-h-11 min-w-0 flex-1 flex-col gap-1.5 py-0 pb-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/70"
                >
                  <span className="flex items-start justify-between gap-2">
                    <span className="min-w-0 truncate font-medium text-mist-100">
                      {l.company}
                    </span>
                    <CrmStagePill stage={stage} />
                  </span>
                  <span className="flex min-w-0 items-center justify-between gap-2 text-xs text-mist-400">
                    <span className="min-w-0 truncate">
                      {email || phone || "No contact yet"}
                    </span>
                    <span className="shrink-0 tabular-nums text-mist-300">
                      Fit {l.fitScore}
                    </span>
                  </span>
                </button>
                </div>
                <div className="flex items-center gap-2 px-4 pb-3 pl-14">
                  {email ? (
                    <a
                      href={`mailto:${email}`}
                      className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-stroke text-aurora-300"
                      aria-label={`Email ${l.company}`}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <MailIcon className="h-4 w-4" />
                    </a>
                  ) : null}
                  {phone ? (
                    <a
                      href={`tel:${phone}`}
                      className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-stroke text-mist-200"
                      aria-label={`Call ${l.company}`}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <PhoneIcon className="h-4 w-4" />
                    </a>
                  ) : null}
                  {onDeleteLead ? (
                    <button
                      type="button"
                      onClick={() => onDeleteLead(l.id)}
                      className="ml-auto inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-mist-500 hover:text-rose-300"
                      aria-label={`Delete ${l.company}`}
                    >
                      <TrashIcon className="h-4 w-4" />
                    </button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
      <div ref={scrollRef} className="hidden min-h-0 flex-1 overflow-auto overscroll-contain md:block">
        <table className="w-full table-fixed text-sm md:min-w-0">
          <thead className="sticky top-0 z-10 bg-ink-950/95 backdrop-blur-sm">
            <tr className="border-b border-white/10 text-left text-xs uppercase tracking-widest text-mist-500">
              {canDelete ? (
                <th className="w-10 px-3 py-3">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      ref={(el) => {
                        if (el) el.indeterminate = someSelected;
                      }}
                      onChange={toggleAll}
                      aria-label={
                        allSelected
                            ? "Deselect all leads"
                            : "Select all leads"
                      }
                      className="rounded border-white/20 bg-ink-900 text-aurora-400 focus:ring-aurora-400/40 disabled:opacity-50"
                    />
                </th>
              ) : null}
              <th className="px-5 py-3 font-medium">
                <button
                  type="button"
                  onClick={() => toggleSort("company")}
                  className="inline-flex items-center gap-0.5 uppercase tracking-widest text-mist-500 hover:text-mist-200"
                >
                  Company{sortMark("company")}
                </button>
              </th>
              <th className="hidden px-5 py-3 font-medium xl:table-cell">
                <button
                  type="button"
                  onClick={() => toggleSort("companyType")}
                  className="inline-flex items-center gap-0.5 uppercase tracking-widest text-mist-500 hover:text-mist-200"
                >
                  Type{sortMark("companyType")}
                </button>
              </th>
              <th className="px-5 py-3 font-medium">
                <button
                  type="button"
                  onClick={() => toggleSort("location")}
                  className="inline-flex items-center gap-0.5 uppercase tracking-widest text-mist-500 hover:text-mist-200"
                >
                  Location{sortMark("location")}
                </button>
              </th>
              <th className="hidden w-[18%] px-5 py-3 font-medium lg:table-cell">
                <button
                  type="button"
                  onClick={() => toggleSort("contact")}
                  className="inline-flex items-center gap-0.5 uppercase tracking-widest text-mist-500 hover:text-mist-200"
                >
                  Contact{sortMark("contact")}
                </button>
              </th>
              <th className="relative px-5 py-3 font-medium">
                <div ref={pipelineMenuRef} className="relative inline-block">
                  <button
                    type="button"
                    onClick={() => setPipelineMenuOpen((o) => !o)}
                    className="inline-flex items-center gap-0.5 uppercase tracking-widest text-mist-500 hover:text-mist-200"
                    aria-haspopup="menu"
                    aria-expanded={pipelineMenuOpen}
                    title="Sort or filter by pipeline"
                  >
                    Pipeline{sortMark("status")}
                    <span className="ml-0.5 text-[11px] opacity-70">▾</span>
                  </button>
                  {pipelineMenuOpen ? (
                    <div
                      role="menu"
                      className="absolute left-0 z-30 mt-1 min-w-[11rem] overflow-hidden rounded-xl border border-white/10 bg-ink-900 py-1 shadow-xl"
                    >
                      <p className="px-3 py-1 text-[11px] uppercase tracking-wider text-mist-500">
                        Sort
                      </p>
                      <button
                        type="button"
                        role="menuitem"
                        className="block w-full px-3 py-1.5 text-left text-xs text-mist-200 hover:bg-white/5"
                        onClick={() => {
                          setSort({ key: "status", dir: "asc" });
                          setPipelineMenuOpen(false);
                        }}
                      >
                        Closed → New
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="block w-full px-3 py-1.5 text-left text-xs text-mist-200 hover:bg-white/5"
                        onClick={() => {
                          setSort({ key: "status", dir: "desc" });
                          setPipelineMenuOpen(false);
                        }}
                      >
                        New → Closed
                      </button>
                      <div className="my-1 border-t border-white/5" />
                      <p className="px-3 py-1 text-[11px] uppercase tracking-wider text-mist-500">
                        Filter
                      </p>
                      <button
                        type="button"
                        role="menuitem"
                        className={`block w-full px-3 py-1.5 text-left text-xs hover:bg-white/5 ${
                          statusFilter === "all"
                            ? "font-medium text-aurora-300"
                            : "text-mist-200"
                        }`}
                        onClick={() => {
                          onStatusFilterChange("all");
                          setPipelineMenuOpen(false);
                        }}
                      >
                        All stages
                      </button>
                      {STAGE_OPTIONS.map((s) => (
                        <button
                          key={s}
                          type="button"
                          role="menuitem"
                          className={`block w-full px-3 py-1.5 text-left text-xs hover:bg-white/5 ${
                            statusFilter === s
                              ? "font-medium text-aurora-300"
                              : "text-mist-200"
                          }`}
                          onClick={() => {
                            onStatusFilterChange(s);
                            setPipelineMenuOpen(false);
                          }}
                        >
                          {crmStageLabel(s)}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              </th>
              <th className="px-5 py-3 font-medium uppercase tracking-widest">
                Status
              </th>
              <th className="w-[4.5rem] px-3 py-3 text-right font-medium uppercase tracking-widest">
                <button
                  type="button"
                  onClick={() => toggleSort("fit")}
                  className="inline-flex w-full items-center justify-end gap-0.5 uppercase tracking-widest text-mist-500 hover:text-mist-200"
                >
                  Fit{sortMark("fit")}
                </button>
              </th>
              {showNotes ? (
                <th className="px-5 py-3 font-medium">Notes</th>
              ) : null}
              {visibleCustom.map((c) => (
                <th key={c.id} className="px-5 py-3 font-medium">
                  {c.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {padTop > 0 ? (
              <tr aria-hidden>
                <td
                  colSpan={colCount}
                  style={{ height: padTop, padding: 0, border: 0 }}
                />
              </tr>
            ) : null}
            {virtualRows.map((virtualRow) => {
              const l = sortedLeads[virtualRow.index];
              const domain = displayWebsite(l.website);
              const loc = shortLocation(l.location) ?? "—";
              const stage = l.crmStage ?? "new";
              const fields = l.customFields ?? {};
              const isChecked = selected.has(l.id);
              return (
                <tr
                  key={l.id}
                  data-index={virtualRow.index}
                  onClick={() => onOpen(l.id)}
                  className={`group cursor-pointer border-b border-white/10 transition-colors last:border-0 hover:bg-white/5 ${
                    isChecked ? "bg-aurora-400/[0.04]" : ""
                  }`}
                >
                  {canDelete ? (
                    <td
                      className="px-3 py-3.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleOne(l.id)}
                          aria-label={
                            `Select ${l.company}`
                          }
                          className="rounded border-white/20 bg-ink-900 text-aurora-400 focus:ring-aurora-400/40 disabled:opacity-50"
                        />
                    </td>
                  ) : null}
                  <td className="w-[22%] max-w-none px-5 py-3.5">
                    <p className="truncate font-medium text-mist-100" title={l.company}>
                      {l.company}
                    </p>
                    {domain && (
                      <p className="truncate text-xs text-mist-500" title={domain}>
                        {domain}
                      </p>
                    )}
                  </td>
                  <td
                    className="hidden min-w-[7rem] max-w-[11rem] px-3 py-3.5 sm:px-5 xl:table-cell"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <span className="truncate text-xs text-mist-300" title={l.companyType ?? undefined}>
                      {l.companyType?.trim() || "—"}
                    </span>
                  </td>
                  <td className="min-w-[8rem] max-w-[14rem] px-3 py-3.5 text-mist-300 sm:px-5">
                    <span className="line-clamp-1" title={l.location ?? undefined}>
                      {loc}
                    </span>
                  </td>
                  <td className="hidden w-[18%] overflow-hidden px-3 py-3.5 sm:px-5 lg:table-cell">
                    {/* Tablet: icon + counts. Laptop+: primary email / phone. */}
                    <div className="flex items-center gap-2.5 text-xs lg:hidden">
                      <span
                        className={`inline-flex items-center gap-1 tabular-nums ${
                          l.emails.length ? "text-aurora-300" : "text-mist-500"
                        }`}
                        title={l.emails.join(", ") || "No email"}
                      >
                        <MailIcon className="h-3.5 w-3.5 shrink-0" />
                        {l.emails.length || "—"}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 tabular-nums ${
                          l.phones.length ? "text-mist-300" : "text-mist-500"
                        }`}
                        title={l.phones[0] ?? "No phone"}
                      >
                        <PhoneIcon className="h-3.5 w-3.5 shrink-0" />
                        {l.phones.length || "—"}
                      </span>
                    </div>
                    <div className="hidden min-w-0 max-w-full flex-col gap-1 text-xs lg:flex">
                      <span
                        className={`flex min-w-0 items-center gap-1 ${
                          l.emails.length ? "text-aurora-300" : "text-mist-500"
                        }`}
                      >
                        <MailIcon className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate" title={l.emails.join(", ") || undefined}>
                          {l.emails[0] ?? "—"}
                        </span>
                        {l.emails.length > 1 ? (
                          <span className="shrink-0 text-mist-500">+{l.emails.length - 1}</span>
                        ) : null}
                      </span>
                      <span
                        className={`flex min-w-0 items-center gap-1 ${
                          l.phones.length ? "text-mist-300" : "text-mist-500"
                        }`}
                      >
                        <PhoneIcon className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate" title={l.phones[0] ?? undefined}>
                          {l.phones[0] ?? "—"}
                        </span>
                      </span>
                    </div>
                  </td>
                  <td className="relative px-5 py-3.5 whitespace-nowrap">
                    {onMoveStage ? (
                        <div
                          ref={openId === l.id ? menuRef : undefined}
                          className="relative inline-block"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setOpenId((id) => (id === l.id ? null : l.id))
                            }
                            className="rounded-full transition-transform hover:scale-[1.03] focus:outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/50 disabled:opacity-60"
                            aria-haspopup="listbox"
                            aria-expanded={openId === l.id}
                            aria-label={
                              "Change stage"
                            }
                            title="Change stage"
                          >
                            <CrmStagePill stage={stage} />
                          </button>
                          {openId === l.id ? (
                            <ul
                              role="listbox"
                              className="absolute right-0 z-20 mt-1 min-w-[10rem] overflow-hidden rounded-xl border border-white/10 bg-ink-900 py-1 shadow-xl"
                            >
                              {STAGE_OPTIONS.map((s) => (
                                <li key={s}>
                                  <button
                                    type="button"
                                    role="option"
                                    aria-selected={s === stage}
                                    className={`block w-full px-3 py-1.5 text-left text-xs transition-colors hover:bg-white/5 ${
                                      s === stage
                                        ? "font-medium text-aurora-300"
                                        : "text-mist-200"
                                    }`}
                                    onClick={() => {
                                      setOpenId(null);
                                      if (s !== stage) onMoveStage(l.id, s);
                                    }}
                                  >
                                    {crmStageLabel(s)}
                                  </button>
                                </li>
                              ))}
                            </ul>
                          ) : null}
                        </div>
                    ) : (
                      <CrmStagePill stage={stage} />
                    )}
                  </td>
                  <td className="px-5 py-3.5 whitespace-nowrap">
                    <StatusPill
                      status={l.outreach?.status ?? l.status}
                    />
                  </td>
                  <td className="px-3 py-3.5 text-right tabular-nums text-mist-200">
                    {l.fitScore}
                  </td>
                  {showNotes ? (
                    <td
                      className="max-w-[12rem] px-5 py-3.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                        <DraftCellInput
                          value={l.notes ?? ""}
                          ariaLabel={`Notes for ${l.company}`}
                          onSave={(next) => {
                            if (next !== (l.notes ?? "")) {
                              onUpdateLead?.(l.id, { notes: next || null });
                            }
                          }}
                        />
                    </td>
                  ) : null}
                  {visibleCustom.map((c) => (
                    <td
                      key={c.id}
                      className="px-5 py-3.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {c.type === "select" ? (
                        <Select
                          value={fields[c.id] ?? ""}
                          onChange={(e) =>
                            onUpdateLead?.(l.id, {
                              customFields: { ...fields, [c.id]: e.target.value },
                            })
                          }
                          className="w-full min-w-[6rem] py-1 text-xs"
                        >
                          <option value="">—</option>
                          {(c.options ?? []).map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </Select>
                      ) : (
                        <DraftCellInput
                          type={c.type === "number" ? "number" : "text"}
                          value={fields[c.id] ?? ""}
                          ariaLabel={`${c.name} for ${l.company}`}
                          onSave={(next) => {
                            if (next !== (fields[c.id] ?? "")) {
                              onUpdateLead?.(l.id, {
                                customFields: { ...fields, [c.id]: next },
                              });
                            }
                          }}
                        />
                      )}
                    </td>
                  ))}
                </tr>
              );
            })}
            {padBottom > 0 ? (
              <tr aria-hidden>
                <td
                  colSpan={colCount}
                  style={{ height: padBottom, padding: 0, border: 0 }}
                />
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {selected.size > 0 ? (
        <div className="absolute bottom-4 left-1/2 z-20 flex w-[min(100%-1.5rem,42rem)] -translate-x-1/2 flex-wrap items-center gap-2 rounded-2xl border border-white/10 bg-ink-900/95 px-3 py-2 shadow-2xl backdrop-blur-xl animate-float-up">
          {confirmBulk ? (
            <>
              <p className="min-w-0 flex-1 truncate px-1 text-xs text-mist-200">
                Delete{" "}
                <span className="font-semibold text-rose-300">{selected.size}</span>{" "}
                lead{selected.size === 1 ? "" : "s"}? Can&apos;t undo.
              </p>
              <button
                type="button"
                disabled={deleting || bulkLocked}
                onClick={() => void runBulkDelete()}
                className="inline-flex items-center gap-1 rounded-full bg-rose-400 px-3 py-1.5 text-xs font-medium text-on-accent disabled:opacity-50"
              >
                <CheckIcon className="h-3 w-3" />
                {deleting ? "Deleting…" : "Confirm"}
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmBulk(false)}
                className="rounded-full border border-white/15 px-3 py-1.5 text-xs text-mist-300 hover:bg-white/5"
              >
                Back
              </button>
            </>
          ) : (
            <>
              <p className="shrink-0 px-1 text-xs text-mist-200">
                <span className="font-semibold text-aurora-300">{selected.size}</span>{" "}
                selected
              </p>
              <BulkLockable>
                <button
                  type="button"
                  disabled={deleting || bulkLocked}
                  onClick={() => {
                    const stage = window.prompt(
                      "Set stage: new, contacted, in_conversation, closed, not_interested",
                    );
                    if (!stage) return;
                    void runBulk({
                      crmStage: stage as
                        | "new"
                        | "contacted"
                        | "in_conversation"
                        | "closed"
                        | "not_interested",
                    });
                  }}
                  className="rounded-full border border-white/15 px-3 py-1.5 text-xs text-mist-200 hover:bg-white/5"
                >
                  Stage
                </button>
              </BulkLockable>
              <BulkLockable>
                <button
                  type="button"
                  disabled={deleting || bulkLocked}
                  onClick={() => {
                    const tag = window.prompt("Add tag");
                    if (!tag?.trim()) return;
                    void runBulk({ addTags: [tag.trim()] });
                  }}
                  className="rounded-full border border-white/15 px-3 py-1.5 text-xs text-mist-200 hover:bg-white/5"
                >
                  Tag
                </button>
              </BulkLockable>
              <BulkLockable>
                <button
                  type="button"
                  disabled={deleting || bulkLocked}
                  onClick={() => {
                    const seg = window.prompt("Set segment / company type");
                    if (seg == null) return;
                    void runBulk({ companyType: seg.trim() || null });
                  }}
                  className="rounded-full border border-white/15 px-3 py-1.5 text-xs text-mist-200 hover:bg-white/5"
                >
                  Segment
                </button>
              </BulkLockable>
              <BulkLockable>
                <button
                  type="button"
                  disabled={deleting || bulkLocked}
                  onClick={() =>
                    void runBulk({ redraft: true })
                  }
                  className="rounded-full border border-white/15 px-3 py-1.5 text-xs text-mist-200 hover:bg-white/5"
                >
                  Re-draft
                </button>
              </BulkLockable>
              <BulkLockable>
                <button
                  type="button"
                  disabled={deleting || bulkLocked}
                  onClick={() => setConfirmBulk(true)}
                  aria-label={bulkLocked ? lockHint : "Delete selected leads"}
                  className="inline-flex items-center gap-1 rounded-full bg-rose-400/90 px-3 py-1.5 text-xs font-medium text-on-accent hover:bg-rose-400 disabled:opacity-50"
                >
                  <TrashIcon className="h-3 w-3" />
                  Delete
                </button>
              </BulkLockable>
              <button
                type="button"
                onClick={() => {
                  setSelected(new Set());
                  setConfirmBulk(false);
                }}
                aria-label="Clear selection"
                className="rounded-full p-1.5 text-mist-500 hover:bg-white/5 hover:text-mist-200"
              >
                <XIcon className="h-3.5 w-3.5" />
              </button>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Inline table cell that keeps its draft across the 10s refresh: a teammate's
 * change is adopted only when this cell isn't focused or holding unsaved text.
 */
function DraftCellInput({
  value,
  onSave,
  ariaLabel,
  type = "text",
}: {
  value: string;
  onSave: (next: string) => void;
  ariaLabel: string;
  type?: "text" | "number";
}) {
  const draft = useDraftField(value, onSave);
  return (
    <input
      type={type}
      value={draft.value}
      onChange={(e) => draft.onChange(e.target.value)}
      onFocus={draft.onFocus}
      onBlur={draft.onBlur}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
      placeholder="—"
      aria-label={ariaLabel}
      className="w-full rounded-md border border-transparent bg-transparent px-1.5 py-1 text-sm text-mist-200 outline-none placeholder:text-mist-600 hover:border-white/10 focus:border-aurora-400/50 focus:bg-ink-950/40"
    />
  );
}
