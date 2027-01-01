"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Contact, FollowUpKind, LeadWithOutreach, Task } from "@/lib/types";
import {
  calendarEventsFromContacts,
  calendarEventsFromLeads,
  calendarEventsFromLegacyJournalTasks,
  calendarEventsFromTasks,
  followUpKindLabel,
  formatNoteDate,
  isMissedCallNote,
  isOverdueFollowUp,
  todayIsoDate,
  type CalendarEvent,
} from "@/lib/follow-ups";
import { calendarEventsFromUsageCharges } from "@/lib/usage-charges";
import {
  CalendarIcon,
  CheckIcon,
  ChevronDownIcon,
  MailIcon,
  PhoneIcon,
} from "@/components/icons";
import { CalendarDaysIcon } from "@/components/lucide-animated/calendar-days";
import { ChevronLeftIcon as AnimatedChevronLeft } from "@/components/lucide-animated/chevron-left";
import { ChevronRightIcon as AnimatedChevronRight } from "@/components/lucide-animated/chevron-right";
import { MailCheckIcon } from "@/components/lucide-animated/mail-check";
import { PhoneIcon as AnimatedPhoneIcon } from "@/components/lucide-animated/phone";
import { PhoneMissedIcon } from "@/components/lucide-animated/phone-missed";
import { useIconMotion } from "@/components/lucide-animated/hover";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

const KIND_DOT: Record<FollowUpKind, string> = {
  follow_up: "bg-violet-400",
  note: "bg-amber-400",
  email: "bg-aurora-400",
  phone: "bg-sky-400",
  task: "bg-aurora-400",
};

const KIND_CHIP: Record<FollowUpKind, string> = {
  follow_up: "bg-violet-400/15 text-violet-200",
  note: "bg-amber-400/15 text-amber-200",
  email: "bg-aurora-400/15 text-aurora-200",
  phone: "bg-sky-400/15 text-sky-200",
  task: "bg-aurora-400/15 text-aurora-200",
};

function isoFromParts(year: number, month: number, day: number): string {
  const m = String(month + 1).padStart(2, "0");
  const d = String(day).padStart(2, "0");
  return `${year}-${m}-${d}`;
}

function mondayOffset(jsSundayZero: number): number {
  return (jsSundayZero + 6) % 7;
}

function monthLabel(year: number, month: number): string {
  return new Date(year, month, 1).toLocaleString("en-GB", {
    month: "long",
    year: "numeric",
  });
}

function KindMark({ kind }: { kind: FollowUpKind }) {
  if (kind === "email") return <MailIcon className="h-3.5 w-3.5" aria-hidden />;
  if (kind === "phone") return <PhoneIcon className="h-3.5 w-3.5" aria-hidden />;
  if (kind === "follow_up") {
    return <CalendarIcon className="h-3.5 w-3.5" aria-hidden />;
  }
  return (
    <span
      className={`inline-block h-2.5 w-2.5 rounded-full ${KIND_DOT[kind]}`}
      aria-hidden
    />
  );
}

function DayKindMark({ kind }: { kind: FollowUpKind }) {
  if (kind === "email") {
    return <MailIcon className="h-3 w-3 text-aurora-400" aria-hidden />;
  }
  if (kind === "phone") {
    return <PhoneIcon className="h-3 w-3 text-sky-400" aria-hidden />;
  }
  if (kind === "follow_up") {
    return <CalendarIcon className="h-3 w-3 text-violet-300" aria-hidden />;
  }
  return null;
}

function kindCounts(events: CalendarEvent[]): Record<FollowUpKind, number> {
  const counts: Record<FollowUpKind, number> = {
    follow_up: 0,
    email: 0,
    phone: 0,
    note: 0,
    task: 0,
  };
  for (const ev of events) counts[ev.kind] += 1;
  return counts;
}

function missedCallCount(events: CalendarEvent[]): number {
  return events.filter((e) => e.kind === "phone" && isMissedCallNote(e.note))
    .length;
}

const MONTH_OPTIONS = Array.from({ length: 12 }, (_, m) => ({
  value: String(m),
  label: new Date(2020, m, 1).toLocaleString("en-GB", { month: "long" }),
}));

function yearOptions(around: number): { value: string; label: string }[] {
  const start = around - 4;
  return Array.from({ length: 8 }, (_, i) => {
    const y = start + i;
    return { value: String(y), label: String(y) };
  });
}

const MENU_W = 136;
const MENU_MAX_H = 256;

