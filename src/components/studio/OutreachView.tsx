"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ContactMethod, LeadWithOutreach } from "@/lib/types";
import { loadWarmupProfile, warmupStatus } from "@/lib/email/warmup";
import { parseRecipientEmail } from "@/lib/email/address";
import { outreachSubjectIssue } from "@/lib/outreach/subject-guard";
import {
  langBadge,
  outreachLangEvidenceForLead,
  outreachLangMismatchIssue,
  type LangRouting,
} from "@/lib/outreach/locale";
import { Spinner } from "@/components/ui";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  MailIcon,
  PencilIcon,
  PhoneIcon,
  SendIcon,
  TrashIcon,
} from "@/components/icons";
import { Bone, useStableDuringLoad } from "./skeletons";
import { isOutreachReadyStatus } from "@/lib/lead-lanes";
import { PitchEditor } from "./PitchEditor";
import { BulkLockable, useBoardLockUi } from "./board-lock";
import { displayWebsite, isUsableWebsite } from "@/lib/website";
import { VirtualColumnList } from "./virtual-list";
import { FromSenderPill } from "./FromSenderPill";
import { TypeFilterMenu } from "./TypeFilterMenu";
import { Modal } from "@/components/ui/Modal";

type OutreachBucket = "review" | "ready" | "contacted";
/** Send-list contact-channel filter. */
type ReadyChannelFilter = "all" | "email" | "phone";
/** Send-list language filter. */
type LangFilter = "all" | "es" | "en" | "fr" | "mismatch";

function leadLangMeta(
  lead: LeadWithOutreach,
  routing: LangRouting,
): { lang: "en" | "es" | "fr" | "it" | "de" | "pt" | "pl"; confident: boolean; mismatch: string | null } {
  const expected = outreachLangEvidenceForLead(lead, routing);
  const mismatch = lead.outreach
    ? outreachLangMismatchIssue(
        { subject: lead.outreach.subject, body: lead.outreach.body },
        lead,
        { routing },
      )
    : null;
  return { lang: expected.lang, confident: expected.confident, mismatch };
}

function leadEmail(lead: LeadWithOutreach): string | null {
  const fromLead = lead.emails.find((e) => e.trim())?.trim() ?? null;
  // Bounced recipient is dead — don't treat leftover outreach.toEmail as live.
  if (lead.outreach?.deliveryStatus === "bounced") return fromLead;
  const raw = lead.outreach?.toEmail ?? fromLead;
  const t = raw?.trim();
  return t || null;
}

function leadPhone(lead: LeadWithOutreach): string | null {
  const t = lead.phones[0]?.trim();
  return t || null;
}

/**
 * Outreach "Contacted" = email already sent / email channel logged, or a
 * terminal CRM stage. Phone / form / Instagram alone must NOT pull an email
 * lead out of Contact Draft / Ready — they can still draft & send.
 */
function isContacted(lead: LeadWithOutreach): boolean {
  const methods = lead.contactMethods ?? [];
  const stage = lead.crmStage;
  const email = leadEmail(lead);
  const nonEmailReach =
    methods.includes("phone") ||
    methods.includes("contact_form") ||
    methods.includes("instagram") ||
    methods.includes("whatsapp") ||
    methods.includes("organic");
  const emailed =
    lead.outreach?.status === "sent" || methods.includes("email");

  // A bounce is not email contact — allow re-draft when a new address exists
  // unless the pipeline is already past outreach (conversation / closed).
  if (lead.outreach?.deliveryStatus === "bounced" && !emailed) {
    if (email) {
      return (
        stage === "in_conversation" ||
        stage === "closed" ||
        stage === "not_interested"
      );
    }
    // No usable email left: non-email reach (or nothing) → Contacted / hide.
    return (
      nonEmailReach ||
      stage === "in_conversation" ||
      stage === "closed" ||
      stage === "not_interested" ||
      stage === "contacted"
    );
  }

  if (emailed) return true;

  // Non-email contact with an email on file → stay in draft/send queue.
  if (nonEmailReach && email) {
    return (
      stage === "in_conversation" ||
      stage === "closed" ||
      stage === "not_interested"
    );
  }

  // Phone-only logged contact (no email) → Contacted column.
  if (nonEmailReach) return true;

  return (
    stage === "contacted" ||
    stage === "in_conversation" ||
    stage === "closed" ||
    stage === "not_interested"
  );
}

function bucketOf(lead: LeadWithOutreach): OutreachBucket | null {
  if (isContacted(lead)) return "contacted";
  const email = leadEmail(lead);
  const phone = leadPhone(lead);

  // Phone-only → Ready (call path; no email draft).
  if (!email && phone) return "ready";
  // No email and no phone → hide from Outreach queue.
  if (!email) return null;

  // Email leads: no draft → Contact Draft; saved draft → Ready (ADR 0029).
  // Use draft status directly — CRM "contacted" via phone/form/IG can still
  // sit in Ready when a draft exists.
  if (isOutreachReadyStatus(lead.outreach?.status)) return "ready";
  return "review";
}

/** Email lead in Contact Draft that still needs a first write (or after reject). */
export function needsOutreachDraft(lead: LeadWithOutreach): boolean {
  if (!leadEmail(lead)) return false;
  if (isContacted(lead)) return false;
  const s = lead.outreach?.status;
  return !s || s === "rejected";
}

/** Email lead with a draft that Re-draft all rewrites (Ready column). */
export function canRedraftOutreach(lead: LeadWithOutreach): boolean {
  if (!leadEmail(lead)) return false;
  if (isContacted(lead)) return false;
  const s = lead.outreach?.status;
  return s === "draft" || s === "approved" || s === "failed";
}

/** Company A–Z (stable). */
function byCompany(a: LeadWithOutreach, b: LeadWithOutreach): number {
  return a.company.localeCompare(b.company, undefined, { sensitivity: "base" });
}

function emptyCopy(
  leads: LeadWithOutreach[],
  channel: ReadyChannelFilter,
): string {
  if (channel === "phone") {
    return "No phone-only leads to call. Switch to All or Email.";
  }
  if (channel === "email") {
    return "No emails to send for this search or type.";
  }
  if (leads.length === 0) {
    return "Nothing to send for this search or type.";
  }
  return "Nothing to send.";
}