function GlassMenu({
  label,
  ariaLabel,
  options,
  value,
  onChange,
}: {
  label: string;
  ariaLabel: string;
  options: { value: string; label: string }[];
  value: string;
  onChange: (next: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (!open) return;
    const place = () => {
      const el = rootRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      let top = r.bottom + 6;
      let left = r.left + r.width / 2 - MENU_W / 2;
      if (top + MENU_MAX_H > window.innerHeight - 8) {
        top = Math.max(8, r.top - MENU_MAX_H - 6);
      }
      left = Math.min(Math.max(8, left), window.innerWidth - MENU_W - 8);
      setPos({ top, left });
    };
    place();
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node;
      if (rootRef.current?.contains(t) || popRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    };
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  const menu =
    open && pos && typeof document !== "undefined"
      ? createPortal(
          <ul
            ref={popRef}
            role="listbox"
            aria-label={ariaLabel}
            className="fixed z-[1200] max-h-64 min-w-[8.5rem] overflow-y-auto overscroll-contain rounded-xl border border-white/10 bg-ink-900 py-1 shadow-xl"
            style={{ top: pos.top, left: pos.left, width: MENU_W }}
          >
            {options.map((opt) => {
              const active = opt.value === value;
              return (
                <li key={opt.value} role="option" aria-selected={active}>
                  <button
                    type="button"
                    onClick={() => {
                      onChange(opt.value);
                      setOpen(false);
                    }}
                    className={`flex w-full px-3 py-1.5 text-left text-sm ${
                      active
                        ? "bg-aurora-400/15 font-medium text-aurora-100"
                        : "text-mist-200 hover:bg-white/5"
                    }`}
                  >
                    {opt.label}
                  </button>
                </li>
              );
            })}
          </ul>,
          document.body,
        )
      : null;

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex max-w-full items-center gap-1 rounded-lg px-2 py-1 font-display text-base font-semibold text-mist-100 transition-colors hover:bg-white/5 sm:text-xl"
      >
        <span className="truncate">{label}</span>
        <ChevronDownIcon
          className={`h-3.5 w-3.5 shrink-0 text-mist-400 transition-transform ${
            open ? "rotate-180" : ""
          }`}
          aria-hidden
        />
      </button>
      {menu}
    </div>
  );
}

function MonthChevron({
  dir,
  onClick,
}: {
  dir: "prev" | "next";
  onClick: () => void;
}) {
  const { ref, bind } = useIconMotion();
  const Icon = dir === "prev" ? AnimatedChevronLeft : AnimatedChevronRight;
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-mist-300 transition-colors hover:bg-white/5 hover:text-mist-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/70 sm:h-9 sm:w-9"
      aria-label={dir === "prev" ? "Previous month" : "Next month"}
      {...bind}
    >
      <Icon ref={ref} size={16} className="flex" aria-hidden />
    </button>
  );
}

function LegendItem({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <li className="inline-flex items-center gap-1.5">
      {children}
      {label}
    </li>
  );
}

function isTaskOverdue(ev: CalendarEvent, today: string): boolean {
  if (ev.kind !== "task" || ev.done) return false;
  if (ev.taskStatus === "ongoing") return false;
  return ev.date < today;
}

function isWeekendIso(iso: string): boolean {
  const day = new Date(`${iso}T12:00:00`).getDay();
  return day === 0 || day === 6;
}

function eventChipLabel(ev: CalendarEvent): string {
  const note = ev.note.replace(/\s+/g, " ").trim();
  if (
    (ev.kind === "task" || ev.kind === "follow_up" || ev.kind === "note") &&
    note
  ) {
    return note;
  }
  if (note && note.length <= 42) return note;
  return ev.company;
}

const COUNT_KINDS = ["follow_up", "phone", "email"] as const;

const COUNT_WORD: Record<(typeof COUNT_KINDS)[number], [string, string]> = {
  follow_up: ["follow-up", "follow-ups"],
  phone: ["call", "calls"],
  email: ["email", "emails"],
};

function DayCountMarks({ counts }: { counts: Record<FollowUpKind, number> }) {
  const shown = COUNT_KINDS.filter((k) => counts[k] > 0);
  if (shown.length === 0) return null;
  return (
    <span className="inline-flex shrink-0 flex-col items-end gap-px sm:flex-row sm:items-center sm:gap-1">
      {shown.map((k) => {
        const n = counts[k];
        const word = n === 1 ? COUNT_WORD[k][0] : COUNT_WORD[k][1];
        return (
          <span
            key={k}
            className="inline-flex items-center gap-0.5 text-mist-200"
            title={`${n} ${word}`}
          >
            <DayKindMark kind={k} />
            <span className="text-[10px] font-medium tabular-nums leading-none">
              {n}
            </span>
          </span>
        );
      })}
    </span>
  );
}

/** Solid red flag chip for highlighted (post-sale) follow-up tasks. */
function FlagMark() {
  return (
    <svg
      viewBox="0 0 16 16"
      className="h-3 w-3 shrink-0"
      fill="currentColor"
      aria-hidden
    >
      <path d="M3 1.5a.75.75 0 0 1 .75.75V3h8.69a.5.5 0 0 1 .4.8L11.25 6l1.59 2.2a.5.5 0 0 1-.4.8H3.75v5.25a.75.75 0 0 1-1.5 0V2.25A.75.75 0 0 1 3 1.5Z" />
    </svg>
  );
}

/** Icon + count chips for narrow cells; tooltip lists every item. */
function DayCompactList({ events, today }: { events: CalendarEvent[]; today: string }) {
  const lines = events.filter((ev) => ev.kind === "note" || ev.kind === "task");
  if (lines.length === 0) return null;
  const alerts = lines.filter((ev) => !!ev.highlight && !ev.done);
  const others = lines.filter((ev) => !(ev.highlight && !ev.done));
  const overdue = others.some((ev) => isTaskOverdue(ev, today));
  const tip = (list: CalendarEvent[]) =>
    list
      .map((ev) => {
        const label = eventChipLabel(ev);
        return `• ${label}${ev.company && !label.includes(ev.company) ? ` · ${ev.company}` : ""}`;
      })
      .join("\n");
  return (
    <span className="mt-1 flex min-w-0 flex-wrap items-center gap-1 @[7rem]:hidden">
      {alerts.length > 0 ? (
        <span
          title={`${alerts.length} seguimiento${alerts.length === 1 ? "" : "s"}\n${tip(alerts)}`}
          aria-label={`${alerts.length} follow-up${alerts.length === 1 ? "" : "s"}`}
          className="cal-chip-alert inline-flex items-center gap-0.5 rounded-md px-1 py-0.5 text-[11px] font-semibold tabular-nums leading-none"
        >
          <FlagMark />
          {alerts.length}
        </span>
      ) : null}
      {others.length > 0 ? (
        <span
          title={`${others.length} item${others.length === 1 ? "" : "s"}\n${tip(others)}`}
          aria-label={`${others.length} other item${others.length === 1 ? "" : "s"}`}
          className={`inline-flex items-center gap-0.5 rounded-md px-1 py-0.5 text-[11px] font-medium tabular-nums leading-none ${
            overdue ? "cal-chip-overdue" : KIND_CHIP[others[0].kind]
          }`}
        >
          <KindMark kind={others[0].kind} />
          {others.length}
        </span>
      ) : null}
    </span>
  );
}

/** Chips shown in a day cell before collapsing into "+N more". */
const CELL_MAX_LINES = 2;

function DayTextList({
  events,
  today,
}: {
  events: CalendarEvent[];
  today: string;
}) {
  const lines = events
    .filter((ev) => ev.kind === "note" || ev.kind === "task")
    // Highlighted follow-ups first so the red flags never hide behind "+N".
    .sort((a, b) => Number(!!b.highlight && !b.done) - Number(!!a.highlight && !a.done));
  if (lines.length === 0) return null;
  // Chips per cell scale with viewport height so nothing clips on laptops:
  // 1 chip on short screens, 2 from 780px tall, 3 from 960px tall.
  const TIER_CHIP = ["flex", "hidden [@media(min-height:780px)]:flex", "hidden [@media(min-height:960px)]:flex"];
  const TIER_MORE = [
    "inline [@media(min-height:780px)]:hidden",
    "hidden [@media(min-height:780px)]:inline [@media(min-height:960px)]:hidden",
    "hidden [@media(min-height:960px)]:inline",
  ];
  const shown = lines.slice(0, CELL_MAX_LINES + 1);
  return (
    <span className="mt-1 flex min-h-0 w-full min-w-0 flex-1 flex-col justify-start gap-0.5 overflow-hidden lg:gap-1">
      {shown.map((ev, i) => {
        const alert = !!ev.highlight && !ev.done;
        const overdue = !alert && isTaskOverdue(ev, today);
        const done = ev.kind === "task" && ev.done;
        const label = eventChipLabel(ev);
        return (
          <span
            key={`${ev.source}-${ev.id}`}
            title={`${label}${ev.company && !label.includes(ev.company) ? ` · ${ev.company}` : ""} — ${formatNoteDate(ev.date)}`}
            className={`min-h-[1.35rem] min-w-0 shrink-0 items-center gap-1 rounded-md px-1 py-0.5 text-left lg:min-h-[1.5rem] lg:px-1.5 ${TIER_CHIP[i]} ${
              alert ? "cal-chip-alert" : overdue ? "cal-chip-overdue" : KIND_CHIP[ev.kind]
            } ${done ? "opacity-55" : ""}`}
          >
            {alert ? <FlagMark /> : <KindMark kind={ev.kind} />}
            <span
              className={`min-w-0 flex-1 truncate text-[10px] leading-tight lg:text-[11px] xl:text-xs ${
                alert ? "font-semibold" : "font-medium"
              } ${done ? "line-through" : ""}`}
            >
              {label}
            </span>
          </span>
        );
      })}
      {lines.length > 1 ? (
        <span className="shrink-0 px-1 text-[10px] font-medium leading-tight text-mist-400 lg:text-[11px]">
          {TIER_MORE.map((cls, i) =>
            lines.length - (i + 1) > 0 ? (
              <span key={i} className={cls}>
                +{lines.length - (i + 1)} more
              </span>
            ) : null,
          )}
        </span>
      ) : null}
    </span>
  );
}