/** Undrafted emails first, then everyone else, each group by company. */
function byQueue(a: LeadWithOutreach, b: LeadWithOutreach): number {
  const rank = (lead: LeadWithOutreach) => (needsOutreachDraft(lead) ? 0 : 1);
  const diff = rank(a) - rank(b);
  if (diff !== 0) return diff;
  return byCompany(a, b);
}


type PoolCapacity = { cap: number; sent: number; remaining: number };

/** Today's mailbox-pool capacity for the board's outreach profile, if any. */
function usePoolCapacity(profileId: string | null): PoolCapacity | null {
  const [cap, setCap] = useState<PoolCapacity | null>(null);
  useEffect(() => {
    if (!profileId) {
      setCap(null);
      return;
    }
    let cancelled = false;
    fetch(`/api/mailboxes?profileId=${encodeURIComponent(profileId)}`, {
      cache: "no-store",
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { mailboxes?: unknown[]; capacity?: PoolCapacity } | null) => {
        if (cancelled) return;
        if (data?.mailboxes && data.mailboxes.length > 0 && data.capacity) {
          setCap(data.capacity);
        } else {
          setCap(null);
        }
      })
      .catch(() => {
        if (!cancelled) setCap(null);
      });
    return () => {
      cancelled = true;
    };
  }, [profileId]);
  return cap;
}

function poolDayHint(sent: number, cap: number, remaining: number): string {
  if (remaining <= 0) {
    return `${sent} sent today · mailbox pool at cap (${cap}/day)`;
  }
  return `${sent} sent today · ${remaining} of ${cap} left in the mailbox pool`;
}

function contactedDayHint(sentToday: number, softCap: number): string {
  if (sentToday >= softCap) {
    return `${sentToday} sent today · over ~${softCap}/day suggest`;
  }
  return `${sentToday} sent today · ~${softCap}/day suggest`;
}

/**
 * Uncontacted leads in a list on the left. The open lead’s facts and
 * draft (or call) sit on the right. An email with no draft yet stays in the
 * list, and the draft pane asks to write all of them. Previous / next are
 * centered on the top bar.
 * Send is the per-lead human gate (ADR 0029). A successful send leaves this view.
 */