export function CalendarView({
  leads,
  contacts = [],
  tasks = [],
  onOpenEvent,
  onToggleFollowUp,
  onToggleTask,
}: {
  leads: LeadWithOutreach[];
  contacts?: Contact[];
  tasks?: Task[];
  onOpenEvent: (ev: CalendarEvent) => void;
  onToggleFollowUp?: (ev: CalendarEvent, done: boolean) => void;
  onToggleTask?: (ev: CalendarEvent, done: boolean) => void;
}) {
  const today = todayIsoDate();
  const now = new Date();
  const [cursor, setCursor] = useState({
    year: now.getFullYear(),
    month: now.getMonth(),
  });
  const [selected, setSelected] = useState(today);
  const [calView, setCalView] = useState<"agenda" | "month">("month");
  useEffect(() => {
    if (window.matchMedia("(max-width: 639px)").matches) {
      setCalView("agenda");
    }
  }, []);

  const events = useMemo(() => {
    const leadLabels = new Map(leads.map((l) => [l.id, l.company]));
    const contactLabels = new Map(contacts.map((c) => [c.id, c.name]));
    const mirrored = new Set(
      tasks.map((t) => t.journalFollowUpId).filter((id): id is string => !!id),
    );
    return [
      ...calendarEventsFromLeads(leads),
      ...calendarEventsFromContacts(contacts),
      ...calendarEventsFromTasks(tasks, leadLabels, contactLabels, mirrored),
      ...calendarEventsFromLegacyJournalTasks(leads, contacts, mirrored),
      ...calendarEventsFromUsageCharges(leads, today),
    ];
  }, [leads, contacts, tasks, today]);
  const byDate = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const ev of events) {
      const list = map.get(ev.date) ?? [];
      list.push(ev);
      map.set(ev.date, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => {
        const order: Record<FollowUpKind, number> = {
          follow_up: 0,
          task: 1,
          note: 2,
          phone: 3,
          email: 4,
        };
        const d = order[a.kind] - order[b.kind];
        if (d !== 0) return d;
        return a.company.localeCompare(b.company);
      });
    }
    return map;
  }, [events]);

  const cells = useMemo(() => {
    const { year, month } = cursor;
    const first = new Date(year, month, 1);
    const days = new Date(year, month + 1, 0).getDate();
    const pad = mondayOffset(first.getDay());
    const out: { iso: string; inMonth: boolean; day: number }[] = [];
    const prevDays = new Date(year, month, 0).getDate();
    for (let i = pad; i > 0; i--) {
      const day = prevDays - i + 1;
      const prev = month === 0 ? { year: year - 1, month: 11 } : { year, month: month - 1 };
      out.push({
        iso: isoFromParts(prev.year, prev.month, day),
        inMonth: false,
        day,
      });
    }
    for (let day = 1; day <= days; day++) {
      out.push({ iso: isoFromParts(year, month, day), inMonth: true, day });
    }
    while (out.length % 7 !== 0) {
      const extra = out.length - pad - days + 1;
      const next =
        month === 11 ? { year: year + 1, month: 0 } : { year, month: month + 1 };
      out.push({
        iso: isoFromParts(next.year, next.month, extra),
        inMonth: false,
        day: extra,
      });
    }
    return out;
  }, [cursor]);

  const dayEvents = byDate.get(selected) ?? [];
  const followUps = dayEvents.filter((e) => e.kind === "follow_up");
  const taskEvents = dayEvents.filter((e) => e.kind === "task");
  const noteEvents = dayEvents.filter((e) => e.kind === "note");
  const emails = dayEvents.filter((e) => e.kind === "email");
  const calls = dayEvents.filter((e) => e.kind === "phone");
  const weekRows = cells.length / 7;

  const shiftMonth = (delta: number) => {
    setCursor((c) => {
      const d = new Date(c.year, c.month + delta, 1);
      const next = { year: d.getFullYear(), month: d.getMonth() };
      const nextToday = isoFromParts(now.getFullYear(), now.getMonth(), now.getDate());
      const inThis =
        next.year === now.getFullYear() && next.month === now.getMonth();
      setSelected(
        inThis
          ? nextToday
          : isoFromParts(next.year, next.month, 1),
      );
      return next;
    });
  };

  const goToday = () => {
    setCursor({ year: now.getFullYear(), month: now.getMonth() });
    setSelected(today);
  };

  const jumpTo = (year: number, month: number) => {
    setCursor({ year, month });
    const inThis = year === now.getFullYear() && month === now.getMonth();
    setSelected(
      inThis ? today : isoFromParts(year, month, 1),
    );
  };

  const thisYear = now.getFullYear();
  const years = useMemo(() => {
    const base = yearOptions(thisYear);
    if (base.some((y) => y.value === String(cursor.year))) return base;
    return [...base, { value: String(cursor.year), label: String(cursor.year) }]
      .sort((a, b) => Number(a.value) - Number(b.value));
  }, [cursor.year, thisYear]);

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto sm:gap-4 lg:flex-row lg:items-stretch lg:overflow-hidden">
      <section className="studio-surface flex w-full min-w-0 shrink-0 flex-col p-3 sm:p-5 lg:min-h-0 lg:flex-1 lg:overflow-hidden">
        <div className="mb-2 flex shrink-0 flex-col gap-2 sm:mb-3">
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1">
            <div className="flex justify-start">
              <button
                type="button"
                onClick={goToday}
                className="inline-flex min-h-11 shrink-0 items-center rounded-full border border-stroke px-3 py-1.5 text-xs font-medium text-mist-300 transition-colors hover:border-aurora-400/40 hover:text-mist-100 sm:hidden"
              >
                Today
              </button>
            </div>
            <div className="flex min-w-0 items-center justify-center gap-0.5 sm:gap-1">
              <MonthChevron dir="prev" onClick={() => shiftMonth(-1)} />
              <div className="flex min-w-0 items-center gap-0.5">
                <GlassMenu
                  label={new Date(cursor.year, cursor.month, 1).toLocaleString(
                    "en-GB",
                    { month: "short" },
                  )}
                  ariaLabel="Month"
                  options={MONTH_OPTIONS}
                  value={String(cursor.month)}
                  onChange={(v) => jumpTo(cursor.year, Number(v))}
                />
                <GlassMenu
                  label={String(cursor.year)}
                  ariaLabel="Year"
                  options={years}
                  value={String(cursor.year)}
                  onChange={(v) => jumpTo(Number(v), cursor.month)}
                />
              </div>
              <MonthChevron dir="next" onClick={() => shiftMonth(1)} />
            </div>
            <div className="hidden justify-end sm:flex">
              <button
                type="button"
                onClick={goToday}
                className="inline-flex min-h-11 shrink-0 items-center rounded-full border border-stroke px-3 py-1.5 text-xs font-medium text-mist-300 transition-colors hover:border-aurora-400/40 hover:text-mist-100 sm:min-h-8"
              >
                Today
              </button>
            </div>
          </div>
          <div className="inline-flex self-center rounded-full border border-stroke p-0.5 sm:hidden">
            <button
              type="button"
              onClick={() => setCalView("agenda")}
              className={`min-h-11 rounded-full px-4 text-xs font-medium ${
                calView === "agenda" ? "bg-aurora-400 text-on-accent" : "text-mist-300"
              }`}
            >
              Agenda
            </button>
            <button
              type="button"
              onClick={() => setCalView("month")}
              className={`min-h-11 rounded-full px-4 text-xs font-medium ${
                calView === "month" ? "bg-aurora-400 text-on-accent" : "text-mist-300"
              }`}
            >
              Month
            </button>
          </div>
        </div>

        {calView === "agenda" ? (
          <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto sm:hidden">
            {Array.from(byDate.entries())
              .filter(([iso]) => iso.startsWith(`${cursor.year}-${String(cursor.month + 1).padStart(2, "0")}`))
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([iso, dayEvs]) => (
                <li key={iso}>
                  <button
                    type="button"
                    onClick={() => setSelected(iso)}
                    className={`flex min-h-11 w-full flex-col rounded-xl border px-3 py-2 text-left ${
                      selected === iso
                        ? "border-aurora-400/50 bg-aurora-400/10"
                        : "border-stroke"
                    }`}
                  >
                    <span className="text-sm font-medium text-mist-100">
                      {formatNoteDate(iso)}
                    </span>
                    <span className="text-xs text-mist-400">
                      {dayEvs.length} item{dayEvs.length === 1 ? "" : "s"}
                    </span>
                  </button>
                </li>
              ))}
            {Array.from(byDate.keys()).filter((iso) =>
              iso.startsWith(`${cursor.year}-${String(cursor.month + 1).padStart(2, "0")}`),
            ).length === 0 ? (
              <li className="px-1 py-6 text-center text-sm text-mist-400">
                Nothing scheduled this month.
              </li>
            ) : null}
          </ul>
        ) : null}
        <div className={`flex min-h-0 flex-col lg:min-h-0 lg:flex-1 ${calView === "agenda" ? "hidden sm:flex" : ""}`}>
          <div
            role="grid"
            aria-label={`Calendar for ${monthLabel(cursor.year, cursor.month)}`}
            className="grid min-w-0 grid-cols-7 gap-px [--cal-row-min:4.75rem] sm:gap-1 lg:min-h-0 lg:flex-1 lg:[--cal-row-min:3.25rem]"
            style={{
              gridTemplateRows: `auto repeat(${weekRows}, minmax(var(--cal-row-min), 1fr))`,
            }}
          >
            {WEEKDAYS.map((d) => (
              <div
                key={d}
                role="columnheader"
                className="min-w-0 px-0.5 py-1 text-center text-[11px] font-medium uppercase tracking-wider text-mist-500 sm:px-1"
              >
                  <span className="sm:hidden">{d[0]}</span>
                  <span className="hidden sm:inline">{d}</span>
              </div>
            ))}
            {cells.map((cell) => {
              const dayEvs = byDate.get(cell.iso) ?? [];
              const missed = missedCallCount(dayEvs);
              const isToday = cell.iso === today;
              const isSelected = cell.iso === selected;
              const weekend = isWeekendIso(cell.iso);
              const hasEvents = dayEvs.length > 0;
              const pending = dayEvs.filter(
                (e) => e.kind === "follow_up" && !e.done,
              ).length;
              const overdue = dayEvs.some(
                (e) =>
                  (e.kind === "follow_up" &&
                    isOverdueFollowUp(e.date, e.done, today)) ||
                  isTaskOverdue(e, today),
              );
              const summary = dayEvs.length
                ? `${dayEvs.length} item${dayEvs.length === 1 ? "" : "s"}`
                : "no items";
              return (
                <button
                  key={cell.iso}
                  type="button"
                  role="gridcell"
                  aria-selected={isSelected}
                  aria-current={isToday ? "date" : undefined}
                  aria-label={`${formatNoteDate(cell.iso)}, ${summary}${
                    overdue ? ", overdue follow-up" : ""
                  }${missed ? `, ${missed} missed call${missed === 1 ? "" : "s"}` : ""}`}
                  onClick={() => setSelected(cell.iso)}
                  className={`@container flex min-h-[4.75rem] min-w-0 flex-col items-stretch overflow-hidden rounded-md px-1 py-1 text-left transition-colors sm:min-h-[6.5rem] sm:rounded-xl sm:px-1.5 sm:py-1.5 md:min-h-[7.25rem] lg:h-full lg:min-h-0 lg:py-1 ${
                    isSelected
                      ? overdue
                        ? "bg-rose-400/20 ring-2 ring-rose-400/70"
                        : isToday
                          ? "bg-aurora-400/20 ring-2 ring-aurora-400/80"
                          : "bg-white/[0.08] ring-2 ring-aurora-400/45"
                      : overdue
                        ? "bg-rose-400/15 ring-1 ring-rose-400/50"
                        : isToday
                          ? "bg-aurora-400/12 ring-2 ring-aurora-400/55"
                          : hasEvents
                            ? "bg-white/[0.045] hover:bg-white/[0.07]"
                            : weekend && cell.inMonth
                              ? "bg-ink-950/45 hover:bg-white/[0.04]"
                              : "hover:bg-white/[0.04]"
                  } ${cell.inMonth ? "" : "opacity-40"}`}
                >
                  <span className="flex w-full items-start justify-between gap-0.5">
                    <span
                      className={`inline-flex h-6 w-6 shrink-0 items-center justify-center text-xs tabular-nums sm:h-7 sm:w-7 sm:text-sm ${
                        isToday
                          ? "rounded-full bg-aurora-400 font-semibold text-on-accent"
                          : isSelected
                            ? "rounded-full bg-white/10 font-semibold text-mist-100"
                            : weekend
                              ? "text-mist-400"
                              : "text-mist-200"
                      }`}
                    >
                      {cell.day}
                    </span>
                    <DayCountMarks counts={kindCounts(dayEvs)} />
                  </span>
                  {/* Cell width decides: text chips when ≥7rem (112px) wide, icon+count otherwise. */}
                  <span className="hidden min-h-0 flex-1 flex-col @[7rem]:flex">
                    <DayTextList events={dayEvs} today={today} />
                  </span>
                  <DayCompactList events={dayEvs} today={today} />
                  {pending > 0 ? (
                    <span className="sr-only">
                      {pending} open follow-up{pending === 1 ? "" : "s"}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>

        <ul className="mt-2 flex shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-1.5 text-[11px] text-mist-400 sm:mt-3 sm:gap-x-4 sm:gap-y-2">
          <LegendItem label="Follow up">
            <CalendarDaysIcon size={14} className="flex text-violet-300" aria-hidden />
          </LegendItem>
          <LegendItem label="Tasks">
            <CheckIcon className="h-3.5 w-3.5 text-aurora-300" aria-hidden />
          </LegendItem>
          <LegendItem label="Notes">
            <span className="h-2.5 w-2.5 rounded-full bg-amber-400" aria-hidden />
          </LegendItem>
          <LegendItem label="Email sent">
            <MailCheckIcon size={14} className="flex text-aurora-400" aria-hidden />
          </LegendItem>
          <LegendItem label="Phone call">
            <AnimatedPhoneIcon size={14} className="flex text-sky-400" aria-hidden />
          </LegendItem>
          <LegendItem label="Today">
            <span
              className="h-4 w-4 rounded-full bg-aurora-400"
              aria-hidden
            />
          </LegendItem>
          <LegendItem label="Post-sale">
            <span className="cal-chip-alert inline-flex h-3.5 w-3.5 items-center justify-center rounded-sm" aria-hidden>
              <FlagMark />
            </span>
          </LegendItem>
          <LegendItem label="Overdue">
            <span
              className="h-3.5 w-3.5 rounded-sm bg-rose-400/20 ring-1 ring-rose-400/50"
              aria-hidden
            />
          </LegendItem>
        </ul>
      </section>

      <aside className="studio-surface flex min-h-0 w-full shrink-0 flex-col self-stretch p-3 sm:p-5 lg:w-[min(19rem,32%)] lg:min-w-[15rem] lg:max-w-sm xl:w-[min(22rem,34%)] lg:overflow-hidden">
        <p className="text-[11px] uppercase tracking-wider text-mist-500">
          {selected === today ? "Today" : formatNoteDate(selected)}
        </p>
        <h3 className="mt-1 font-display text-lg font-semibold text-mist-100">
          {dayEvents.length === 0
            ? "Nothing logged"
            : `${dayEvents.length} on this day`}
        </h3>
        <div className="mt-4 min-h-0 flex-1 space-y-4 overflow-y-auto">
          {dayEvents.length === 0 ? (
            <p className="text-sm leading-relaxed text-mist-400">
              Add a dated follow-up in a lead or collaborator’s notes, send an email,
              or log a phone call — they show up here.
            </p>
          ) : (
            <>
              <DayGroup
                title="Follow-ups"
                kind="follow_up"
                events={followUps}
                onOpenEvent={onOpenEvent}
                onToggleFollowUp={onToggleFollowUp}
              />
              <DayGroup
                title="Tasks"
                kind="task"
                events={taskEvents}
                onOpenEvent={onOpenEvent}
                onToggleTask={onToggleTask}
              />
              <DayGroup
                title="Notes"
                kind="note"
                events={noteEvents}
                onOpenEvent={onOpenEvent}
              />
              <DayGroup
                title="Emails sent"
                kind="email"
                events={emails}
                onOpenEvent={onOpenEvent}
              />
              <DayGroup
                title="Phone calls"
                kind="phone"
                events={calls}
                onOpenEvent={onOpenEvent}
              />
            </>
          )}
        </div>
      </aside>
    </div>
  );
}

function GroupTitle({
  title,
  kind,
  count,
  missed = 0,
}: {
  title: string;
  kind: FollowUpKind;
  count: number;
  missed?: number;
}) {
  const color =
    kind === "email"
      ? "text-aurora-400"
      : kind === "phone"
        ? "text-sky-400"
        : kind === "task"
          ? "text-aurora-300"
          : kind === "note"
            ? "text-amber-200"
            : "text-violet-300";
  return (
    <h4 className="kicker mb-2 inline-flex items-center gap-1.5">
      {kind === "email" ? (
        <MailCheckIcon size={14} className={`flex ${color}`} aria-hidden />
      ) : kind === "phone" ? (
        missed > 0 ? (
          <PhoneMissedIcon size={14} className={`flex ${color}`} aria-hidden />
        ) : (
          <AnimatedPhoneIcon size={14} className={`flex ${color}`} aria-hidden />
        )
      ) : kind === "task" ? (
        <CheckIcon className={`h-3.5 w-3.5 ${color}`} aria-hidden />
      ) : kind === "note" ? (
        <span className={`h-2.5 w-2.5 rounded-full ${KIND_DOT.note}`} aria-hidden />
      ) : (
        <CalendarDaysIcon size={14} className={`flex ${color}`} aria-hidden />
      )}
      {title}
      <span className="tabular-nums text-mist-300">{count}</span>
      {kind === "phone" && missed > 0 ? (
        <span className="font-normal normal-case tracking-normal text-mist-500">
          · {missed} missed
        </span>
      ) : null}
    </h4>
  );
}

function DayGroup({
  title,
  kind,
  events,
  onOpenEvent,
  onToggleFollowUp,
  onToggleTask,
}: {
  title: string;
  kind: FollowUpKind;
  events: CalendarEvent[];
  onOpenEvent: (ev: CalendarEvent) => void;
  onToggleFollowUp?: (ev: CalendarEvent, done: boolean) => void;
  onToggleTask?: (ev: CalendarEvent, done: boolean) => void;
}) {
  if (events.length === 0) return null;
  const missed = missedCallCount(events);
  return (
    <section>
      <GroupTitle title={title} kind={kind} count={events.length} missed={missed} />
      <ul className="space-y-2">
        {events.map((ev) => {
          const isMissed = ev.kind === "phone" && isMissedCallNote(ev.note);
          const overdue =
            (ev.kind === "follow_up" && isOverdueFollowUp(ev.date, ev.done)) ||
            isTaskOverdue(ev, todayIsoDate()) ||
            (!!ev.highlight && !ev.done);
          return (
          <li key={`${ev.source}-${ev.contactId ?? ev.leadId}-${ev.id}`}>
            <div
              className={`flex items-start gap-2 rounded-xl border p-2.5 ${
                ev.highlight && !ev.done
                  ? "cal-row-alert"
                  : overdue
                  ? "border-rose-400/40 bg-rose-400/10"
                  : "border-white/5 bg-ink-950/40"
              }`}
            >
              {onToggleTask && ev.kind === "task" ? (
                  <button
                    type="button"
                    onClick={() => onToggleTask(ev, !ev.done)}
                    aria-pressed={ev.done}
                    aria-label={
                      ev.done
                          ? "Reopen task"
                          : "Complete task"
                    }
                    title={
                      ev.done
                          ? "Reopen task"
                          : "Complete task"
                    }
                    className={`mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border transition-colors disabled:opacity-50 ${
                      ev.done
                        ? "border-aurora-400/40 bg-aurora-400/20 text-aurora-200"
                        : "border-aurora-400/40 text-aurora-300 hover:border-aurora-400/70 hover:text-aurora-200"
                    }`}
                  >
                    {ev.done ? <CheckIcon className="h-3 w-3" /> : null}
                  </button>
              ) : onToggleFollowUp && ev.kind === "follow_up" ? (
                  <button
                    type="button"
                    onClick={() => onToggleFollowUp(ev, !ev.done)}
                    aria-pressed={ev.done}
                    aria-label={
                      ev.done
                          ? "Mark follow-up not done"
                          : "Mark follow-up done"
                    }
                    title={
                      ev.done
                          ? "Mark follow-up not done"
                          : "Mark follow-up done"
                    }
                    className={`mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border transition-colors disabled:opacity-50 ${
                      ev.done
                        ? "border-aurora-400/40 bg-aurora-400/20 text-aurora-200"
                        : "border-violet-400/40 text-violet-300 hover:border-violet-400/70 hover:text-violet-200"
                    }`}
                  >
                    {ev.done ? <CheckIcon className="h-3 w-3" /> : null}
                  </button>
              ) : (
                <span
                  className={`mt-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md ${
                    isMissed ? "bg-white/10 text-mist-400" : KIND_CHIP[ev.kind]
                  }`}
                  title={isMissed ? "Missed call" : followUpKindLabel(ev.kind)}
                >
                  {isMissed ? (
                    <PhoneMissedIcon size={14} className="flex" aria-hidden />
                  ) : (
                    <KindMark kind={ev.kind} />
                  )}
                </span>
              )}
              <button
                type="button"
                onClick={() => onOpenEvent(ev)}
                className="min-w-0 flex-1 text-left"
              >
                <p className="flex min-w-0 items-baseline gap-1.5">
                  <span
                    className={`truncate text-sm font-medium ${
                      (ev.kind === "follow_up" || ev.kind === "task") && ev.done
                        ? "text-mist-400 line-through"
                        : "text-mist-100"
                    }`}
                  >
                    {ev.company}
                  </span>
                </p>
                <p className="mt-0.5 line-clamp-2 text-xs leading-snug text-mist-400">
                  {ev.note || followUpKindLabel(ev.kind)}
                </p>
              </button>
            </div>
          </li>
          );
        })}
      </ul>
    </section>
  );
}