export function OutreachView({
  leads,
  langRouting = "default",
  sendsToday = 0,
  warmupScopeId = null,
  boardName = null,
  typeFilter = "all",
  typeOptions = [],
  onTypeFilterChange,
  canSendEmail,
  busyIds = [],
  backfilling = false,
  loadedCount,
  totalCount,
  onOpenInfo,
  onEnsureDetail,
  onSaveDraft,
  onSend,
  onDraftAll,
  onMarkContacted,
  onLogCall,
  onDeleteLead,
}: {
  leads: LeadWithOutreach[];
  /** Board profile geography → language mapping (AKADEMO vs default). */
  langRouting?: LangRouting;
  /** Workspace DB count of emails sent from this board’s mailbox today. */
  sendsToday?: number;
  /** Board outreach profile (or board id) — mailbox age / ~N/day suggest. */
  warmupScopeId?: string | null;
  boardName?: string | null;
  typeFilter?: string;
  typeOptions?: string[];
  onTypeFilterChange?: (value: string) => void;
  canSendEmail: boolean;
  /** Lead / outreach ids currently drafting or sending (concurrent OK). */
  busyIds?: readonly string[];
  /** Large boards page in — the queue may gain rows until this finishes. */
  backfilling?: boolean;
  loadedCount?: number;
  totalCount?: number;
  onOpenInfo: (id: string) => void;
  /** Board list omits the email body — fetch it when this lead is on screen. */
  onEnsureDetail: (id: string) => void;
  onSaveDraft: (
    outreachId: string,
    patch: { subject: string; body: string; toEmail: string | null },
    opts?: { silent?: boolean },
  ) => Promise<void>;
  onSend: (outreachId: string) => Promise<boolean>;
  onDraftAll: (opts?: { redraft?: boolean }) => Promise<void>;
  onMarkContacted: (
    leadId: string,
    method: ContactMethod,
    opts?: { promptNote?: boolean; missed?: boolean },
  ) => Promise<void>;
  /** Phone-only: open the call log without leaving the queue yet. */
  onLogCall?: (leadId: string) => void;
  onDeleteLead: (leadId: string) => Promise<void> | void;
}) {
  const { bulkLocked: editLocked, hint: lockHint } = useBoardLockUi();
  const busySet = useMemo(() => new Set(busyIds), [busyIds]);
  const [readyChannel, setReadyChannel] = useState<ReadyChannelFilter>("all");
  const [langFilter, setLangFilter] = useState<LangFilter>("all");
  const [drafting, setDrafting] = useState<null | "remaining" | "redraft">(null);
  const [queueOpen, setQueueOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [headerOpen, setHeaderOpen] = useState(false);
  const skipReadyChannelPersist = useRef(true);
  const skipLangFilterPersist = useRef(true);
  const [focusId, setFocusId] = useState<string | null>(null);
  const pendingFocus = useRef<string | null>(null);
  const focusIdRef = useRef(focusId);
  focusIdRef.current = focusId;

  // Keep channel filter across tab switches / Settings (session only).
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem("hermes_outreach_ready_channel");
      if (raw === "email" || raw === "phone" || raw === "all") {
        setReadyChannel(raw);
      }
      const langRaw = sessionStorage.getItem("hermes_outreach_lang_filter");
      if (
        langRaw === "es" ||
        langRaw === "en" ||
        langRaw === "fr" ||
        langRaw === "mismatch" ||
        langRaw === "all"
      ) {
        setLangFilter(langRaw);
      }
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    if (skipReadyChannelPersist.current) {
      skipReadyChannelPersist.current = false;
      return;
    }
    try {
      sessionStorage.setItem("hermes_outreach_ready_channel", readyChannel);
    } catch {
      /* ignore */
    }
  }, [readyChannel]);

  useEffect(() => {
    if (skipLangFilterPersist.current) {
      skipLangFilterPersist.current = false;
      return;
    }
    try {
      sessionStorage.setItem("hermes_outreach_lang_filter", langFilter);
    } catch {
      /* ignore */
    }
  }, [langFilter]);

  const draftRemainingCount = useMemo(
    () => leads.filter(needsOutreachDraft).length,
    [leads],
  );
  const redraftAllAvailable = useMemo(
    () => leads.some(canRedraftOutreach),
    [leads],
  );

  const groupedReady = useMemo(() => {
    const ready: LeadWithOutreach[] = [];
    for (const lead of leads) {
      const bucket = bucketOf(lead);
      // Undrafted emails stay visible. Phone-only and drafted emails are ready.
      if (bucket === "ready" || bucket === "review") ready.push(lead);
    }
    const byChannel =
      readyChannel === "email"
        ? ready.filter((l) => Boolean(leadEmail(l)))
        : readyChannel === "phone"
          ? ready.filter((l) => !leadEmail(l) && Boolean(leadPhone(l)))
          : ready;
    if (langFilter === "all") return byChannel;
    return byChannel.filter((lead) => {
      const meta = leadLangMeta(lead, langRouting);
      if (langFilter === "mismatch") return Boolean(meta.mismatch);
      return meta.lang === langFilter;
    });
  }, [leads, readyChannel, langFilter, langRouting]);

  const rows = useStableDuringLoad(groupedReady, byQueue, backfilling);

  useEffect(() => {
    if (rows.length === 0) return;
    if (focusId && rows.some((row) => row.id === focusId)) {
      pendingFocus.current = null;
      return;
    }
    const pending = pendingFocus.current;
    pendingFocus.current = null;
    if (pending && rows.some((lead) => lead.id === pending)) {
      setFocusId(pending);
      return;
    }
    setFocusId(rows[0]!.id);
  }, [rows, focusId]);

  const index = Math.max(
    0,
    rows.findIndex((lead) => lead.id === focusId),
  );
  const lead = rows[index] ?? null;
  const leadId = lead?.id ?? null;

  useEffect(() => {
    if (leadId) onEnsureDetail(leadId);
  }, [leadId, onEnsureDetail]);

  const softCap = warmupStatus(loadWarmupProfile(warmupScopeId)).softCap;
  const poolCap = usePoolCapacity(warmupScopeId);
  const [poolUsedOffset, setPoolUsedOffset] = useState(0);
  useEffect(() => {
    setPoolUsedOffset(0);
  }, [warmupScopeId, poolCap?.cap, poolCap?.sent]);
  const poolView = poolCap
    ? {
        sent: poolCap.sent + poolUsedOffset,
        cap: poolCap.cap,
        remaining: Math.max(0, poolCap.remaining - poolUsedOffset),
      }
    : null;
  const overSoftCap = poolView
    ? poolView.remaining <= 0
    : sendsToday >= softCap;
  const draftBusy = drafting !== null || busySet.has("draft-all");

  const runDraft = async (mode: "remaining" | "redraft") => {
    if (editLocked || draftBusy) return;
    setDrafting(mode);
    try {
      await onDraftAll(mode === "redraft" ? { redraft: true } : undefined);
    } finally {
      setDrafting(null);
    }
  };

  const go = (delta: number) => {
    const next = rows[index + delta];
    if (next) setFocusId(next.id);
  };

  const [shortcutHint, setShortcutHint] = useState(false);
  useEffect(() => {
    const typing = (el: EventTarget | null) => {
      if (!(el instanceof HTMLElement)) return false;
      const tag = el.tagName;
      return (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        el.isContentEditable
      );
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (typing(e.target)) return;
      if (e.key === "Escape") {
        setShortcutHint(false);
        return;
      }
      if (e.key === "?" || (e.key === "/" && e.shiftKey)) {
        e.preventDefault();
        setShortcutHint((v) => !v);
        return;
      }
      if (e.key === "j") {
        e.preventDefault();
        go(1);
      } else if (e.key === "k") {
        e.preventDefault();
        go(-1);
      } else if (e.key === "e") {
        e.preventDefault();
        const editor = document.querySelector<HTMLElement>(
          "[data-outreach-editor] [contenteditable='true'], [data-outreach-editor] textarea",
        );
        editor?.focus();
      } else if (e.key === "x") {
        e.preventDefault();
        go(1);
      } else if (e.key === "a") {
        e.preventDefault();
        document.querySelector<HTMLButtonElement>("[data-outreach-send]")?.focus();
      } else if (e.key === "s") {
        e.preventDefault();
        const btn = document.querySelector<HTMLButtonElement>(
          "[data-outreach-send]",
        );
        btn?.focus();
        btn?.click();
      }
    };
    const onPointer = (e: MouseEvent) => {
      const t = e.target;
      if (!(t instanceof Node)) return;
      const dialog = document.querySelector("[aria-label='Outreach keyboard shortcuts']");
      const btn = document.querySelector("[aria-label='Keyboard shortcuts']");
      if (dialog?.contains(t) || btn?.contains(t)) return;
      setShortcutHint(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onPointer);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onPointer);
    };
  });

  const advanceAfterSend = (ok: boolean, sentLeadId: string) => {
    if (ok && poolView) setPoolUsedOffset((n) => n + 1);
    if (!ok) return;
    // The user opened another lead while this send was in flight. Stay there.
    if (focusIdRef.current !== sentLeadId) return;
    const nextId = rows[index + 1]?.id ?? rows[index - 1]?.id ?? null;
    pendingFocus.current = nextId;
    setFocusId(nextId);
  };

  return (
    <div className="relative flex h-full min-h-0 min-w-0 flex-col gap-3">
      <button
        type="button"
        onClick={() => setShortcutHint((v) => !v)}
        aria-expanded={shortcutHint}
        aria-label="Keyboard shortcuts"
        className="absolute right-0 top-0 z-10 inline-flex h-7 min-w-7 items-center justify-center rounded-full border border-white/10 px-2 text-[11px] text-mist-500 hover:text-mist-200"
      >
        ?
      </button>
      {shortcutHint ? (
        <div
          role="dialog"
          aria-label="Outreach keyboard shortcuts"
          className="absolute right-0 top-8 z-20 w-56 rounded-xl border border-white/10 bg-ink-900/95 p-3 text-xs text-mist-300 shadow-xl"
          onKeyDown={(e) => {
            if (e.key === "Escape") setShortcutHint(false);
          }}
        >
          <p className="mb-2 font-medium text-mist-100">Shortcuts</p>
          <ul className="space-y-1">
            <li><kbd className="text-aurora-300">j</kbd> / <kbd className="text-aurora-300">k</kbd> next / previous</li>
            <li><kbd className="text-aurora-300">e</kbd> focus editor</li>
            <li><kbd className="text-aurora-300">a</kbd> focus Send</li>
            <li><kbd className="text-aurora-300">s</kbd> send this lead</li>
            <li><kbd className="text-aurora-300">x</kbd> skip</li>
          </ul>
        </div>
      ) : null}
      <div className="grid shrink-0 grid-cols-1 items-center gap-2 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-nowrap items-center gap-2 overflow-x-auto justify-self-start [scrollbar-width:none] lg:block lg:overflow-visible">
        {onTypeFilterChange ? (
          <div className="shrink-0 lg:hidden">
            <TypeFilterMenu
              value={typeFilter}
              options={typeOptions}
              onChange={onTypeFilterChange}
            />
          </div>
        ) : null}
        <div
          className="inline-flex shrink-0 rounded-full border border-white/10 bg-ink-900/60 p-1"
          role="group"
          aria-label="Filter by contact channel"
        >
          {(
            [
              ["all", "All"],
              ["email", "Email"],
              ["phone", "Phone"],
            ] as const
          ).map(([id, label]) => {
            const active = readyChannel === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setReadyChannel(id)}
                aria-pressed={active}
                className={`min-h-8 rounded-full px-2.5 py-1 text-sm font-medium transition-colors sm:px-3 ${
                  active
                    ? "bg-aurora-400 text-on-accent"
                    : "text-mist-300 hover:text-mist-100"
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
        <div
          className="inline-flex shrink-0 flex-nowrap rounded-full border border-white/10 bg-ink-900/60 p-1 lg:mt-2"
          role="group"
          aria-label="Filter by language"
        >
          {(
            [
              ["all", "All"],
              ["es", "ES"],
              ["en", "EN"],
              ["fr", "FR"],
              ["mismatch", "Mismatch"],
            ] as const
          ).map(([id, label]) => {
            const active = langFilter === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setLangFilter(id)}
                aria-pressed={active}
                className={`min-h-8 rounded-full px-2.5 py-1 text-sm font-medium transition-colors sm:px-3 ${
                  active
                    ? id === "mismatch"
                      ? "bg-rose-400 text-on-accent"
                      : "bg-aurora-400 text-on-accent"
                    : "text-mist-300 hover:text-mist-100"
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
        </div>
        <div className="hidden justify-center lg:flex">
          {lead ? (
            <LeadPager
              index={index}
              total={rows.length}
              onPrev={() => go(-1)}
              onNext={() => go(1)}
            />
          ) : null}
        </div>
        <div className="hidden flex-wrap items-center justify-end gap-1.5 lg:flex lg:justify-self-end">
          {redraftAllAvailable ? (
            <BulkLockable>
              <button
                type="button"
                onClick={() => void runDraft("redraft")}
                disabled={editLocked || draftBusy}
                title={
                  editLocked
                    ? lockHint
                    : "Rewrite queued drafts and draft anything still remaining"
                }
                className="glass inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium text-mist-100 disabled:opacity-50"
              >
                {drafting === "redraft" ? (
                  <Spinner className="h-3.5 w-3.5" />
                ) : (
                  <PencilIcon className="h-3.5 w-3.5" />
                )}
                Re-draft all
              </button>
            </BulkLockable>
          ) : null}
          {draftRemainingCount > 0 ? (
            <BulkLockable>
              <button
                type="button"
                onClick={() => void runDraft("remaining")}
                disabled={editLocked || draftBusy}
                title={
                  editLocked
                    ? lockHint
                    : "Write a draft for every email that does not have one yet. Nothing sends until you click Send."
                }
                className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full bg-amber-400 px-3.5 text-sm font-medium text-on-accent disabled:opacity-50"
              >
                {drafting === "remaining" ? (
                  <Spinner className="h-3.5 w-3.5" />
                ) : null}
                Draft remaining ({draftRemainingCount})
              </button>
            </BulkLockable>
          ) : null}
        </div>
      </div>

      <p
        className={`hidden shrink-0 text-xs lg:block ${
          overSoftCap ? "text-amber-300/90" : "text-mist-500"
        }`}
        title={
          poolView
            ? "Hard daily cap for this profile’s mailbox pool (Settings → Sending → Mailbox pool). Sends are refused when every mailbox is at cap."
            : "Soft recommend for this board’s inbox (Settings → mailbox age). Warning only — not a hard block."
        }
      >
        {poolView
          ? poolDayHint(poolView.sent, poolView.cap, poolView.remaining)
          : contactedDayHint(sendsToday, softCap)}
      </p>

      {backfilling ? (
        <p
          className="shrink-0 text-[11px] text-mist-500"
          role="status"
          aria-live="polite"
        >
          Loading more
          {loadedCount != null ? (
            <>
              {" "}
              <span className="tabular-nums text-mist-300">
                {loadedCount}
                {totalCount != null ? `/${totalCount}` : ""}
              </span>
            </>
          ) : null}
          … top of the list first
        </p>
      ) : null}

      <section
        data-tour="outreach-queue"
        aria-label="Outreach review"
        className="flex min-h-0 flex-1 flex-col"
      >
        {rows.length === 0 || !lead ? (
          <div className="m-0 flex flex-1 items-center justify-center rounded-xl2 border border-dashed border-white/10 px-6 py-10 text-center">
            {draftRemainingCount > 0 && readyChannel !== "phone" && !backfilling ? (
              <DraftAllPrompt
                count={draftRemainingCount}
                drafting={drafting === "remaining" || draftBusy}
                onDraft={() => void runDraft("remaining")}
              />
            ) : (
              <p className="text-sm text-mist-300">
                {backfilling
                  ? "Loading the queue…"
                  : emptyCopy(leads, readyChannel)}
              </p>
            )}
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col gap-3 lg:flex-row">
            <div className="hidden min-h-0 lg:flex">
              <LeadQueue
                rows={rows}
                langRouting={langRouting}
                focusId={lead.id}
                activeIndex={index}
                onSelect={setFocusId}
                onDelete={(id) => {
                  if (id === focusId) {
                    const nextId =
                      rows[index + 1]?.id ?? rows[index - 1]?.id ?? null;
                    setFocusId(nextId);
                  }
                  void onDeleteLead(id);
                }}
              />
            </div>
            <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-hidden">
              <div className="flex shrink-0 items-center gap-2 lg:hidden">
                <LeadPager
                  index={index}
                  total={rows.length}
                  onPrev={() => go(-1)}
                  onNext={() => go(1)}
                  compact
                />
                <button
                  type="button"
                  onClick={() => setQueueOpen(true)}
                  className="inline-flex min-h-11 items-center rounded-full border border-stroke px-3 text-sm font-medium text-mist-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/70"
                >
                  Queue
                </button>
                {redraftAllAvailable ? (
                  <BulkLockable>
                    <button
                      type="button"
                      onClick={() => void runDraft("redraft")}
                      disabled={editLocked || draftBusy}
                      title={
                        editLocked
                          ? lockHint
                          : "Rewrite queued drafts and draft anything still remaining"
                      }
                      className="ml-auto inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-medium text-mist-100 disabled:opacity-50"
                    >
                      {drafting === "redraft" ? (
                        <Spinner className="h-3.5 w-3.5" />
                      ) : (
                        <PencilIcon className="h-3.5 w-3.5" />
                      )}
                      <span className="sr-only sm:not-sr-only">Re-draft all</span>
                    </button>
                  </BulkLockable>
                ) : null}
              </div>
              <div className="hidden shrink-0 flex-nowrap items-center gap-2 overflow-x-auto rounded-xl2 border border-stroke bg-ink-950/40 px-3 py-2 [scrollbar-width:none] lg:flex">
                {boardName ? (
                  <span className="hidden max-w-[9rem] truncate text-xs font-medium text-mist-200 xl:inline">
                    {boardName}
                  </span>
                ) : null}
                <span className="hidden lg:inline-flex">
                  <FromSenderPill profileId={warmupScopeId} pool={poolView} />
                </span>
                <span className="hidden min-w-0 truncate text-sm font-medium text-mist-100 lg:inline">
                  {lead.company}
                </span>
                <span className="shrink-0 text-xs tabular-nums text-mist-400 lg:ml-auto">
                  Fit {lead.fitScore}
                </span>
                <button
                  type="button"
                  onClick={() => setHistoryOpen(true)}
                  className="ml-auto inline-flex min-h-11 items-center rounded-full border border-stroke px-3 text-xs font-medium text-mist-200 hover:text-mist-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/70 sm:min-h-8 lg:ml-0"
                >
                  Lead history
                </button>
              </div>
              <div className="flex min-h-11 w-full items-center gap-2 rounded-xl border border-stroke px-3 lg:hidden">
                <button
                  type="button"
                  className="flex min-h-11 min-w-0 flex-1 items-center justify-between text-left"
                  onClick={() => setHeaderOpen((v) => !v)}
                  aria-expanded={headerOpen}
                >
                  <span className="min-w-0 truncate text-sm font-medium text-mist-100">
                    {lead.company}
                    {leadEmail(lead) ? ` · ${leadEmail(lead)}` : ""}
                  </span>
                  <span className="ml-2 shrink-0 text-xs text-mist-500">
                    {headerOpen ? "Hide" : "Details"}
                  </span>
                </button>
                <span className="shrink-0 text-xs tabular-nums text-mist-500">
                  Fit {lead.fitScore}
                </span>
                <button
                  type="button"
                  onClick={() => setHistoryOpen(true)}
                  className="inline-flex min-h-11 shrink-0 items-center rounded-full border border-stroke px-2.5 text-xs font-medium text-mist-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/70"
                >
                  History
                </button>
              </div>
              {headerOpen ? (
                <div className="max-h-40 overflow-y-auto rounded-xl border border-stroke px-3 py-2 text-sm text-mist-300 lg:hidden">
                  {lead.contactName ? <p>{lead.contactName}</p> : null}
                  {lead.location ? <p>{lead.location}</p> : null}
                  {leadPhone(lead) ? <p>{leadPhone(lead)}</p> : null}
                  <button
                    type="button"
                    onClick={() => onOpenInfo(lead.id)}
                    className="mt-2 text-xs font-medium text-aurora-300 hover:underline"
                  >
                    Open full lead
                  </button>
                </div>
              ) : null}
            <ReviewAction
              lead={lead}
              langRouting={langRouting}
              profileId={warmupScopeId}
              pool={poolView}
              busy={
                busySet.has(lead.id) ||
                (!!lead.outreach?.id && busySet.has(lead.outreach.id))
              }
              canSendEmail={canSendEmail}
              hasNext={index < rows.length - 1}
              draftRemainingCount={draftRemainingCount}
              draftingAll={drafting === "remaining" || draftBusy}
              onDraftAll={() => void runDraft("remaining")}
              onSaveDraft={onSaveDraft}
              onSend={onSend}
              onAdvance={advanceAfterSend}
              onMarkContacted={onMarkContacted}
              onLogCall={onLogCall ? () => onLogCall(lead.id) : undefined}
              onSkip={() => go(1)}
            />
            </div>
          </div>
        )}
      </section>

      <Modal
        open={queueOpen}
        onClose={() => setQueueOpen(false)}
        title="To contact"
        className="max-w-md"
      >
        <div className="max-h-[min(28rem,70dvh)] overflow-hidden">
          {lead ? (
            <LeadQueue
              rows={rows}
              langRouting={langRouting}
              focusId={lead.id}
              activeIndex={index}
              onSelect={(id) => {
                setFocusId(id);
                setQueueOpen(false);
              }}
              onDelete={(id) => {
                if (id === focusId) {
                  const nextId =
                    rows[index + 1]?.id ?? rows[index - 1]?.id ?? null;
                  setFocusId(nextId);
                }
                void onDeleteLead(id);
              }}
            />
          ) : null}
        </div>
      </Modal>

      <Modal
        open={historyOpen && Boolean(lead)}
        onClose={() => setHistoryOpen(false)}
        title={lead ? lead.company : "Lead history"}
        className="max-w-lg"
      >
        {lead ? (
          <LeadFacts lead={lead} onOpenInfo={() => onOpenInfo(lead.id)} />
        ) : null}
      </Modal>
    </div>
  );
}

function LeadPager({
  index,
  total,
  onPrev,
  onNext,
  compact = false,
}: {
  index: number;
  total: number;
  onPrev: () => void;
  onNext: () => void;
  compact?: boolean;
}) {
  return (
    <div className="inline-flex items-center gap-1 rounded-full border border-stroke bg-ink-900/60 px-1 py-0.5">
      <button
        type="button"
        onClick={onPrev}
        disabled={index <= 0}
        aria-label="Previous lead"
        className="inline-flex h-11 w-11 items-center justify-center rounded-full text-mist-300 hover:bg-white/5 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/70 sm:h-9 sm:w-9"
      >
        <ChevronLeftIcon className="h-4 w-4" />
      </button>
      <p className="min-w-[4.5rem] text-center text-xs tabular-nums text-mist-400">
        {compact ? `${index + 1} / ${total}` : `${index + 1} of ${total}`}
      </p>
      <button
        type="button"
        onClick={onNext}
        disabled={index >= total - 1}
        aria-label="Next lead"
        className="inline-flex h-11 w-11 items-center justify-center rounded-full text-mist-300 hover:bg-white/5 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/70 sm:h-9 sm:w-9"
      >
        <ChevronRightIcon className="h-4 w-4" />
      </button>
    </div>
  );
}

function queueSubtitle(lead: LeadWithOutreach): string {
  const location = lead.location?.trim() ?? "";
  const who = lead.contactName?.trim() || leadEmail(lead) || leadPhone(lead) || "";
  if (location && who && who !== location) return `${location} · ${who}`;
  return location || who;
}

function LeadQueue({
  rows,
  langRouting,
  focusId,
  activeIndex,
  onSelect,
  onDelete,
}: {
  rows: LeadWithOutreach[];
  langRouting: LangRouting;
  focusId: string;
  activeIndex: number;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const [confirmId, setConfirmId] = useState<string | null>(null);
  return (
    <aside
      aria-label="Leads to contact"
      className="flex h-full min-h-0 w-full shrink-0 flex-col overflow-hidden rounded-xl2 border border-stroke bg-ink-950/40 lg:w-[17.5rem]"
    >
      <div className="flex min-h-11 shrink-0 items-center gap-2 border-b border-white/5 px-3 py-2.5">
        <span className="h-2 w-2 shrink-0 rounded-full bg-aurora-400" aria-hidden />
        <h2 className="truncate text-sm font-semibold leading-none text-mist-100">
          To contact
        </h2>
        <span className="ml-auto font-display text-lg leading-none tabular-nums text-aurora-300">
          {rows.length}
        </span>
      </div>
      <VirtualColumnList
        items={rows}
        estimateSize={64}
        padding={8}
        gap={4}
        itemClassName="px-2"
        activeIndex={activeIndex}
        renderItem={(row) => {
          const selected = row.id === focusId;
          const email = leadEmail(row);
          const subtitle = queueSubtitle(row);
          const confirming = confirmId === row.id;
          const meta = leadLangMeta(row, langRouting);
          return (
            <div
              className={`flex w-full min-h-11 items-center rounded-lg border-l-2 pr-1 transition-colors ${
                selected
                  ? "border-aurora-400 bg-aurora-400/15 text-mist-100"
                  : "border-transparent text-mist-200 hover:bg-white/5"
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  if (confirmId === row.id) setConfirmId(null);
                  onSelect(row.id);
                }}
                aria-current={selected ? "true" : undefined}
                className="flex min-h-11 min-w-0 flex-1 flex-col items-start justify-center gap-0.5 px-2.5 py-1.5 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-aurora-400/70"
              >
                <span className="flex w-full min-w-0 items-center gap-1.5">
                  {email ? (
                    <MailIcon className="h-3.5 w-3.5 shrink-0 text-mist-500" />
                  ) : (
                    <PhoneIcon className="h-3.5 w-3.5 shrink-0 text-mist-500" />
                  )}
                  <span className="truncate text-sm font-medium">{row.company}</span>
                  <span
                    className={`ml-auto shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold tracking-wide ${
                      meta.confident
                        ? "bg-white/10 text-mist-200"
                        : "bg-white/5 text-mist-500"
                    }`}
                    title={
                      meta.confident
                        ? `Detected language: ${langBadge(meta.lang)}`
                        : "Language not certain from location, website, or phone"
                    }
                  >
                    {langBadge(meta.lang)}
                  </span>
                  {meta.mismatch ? (
                    <span
                      className="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold tracking-wide bg-rose-400/20 text-rose-300"
                      title={meta.mismatch}
                    >
                      Mismatch
                    </span>
                  ) : null}
                </span>
                {subtitle ? (
                  <span className="w-full truncate pl-5 text-xs text-mist-400">
                    {subtitle}
                  </span>
                ) : null}
              </button>
              {confirming ? (
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmId(null);
                      onDelete(row.id);
                    }}
                    className="inline-flex min-h-8 items-center rounded-full bg-rose-400 px-2.5 text-xs font-medium text-on-accent hover:bg-rose-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-400/60"
                  >
                    Delete
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmId(null)}
                    aria-label={`Cancel delete ${row.company}`}
                    className="inline-flex min-h-8 items-center rounded-full px-2 text-xs text-mist-400 hover:text-mist-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-aurora-400/70"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                  <button
                    type="button"
                    onClick={() => {
                      onSelect(row.id);
                      setConfirmId(row.id);
                    }}
                    aria-label={`Delete ${row.company}`}
                    title="Delete lead"
                    className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-mist-500 transition-colors hover:bg-rose-400/10 hover:text-rose-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400/60 disabled:opacity-50 sm:h-8 sm:w-8"
                  >
                    <TrashIcon className="h-4 w-4" />
                  </button>
              )}
            </div>
          );
        }}
      />
    </aside>
  );
}

function LeadFacts({
  lead,
  onOpenInfo,
}: {
  lead: LeadWithOutreach;
  onOpenInfo: () => void;
}) {
  const email = leadEmail(lead);
  const phone = leadPhone(lead);
  const about = lead.aboutBlurb?.trim();
  return (
    <aside className="flex min-h-0 shrink-0 flex-col overflow-hidden rounded-xl2 border border-stroke bg-ink-950/40">
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <p className="kicker">Lead</p>
        <h2 className="mt-1 font-display text-2xl font-semibold tracking-tight text-mist-100">
          {lead.company}
        </h2>
        {lead.contactName ? (
          <p className="mt-1 text-sm text-mist-300">{lead.contactName}</p>
        ) : null}
        <dl className="mt-4 space-y-2 text-sm">
          {email ? (
            <Fact icon={<MailIcon className="h-3.5 w-3.5" />} value={email} />
          ) : null}
          {phone ? (
            <Fact icon={<PhoneIcon className="h-3.5 w-3.5" />} value={phone} />
          ) : null}
          {lead.location ? <Fact label="Location" value={lead.location} /> : null}
          {lead.companyType ? (
            <Fact label="Type" value={lead.companyType} />
          ) : null}
          {isUsableWebsite(lead.website) ? (
            <div className="min-w-0">
              <dt className="text-[11px] uppercase tracking-wide text-mist-500">
                Website
              </dt>
              <dd className="truncate">
                <a
                  href={
                    /^https?:\/\//i.test(lead.website!)
                      ? lead.website!
                      : `https://${lead.website}`
                  }
                  target="_blank"
                  rel="noreferrer"
                  className="text-aurora-300 hover:underline"
                >
                  {displayWebsite(lead.website)}
                </a>
              </dd>
            </div>
          ) : null}
        </dl>
        {about ? (
          <p className="mt-4 text-sm leading-relaxed text-mist-300">{about}</p>
        ) : null}
        <button
          type="button"
          onClick={onOpenInfo}
          className="mt-4 text-xs font-medium text-aurora-300 hover:underline"
        >
          Open full lead
        </button>
      </div>
    </aside>
  );
}

function Fact({
  label,
  value,
  icon,
}: {
  label?: string;
  value: string;
  icon?: ReactNode;
}) {
  return (
    <div className="min-w-0">
      {label ? (
        <dt className="text-[11px] uppercase tracking-wide text-mist-500">
          {label}
        </dt>
      ) : null}
      <dd className="flex min-w-0 items-center gap-1.5 text-mist-100">
        {icon ? <span className="shrink-0 text-mist-500">{icon}</span> : null}
        <span className="truncate" title={value}>
          {value}
        </span>
      </dd>
    </div>
  );
}

function DraftAllPrompt({
  count,
  drafting,
  onDraft,
}: {
  count: number;
  drafting: boolean;
  onDraft: () => void;
}) {
  const { bulkLocked: editLocked, hint: lockHint } = useBoardLockUi();
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-6 py-8 text-center">
      <p className="kicker">Draft</p>
      <p className="mt-2 max-w-sm text-sm text-mist-100">
        {count === 1
          ? "This email isn’t written yet."
          : `${count} emails aren’t written yet.`}
      </p>
      <p className="mt-2 max-w-sm text-sm text-mist-400">
        Draft them all. Nothing sends until you click Send on each one.
      </p>
      <BulkLockable>
        <button
          type="button"
          onClick={onDraft}
          disabled={editLocked || drafting}
          title={editLocked ? lockHint : "Write a draft for every email that does not have one yet"}
          className="mt-5 inline-flex h-10 items-center gap-1.5 rounded-full bg-amber-400 px-5 text-sm font-medium text-on-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400/70 disabled:opacity-50"
        >
          {drafting ? <Spinner className="h-3.5 w-3.5" /> : null}
          Draft all ({count})
        </button>
      </BulkLockable>
    </div>
  );
}

function ReviewAction({
  lead,
  langRouting,
  profileId,
  pool,
  busy,
  canSendEmail,
  hasNext,
  draftRemainingCount,
  draftingAll,
  onDraftAll,
  onSaveDraft,
  onSend,
  onAdvance,
  onMarkContacted,
  onLogCall,
  onSkip,
}: {
  lead: LeadWithOutreach;
  langRouting: LangRouting;
  profileId?: string | null;
  pool?: { cap: number; sent: number; remaining: number } | null;
  busy: boolean;
  canSendEmail: boolean;
  hasNext: boolean;
  draftRemainingCount: number;
  draftingAll: boolean;
  onDraftAll: () => void;
  onSaveDraft: (
    outreachId: string,
    patch: { subject: string; body: string; toEmail: string | null },
    opts?: { silent?: boolean },
  ) => Promise<void>;
  onSend: (outreachId: string) => Promise<boolean>;
  onAdvance: (ok: boolean, sentLeadId: string) => void;
  onMarkContacted: (
    leadId: string,
    method: ContactMethod,
    opts?: { promptNote?: boolean; missed?: boolean },
  ) => Promise<void>;
  onLogCall?: () => void;
  onSkip: () => void;
}) {
  const email = leadEmail(lead);
  const phone = leadPhone(lead);
  const phoneOnly = !email && Boolean(phone);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl2 border border-stroke bg-ink-950/40 lg:h-full">
      {email && lead.outreach ? (
        lead.detailLoaded === true ? (
          <EmailComposer
            key={`${lead.id}:${lead.outreach.id}`}
            lead={lead}
            langRouting={langRouting}
            profileId={profileId}
            pool={pool}
            busy={busy}
            canSendEmail={canSendEmail}
            hasNext={hasNext}
            onSaveDraft={onSaveDraft}
            onSend={onSend}
            onAdvance={onAdvance}
            onSkip={onSkip}
          />
        ) : (
          <div className="flex flex-1 flex-col gap-3 p-4" role="status" aria-busy="true" aria-label="Loading draft">
            <Bone className="h-4 w-16" />
            <Bone className="h-10 w-full rounded-lg" />
            <Bone className="h-4 w-20" />
            <Bone className="h-10 w-full rounded-lg" />
            <Bone className="min-h-40 w-full flex-1 rounded-lg" />
          </div>
        )
      ) : email && needsOutreachDraft(lead) ? (
        <DraftAllPrompt
          count={draftRemainingCount}
          drafting={draftingAll}
          onDraft={onDraftAll}
        />
      ) : phoneOnly ? (
        <div className="flex flex-1 flex-col justify-between p-5">
          <div>
            <p className="kicker">Call</p>
            <p className="mt-2 font-display text-3xl text-mist-100">{phone}</p>
            <p className="mt-3 max-w-md text-sm text-mist-400">
              Log the call when you hang up. Missed stays here. Connected leaves this queue.
            </p>
          </div>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
            {hasNext ? (
              <button
                type="button"
                onClick={onSkip}
                className="inline-flex h-10 items-center rounded-full px-4 text-sm font-medium text-mist-300 hover:bg-white/5"
              >
                Next
              </button>
            ) : null}
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (onLogCall) onLogCall();
                  else void onMarkContacted(lead.id, "phone", { promptNote: true });
                }}
                title={
                  "Log the call. Missed stays here; connected leaves."
                }
                className="inline-flex h-10 items-center gap-1.5 rounded-full bg-aurora-400 px-5 text-sm font-medium text-on-accent disabled:opacity-50"
              >
                {busy ? <Spinner className="h-3.5 w-3.5" /> : <PhoneIcon className="h-3.5 w-3.5" />}
                Call
              </button>
          </div>
        </div>
      ) : (
        <p className="p-5 text-sm text-mist-400">Nothing to send for this lead.</p>
      )}
    </div>
  );
}

function EmailComposer({
  lead,
  langRouting,
  profileId,
  pool,
  busy,
  canSendEmail,
  hasNext,
  onSaveDraft,
  onSend,
  onAdvance,
  onSkip,
}: {
  lead: LeadWithOutreach;
  langRouting: LangRouting;
  profileId?: string | null;
  pool?: { cap: number; sent: number; remaining: number } | null;
  busy: boolean;
  canSendEmail: boolean;
  hasNext: boolean;
  onSaveDraft: (
    outreachId: string,
    patch: { subject: string; body: string; toEmail: string | null },
    opts?: { silent?: boolean },
  ) => Promise<void>;
  onSend: (outreachId: string) => Promise<boolean>;
  onAdvance: (ok: boolean, sentLeadId: string) => void;
  onSkip: () => void;
}) {
  const outreach = lead.outreach!;
  const initialTo = outreach.toEmail ?? lead.emails[0] ?? "";
  const [toEmail, setToEmail] = useState(initialTo);
  const [subject, setSubject] = useState(outreach.subject ?? "");
  const [body, setBody] = useState(outreach.body ?? "");
  const [saved, setSaved] = useState({
    subject: outreach.subject ?? "",
    body: outreach.body ?? "",
    toEmail: initialTo,
  });
  const [saving, setSaving] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const dirty =
    subject !== saved.subject || body !== saved.body || toEmail !== saved.toEmail;
  const addressOk = Boolean(parseRecipientEmail(toEmail));
  const subjectIssue = outreachSubjectIssue(subject);
  const langIssue = outreachLangMismatchIssue(
    { subject, body },
    lead,
    { routing: langRouting },
  );

  const persist = async () => {
    if (!dirty) return;
    setSaving(true);
    try {
      await onSaveDraft(
        outreach.id,
        { subject, body, toEmail: toEmail || null },
        { silent: true },
      );
      setSaved({ subject, body, toEmail });
    } finally {
      setSaving(false);
    }
  };

  const send = async () => {
    if (busy) return;
    setSendError(null);
    if (!addressOk) {
      setSendError("Needs a real address (name@example.com).");
      return;
    }
    if (subjectIssue) {
      setSendError(subjectIssue);
      return;
    }
    if (langIssue) {
      setSendError(langIssue);
      return;
    }
    try {
      await persist();
    } catch (e) {
      setSendError((e as Error).message || "Could not save the draft. Try again.");
      return;
    }
    const ok = await onSend(outreach.id);
    if (!ok) {
      setSendError((current) => current ?? "Send did not go through. See the message above, or try again.");
    }
    onAdvance(ok, lead.id);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 space-y-3 p-4 pb-2">
        <p className="kicker hidden sm:block">Draft</p>
        <FromSenderPill profileId={profileId} pool={pool} />
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium text-mist-100">To</span>
          <input
            value={toEmail}
            onChange={(e) => {
              setToEmail(e.target.value);
              setSendError(null);
            }}
            onBlur={() => {
              const next = parseRecipientEmail(toEmail);
              if (next && next !== toEmail.trim()) setToEmail(next);
            }}
            placeholder="name@company.com"
            className="w-full rounded-lg border border-stroke bg-ink-900/60 px-3 py-2 text-sm text-mist-100 outline-none focus:border-aurora-400/60 focus-visible:ring-2 focus-visible:ring-aurora-400/70 disabled:opacity-60"
          />
          {toEmail.trim() && !addressOk ? (
            <span className="mt-1 block text-[11px] text-rose-300">
              Needs a real address (name@example.com).
            </span>
          ) : null}
        </label>
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium text-mist-100">Subject</span>
          <input
            value={subject}
            onChange={(e) => {
              setSubject(e.target.value);
              setSendError(null);
            }}
            className="w-full rounded-lg border border-stroke bg-ink-900/60 px-3 py-2 text-sm text-mist-100 outline-none focus:border-aurora-400/60 focus-visible:ring-2 focus-visible:ring-aurora-400/70 disabled:opacity-60"
          />
          {subjectIssue ? (
            <span className="mt-1 block text-[11px] text-rose-300">{subjectIssue}</span>
          ) : langIssue ? (
            <span className="mt-1 block text-[11px] text-rose-300">{langIssue}</span>
          ) : null}
        </label>
      </div>
      <div className="flex min-h-0 flex-1 flex-col px-4 pb-2" data-outreach-editor>
        <span className="mb-1.5 block shrink-0 text-sm font-medium text-mist-100">Body</span>
        <PitchEditor
          value={body}
          onChange={setBody}
          placeholder="Email body…"
          fill
        />
        {(outreach.status === "failed" || outreach.status === "uncertain") &&
        outreach.error ? (
          <p className="mt-2 shrink-0 text-xs text-rose-300/90">{outreach.error}</p>
        ) : sendError ? (
          <p className="mt-2 shrink-0 text-xs text-rose-300/90" role="alert">{sendError}</p>
        ) : outreach.status === "sending" && outreach.error ? (
          <p className="mt-2 shrink-0 text-xs text-rose-300/90" role="alert">{outreach.error}</p>
        ) : null}
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-center gap-2 border-t border-white/10 px-4 py-3">
        {dirty ? (
          <button
            type="button"
            onClick={() => void persist().catch(() => undefined)}
            disabled={saving}
            className="inline-flex h-10 items-center rounded-full px-4 text-sm font-medium text-mist-300 hover:bg-white/5 disabled:opacity-50"
          >
            {saving ? "Saving…" : "Save"}
          </button>
        ) : null}
        {hasNext ? (
          <button
            type="button"
            onClick={onSkip}
            className="inline-flex h-10 items-center rounded-full px-4 text-sm font-medium text-mist-300 hover:bg-white/5"
          >
            Next
          </button>
        ) : null}
          <button
            type="button"
            data-outreach-send
            disabled={busy || saving || !addressOk || outreach.status === "uncertain"}
            onClick={() => void send()}
            title={
              canSendEmail
                  ? hasNext
                    ? "Send this email and open the next lead"
                    : "Send"
                  : "Send (simulate)"
            }
            className="inline-flex h-10 items-center gap-1.5 rounded-full bg-aurora-400 px-5 text-sm font-medium text-on-accent disabled:opacity-50"
          >
            {busy ? <Spinner className="h-3.5 w-3.5" /> : <SendIcon className="h-3.5 w-3.5" />}
            {hasNext ? "Send and next" : "Send"}
          </button>
      </div>
    </div>
  );
}
