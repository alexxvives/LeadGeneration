"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ContactMethod, ConversationStep, CrmStage, DeliveryStatus, FollowUp, FollowUpKind, LeadWithOutreach } from "@/lib/types";
import type { Capabilities } from "@/lib/config";
import { Spinner, CrmStagePill, crmStageLabel } from "@/components/ui";
import { MobileSheet, SheetChoice } from "@/components/studio/MobileSheet";
import { noteActionClass, noteActionRowClass } from "@/components/studio/StudioHelpers";
import { DatePicker } from "@/components/ui/DatePicker";
import {
  ArrowIcon,
  BuildingIcon,
  ExternalLinkIcon,
  GlobeIcon,
  HistoryIcon,
  MailIcon,
  PhoneIcon,
  PinIcon,
  PlusIcon,
  SparkIcon,
  TrashIcon,
  TreeIcon,
  XIcon,
} from "@/components/icons";
import { OnboardingTreeDialog } from "./OnboardingBoard";
import { FromSenderPill } from "./FromSenderPill";
import { ACTIVATION_FIELD } from "@/lib/activation-follow-ups";
import { CONVERSATION_STEPS } from "@/lib/conversation-steps";
import { api } from "@/lib/client-api";
import { newId } from "@/lib/id";
import { displayWebsite, isUsableWebsite } from "@/lib/website";
import {
  addDaysIso,
  collapseEmailSentFollowUps,
  emailSentFollowUpId,
  followUpIsDone,
  isEmailSentNote,
  mergeFollowUpLists,
  inferFollowUpKind,
  emailSentNotePrefix,
  isBounceNote,
  isContactRegisteredNote,
  missedCallNotePrefix,
  normalizeEmailSentNote,
  normalizeMissedCallNote,
  phoneCallNotePrefix,
  resolveFollowUpKind,
  todayIsoDate,
  withFollowUpAuthor,
} from "@/lib/follow-ups";
import { ensureEmailSentHistory } from "@/lib/email-sent-history";
import { normalizePitchHtml } from "@/lib/outreach/rich-text";
import { PitchEditor } from "@/components/studio/PitchEditor";
import { useToast } from "@/components/ui/Toaster";
import {
  isHermesConversationUrl,
  leadConversationUrl,
} from "@/lib/email-thread";
import { Bone, LeadDrawerPendingSkeleton } from "@/components/studio/skeletons";
import { LeadDocuments } from "@/components/studio/LeadDocuments";
import { useDraftField } from "@/components/studio/use-draft-field";
import { JournalEntries } from "@/components/studio/JournalEntries";
import { MAX_LEAD_EMAILS, parseRecipientEmail, sanitizeEmailList } from "@/lib/email/address";
import { outreachSubjectIssue } from "@/lib/outreach/subject-guard";
import {
  toggleContactMethod,
  contactMethodsEqual,
  mergeContactMethods,
} from "@/lib/contact-methods";

function sameDraft(
  a: { subject: string; body: string; toEmail: string },
  b: { subject: string; body: string; toEmail: string },
): boolean {
  return (
    a.subject === b.subject &&
    a.body === b.body &&
    a.toEmail === b.toEmail
  );
}

interface DrawerProps {
  lead: LeadWithOutreach;
  capabilities: Capabilities;
  /** info = CRM/profile only; draft = outreach composer only */
  mode?: "info" | "draft";
  /** Open the dated-note composer for a call log (connected or missed). */
  promptNote?: false | "call" | "missed";
  /** Display name of the signed-in user — stamped as journal authorName. */
  actorName?: string | null;
  /** Current user, for the unseen-note accent. Demo uses the local identity. */
  viewer?: { userId: string | null; userName: string | null };
  /** Last-seen time captured when the drawer opened, before it is marked seen. */
  notesLastSeenAt?: string | null;
  /** Undo a mistaken Ready→Contacted mark (phone / form log). */
  onUndoMarkContacted?: () => Promise<void>;
  /** Clear the post-call prompt chrome after the user saves a note. */
  onPromptNoteDone?: () => void;
  onClose: () => void;
  onDraft: (leadId: string) => Promise<void | boolean | string | null>;
  onSaveDraft: (
    outreachId: string,
    patch: { subject: string; body: string; toEmail: string | null },
    opts?: { silent?: boolean },
  ) => Promise<void>;
  /** Returns true when the email was actually sent (drawer should close). */
  onSend: (outreachId: string) => Promise<boolean | void>;
  onSetDelivery: (outreachId: string, deliveryStatus: DeliveryStatus) => Promise<void>;
  /** Maileroo boards can show opens; Resend/SMTP show "not tracked". */
  openTrackingAvailable?: boolean;
  onUpdateCrm: (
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
      location?: string | null;
      aboutBlurb?: string | null;
      followUps?: FollowUp[];
      waitingOnUs?: boolean;
      demoDone?: boolean;
      conversationStep?: ConversationStep | null;
      conversationStepAt?: string | null;
      customFields?: Record<string, string>;
      leadTree?: string[];
      tags?: string[];
      country?: string | null;
      leadSource?: "web" | "becon" | "outreach" | "direct_email" | null;
      ownerName?: "Alex" | "Ona" | null;
      emailThreadUrl?: string | null;
      lastEmailAt?: string | null;
      lastEmailSummary?: string | null;
    },
  ) => Promise<void>;
  /** Parent-owned note-delete undo (survives drawer remounts). */
  deletedNote?: FollowUp | null;
  onNoteDeleted?: (note: FollowUp) => void;
  onUndoDeletedNote?: () => void;
  /** Delete this lead (info + draft drawers). Disabled when the board is view-only. */
  onDeleteLead?: (leadId: string) => Promise<void> | void;
  /** Board outreach profile — used for the From sender pill. */
  profileId?: string | null;
  /** Open another lead from a duplicate warning. */
  onOpenLead?: (leadId: string) => void;
}

function leadHasEmailThread(lead: LeadWithOutreach): boolean {
  return Boolean(
    lead.emailThreadUrl?.trim() ||
      lead.lastEmailAt?.trim() ||
      lead.lastEmailSummary?.trim(),
  );
}

function parseList(raw: string): string[] {
  return raw
    .split(/[,;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

// ─── CRM stage config ─────────────────────────────────────────────────────────

const CRM_STAGES: { stage: CrmStage; label: string; color: string }[] = [
  { stage: "new",             label: "New",             color: "pill-neutral" },
  { stage: "contacted",       label: "Contacted",       color: "pill-amber" },
  { stage: "in_conversation", label: "In Conversation", color: "pill-sky" },
  { stage: "closed",          label: "Closed",          color: "pill-aurora" },
  { stage: "not_interested",  label: "Not Interested",  color: "pill-rose" },
];

const CONTACT_METHODS: { method: ContactMethod; label: string }[] = [
  { method: "email",        label: "Email" },
  { method: "phone",        label: "Phone" },
  { method: "contact_form", label: "Contact form" },
  { method: "instagram",    label: "Instagram" },
  { method: "whatsapp",     label: "WhatsApp" },
  { method: "organic",      label: "Organic" },
];

function ConversationStepChips({
  selected,
  onSelect,
  disabled,
}: {
  selected: ConversationStep;
  onSelect: (step: ConversationStep) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex w-full min-w-0 flex-wrap items-center gap-2">
      {CONVERSATION_STEPS.map((step) => {
        const on = selected === step.id;
        return (
            <button key={step.id}
              type="button"
              disabled={disabled}
              aria-pressed={on}
              onClick={() => onSelect(step.id)}
              title={step.label}
              className={`inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-3 text-sm font-medium transition-colors disabled:opacity-60 ${
                on
                  ? "bg-aurora-400/20 text-aurora-200 ring-1 ring-aurora-400/40"
                  : "border border-white/15 text-mist-400 hover:bg-white/5"
              }`}
            >
              {step.label}
            </button>
        );
      })}
    </div>
  );
}

function ContactMethodChips({
  selected,
  onToggle,
  disabled,
  emphasize = false,
}: {
  selected: ContactMethod[];
  onToggle: (method: ContactMethod) => void;
  disabled?: boolean;
  emphasize?: boolean;
}) {
  return (
    <div className="flex w-full min-w-0 flex-wrap items-center gap-2">
      {CONTACT_METHODS.map(({ method, label }) => {
        const on = selected.includes(method);
        return (
            <button key={method}
              type="button"
              disabled={disabled}
              onClick={() => onToggle(method)}
              title={label}
              className={`inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-3 text-sm font-medium transition-colors disabled:opacity-60 ${
                on
                  ? emphasize
                    ? "bg-amber-400 text-on-accent"
                    : "bg-aurora-400/20 text-aurora-200 ring-1 ring-aurora-400/40"
                  : emphasize
                    ? "border border-amber-400/30 bg-amber-400/10 text-amber-200 hover:bg-amber-400/20"
                    : "border border-white/15 text-mist-400 hover:bg-white/5"
              }`}
            >
              {label}
            </button>
        );
      })}
    </div>
  );
}

// ─── Main drawer ──────────────────────────────────────────────────────────────

export function LeadDrawer(props: DrawerProps) {
  const { lead, capabilities, onClose } = props;
  const mode = props.mode ?? "info";
  const promptNote = props.promptNote ?? false;
  const actorName =
    props.actorName?.trim() ||
    lead.contactedByName?.trim() ||
    "you";
  const outreach = lead.outreach;

  const initialTo = outreach?.toEmail ?? lead.emails[0] ?? "";
  const [subject, setSubject] = useState(outreach?.subject ?? "");
  const [body, setBody] = useState(outreach?.body ?? "");
  const [toEmail, setToEmail] = useState(initialTo);
  const [savedDraft, setSavedDraft] = useState({
    subject: outreach?.subject ?? "",
    body: outreach?.body ?? "",
    toEmail: initialTo,
  });
  const [busy, setBusy] = useState<null | string>(null);

  // CRM state (local, synced on changes)
  const [crmStage, setCrmStage] = useState<CrmStage>(lead.crmStage ?? "new");
  const [conversationStep, setConversationStep] = useState<ConversationStep>(
    lead.conversationStep ?? "evaluating_pre_demo",
  );
  const [duplicateMatches, setDuplicateMatches] = useState<
    Array<{ id: string; company: string; reasons: string[] }>
  >([]);
  const [companyDraft, setCompanyDraft] = useState(lead.company);
  useEffect(() => {
    setCompanyDraft(lead.company);
  }, [lead.id, lead.company]);
  useEffect(() => {
    if (mode !== "info") return;
    const handle = window.setTimeout(() => {
      void api
        .findDuplicateLeads({
          boardId: lead.boardId,
          excludeId: lead.id,
          company: companyDraft,
          emails: lead.emails,
          phones: lead.phones,
          website: lead.website,
        })
        .then((data) => setDuplicateMatches(data.matches))
        .catch(() => setDuplicateMatches([]));
    }, 200);
    return () => window.clearTimeout(handle);
  }, [
    mode,
    lead.id,
    lead.boardId,
    companyDraft,
    lead.emails,
    lead.phones,
    lead.website,
  ]);
  const [contactMethods, setContactMethods] = useState<ContactMethod[]>(
    lead.contactMethods ?? [],
  );
  const [followUps, setFollowUps] = useState<FollowUp[]>(lead.followUps ?? []);
  const [showAddNote, setShowAddNote] = useState(Boolean(promptNote));
  const [mobileTab, setMobileTab] = useState<"details" | "notes">("details");
  const [composerKind, setComposerKind] = useState<
    "note" | "follow_up" | "task"
  >("note");
  const [newNoteDate, setNewNoteDate] = useState(todayIsoDate);
  const [newNoteText, setNewNoteText] = useState(() =>
    promptNote === "missed"
      ? missedCallNotePrefix(actorName)
      : promptNote === "call"
        ? phoneCallNotePrefix(actorName)
        : "",
  );
  /** Local composer when Phone/Email is toggled in the drawer (not from Ready). */
  const [callPrompt, setCallPrompt] = useState<
    false | "call" | "missed" | "email"
  >(promptNote);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { toast } = useToast();
  const [treeOpen, setTreeOpen] = useState(false);
  const [stageSheet, setStageSheet] = useState(false);
  const [methodSheet, setMethodSheet] = useState(false);
  const [stepSheet, setStepSheet] = useState(false);
  const noteInputRef = useRef<HTMLTextAreaElement | null>(null);
  const notesPaneRef = useRef<HTMLElement | null>(null);
  const companyInputRef = useRef<HTMLInputElement | null>(null);
  const [companyInvalid, setCompanyInvalid] = useState(false);
  const [companyShaking, setCompanyShaking] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDate, setEditDate] = useState("");
  const [editText, setEditText] = useState("");
  const followUpsLeadIdRef = useRef(lead.id);
  useEffect(() => {
    const outreach = lead.outreach;
    if (!outreach) return;
    if (outreach.error) {
      const text =
        outreach.error === "invalid_email_removed"
          ? "That address isn't a real email (needs name@example.com). We removed it from this lead."
          : outreach.error.startsWith("verify_blocked:")
            ? `Verifier isn't sure ${outreach.toEmail || "this address"} can receive mail (${outreach.error.slice("verify_blocked:".length)}). You can send anyway if you trust it.`
            : outreach.status === "failed"
              ? `Send failed: ${outreach.error}`
              : outreach.status === "uncertain"
                ? `Delivery uncertain: ${outreach.error}`
                : outreach.error;
      toast("err", text, 4500, `drawer-outreach-${outreach.id}`);
    }
    if (outreach.deliveryStatus === "bounced" && outreach.bounceReason) {
      toast("err", `Bounce: ${outreach.bounceReason}`, 4500, `drawer-bounce-${outreach.id}`);
    } else if (outreach.deliveryStatus === "deferred" && outreach.deferredReason) {
      toast("err", `Deferred: ${outreach.deferredReason}`, 4500, `drawer-deferred-${outreach.id}`);
    } else if (outreach.complainedAt) {
      toast("err", "Complaint recorded", 4500, `drawer-complaint-${outreach.id}`);
    }
  }, [lead.id, lead.outreach, toast]);
  const healedEmailKeyRef = useRef<string | null>(null);
  const deletedNote = props.deletedNote ?? null;

  const dirty = useMemo(
    () => !sameDraft({ subject, body, toEmail }, savedDraft),
    [subject, body, toEmail, savedDraft],
  );

  // Reset composer when switching leads / server draft — never while local edits are dirty.
  useEffect(() => {
    if (dirty) return;
    const next = {
      subject: outreach?.subject ?? "",
      body: outreach?.body ?? "",
      toEmail: outreach?.toEmail ?? lead.emails[0] ?? "",
    };
    setSubject(next.subject);
    setBody(next.body);
    setToEmail(next.toEmail);
    setSavedDraft(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- skip while dirty; only sync from server ids/fields
  }, [lead.id, outreach?.id, outreach?.subject, outreach?.body, outreach?.toEmail]);

  useEffect(() => {
    const leadChanged = followUpsLeadIdRef.current !== lead.id;
    const nextStage = lead.crmStage ?? "new";
    const incomingMethods = lead.contactMethods ?? [];
    const droppedMethods = lead.droppedContactMethods?.length
      ? new Set(lead.droppedContactMethods)
      : undefined;
    const nextMethods = leadChanged
      ? incomingMethods
      : mergeContactMethods(contactMethods, incomingMethods, droppedMethods);
    if (leadChanged || crmStage !== nextStage) setCrmStage(nextStage);
    const nextStep = lead.conversationStep ?? "evaluating_pre_demo";
    if (leadChanged || conversationStep !== nextStep) setConversationStep(nextStep);
    if (leadChanged || !contactMethodsEqual(contactMethods, nextMethods)) {
      setContactMethods(nextMethods);
    }
    const raw = lead.followUps ?? [];
    const collapsed = collapseEmailSentFollowUps(raw, lead.contactedByName)
      .filter((f) => !isBounceNote(f.note) && !isContactRegisteredNote(f.note))
      .map((f) => {
        const note = normalizeEmailSentNote(normalizeMissedCallNote(f.note));
        const kind = resolveFollowUpKind({ ...f, note });
        if (kind === f.kind && note === f.note) return f;
        return {
          ...f,
          note,
          kind,
          done:
            kind === "phone" || kind === "email" || kind === "note"
              ? true
              : f.done,
        };
      });
    followUpsLeadIdRef.current = lead.id;
    const dropped = new Set(lead.droppedFollowUpIds ?? []);
    if (deletedNote) dropped.add(deletedNote.id);
    const detailReady = lead.detailLoaded === true;
    const next = leadChanged
      ? collapsed.filter((f) => !dropped.has(f.id))
      : mergeFollowUpLists(
          followUps,
          collapsed,
          dropped.size ? dropped : undefined,
          // Slim rows strip note bodies — once the drawer GET lands, take
          // server text so journals aren't stuck blank until remount.
          detailReady ? { preferIncoming: true } : undefined,
        );
    const journalSame =
      !leadChanged &&
      next.length === followUps.length &&
      next.every(
        (f, i) =>
          f.id === followUps[i]?.id &&
          f.note === followUps[i]?.note &&
          f.date === followUps[i]?.date &&
          f.done === followUps[i]?.done &&
          f.kind === followUps[i]?.kind &&
          (f.authorName ?? null) === (followUps[i]?.authorName ?? null),
      );
    if (!journalSame) setFollowUps(next);
    setConfirmDelete(false);
    const changed =
      collapsed.length !== raw.length ||
      collapsed.some(
        (f, i) =>
          f.kind !== raw[i]?.kind ||
          f.done !== raw[i]?.done ||
          f.note !== raw[i]?.note,
      );
    // Heal kinds on the merged list — never PATCH a stale subset that would
    // delete a note the user just added, and wait for full detail so we don't
    // race the in-flight GET with a slim payload.
    const removed = raw.filter((f) => !next.some((n) => n.id === f.id));
    const removedOnlyEmailDupes =
      removed.length > 0 &&
      removed.every(
        (f) => isEmailSentNote(f.note) || (!f.note.trim() && f.kind === "email"),
      );
    if (
      changed &&
      !deletedNote &&
      lead.detailLoaded === true &&
      (removedOnlyEmailDupes ||
        (next.length >= raw.length && next.length >= followUps.length))
    ) {
      void props.onUpdateCrm(lead.id, { followUps: next });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- heal journal kinds; keep local extras across stale props
  }, [lead.id, lead.crmStage, lead.contactMethods, lead.followUps, lead.contactedByName, lead.detailLoaded, deletedNote?.id]);

  useEffect(() => {
    if (promptNote) {
      setShowAddNote(true);
      setCallPrompt(promptNote);
      setNewNoteDate(todayIsoDate());
      setNewNoteText(
        promptNote === "missed"
          ? missedCallNotePrefix(actorName)
          : phoneCallNotePrefix(actorName),
      );
    } else {
      setShowAddNote(false);
      setCallPrompt(false);
      setNewNoteDate(todayIsoDate());
      setNewNoteText("");
    }
    // Don't depend on actorName — session hydrate must not wipe a typed call note.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lead.id, promptNote]);

  // Heal: older sends wrote status but skipped the dated journal. One line
  // per lead per day — merge used to put a collapsed duplicate back.
  useEffect(() => {
    if (outreach?.status !== "sent" || !outreach.sentAt) return;
    if (lead.detailLoaded !== true) return;
    const sentDay = outreach.sentAt.slice(0, 10);
    const key = `${lead.id}:${sentDay}`;
    if (healedEmailKeyRef.current === key) return;
    healedEmailKeyRef.current = key;
    const existing = lead.followUps ?? [];
    const collapsed = collapseEmailSentFollowUps(
      existing,
      lead.contactedByName,
    );
    const actor = lead.contactedByName?.trim() ?? actorName;
    const to = outreach.toEmail?.trim() ?? lead.emails.find((e) => e.trim())?.trim() ?? "";
    const updated = to
      ? ensureEmailSentHistory(collapsed, {
          leadId: lead.id,
          date: sentDay,
          to,
          subject: outreach.subject,
          actorName: actor,
        })
      : collapsed;
    const changed =
      updated.length !== existing.length ||
      updated.some((f, i) => f.note !== (existing[i]?.note ?? "") || f.id !== existing[i]?.id);
    if (!changed) return;
    setFollowUps(updated);
    void props.onUpdateCrm(lead.id, { followUps: updated });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one-shot heal per lead/sent day
  }, [lead.id, outreach?.status, outreach?.sentAt, outreach?.toEmail, outreach?.subject, lead.detailLoaded]);

  useEffect(() => {
    if (!showAddNote) return;
    const t = window.setTimeout(() => {
      const el = noteInputRef.current;
      if (!el) return;
      el.focus();
      const end = el.value.length;
      el.setSelectionRange(end, end);
    }, 80);
    return () => window.clearTimeout(t);
  }, [showAddNote, lead.id, callPrompt, composerKind]);

  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const flashCompanyRequired = () => {
    toast("err", "Company name is required");
    setCompanyInvalid(true);
    setCompanyShaking(false);
    // Retrigger CSS animation on repeated submits.
    requestAnimationFrame(() => setCompanyShaking(true));
    const el = companyInputRef.current;
    if (el) {
      el.focus();
      el.select?.();
    }
  };

  const companyNameOk = () => {
    const typed = companyInputRef.current?.value.trim();
    const name = (typed ?? lead.company).trim();
    return name.length > 0;
  };

  const requestClose = () => {
    if (mode === "info" && !companyNameOk()) {
      flashCompanyRequired();
      return;
    }
    if (
      dirtyRef.current &&
      !window.confirm(
        "You have unsaved email changes. Leave without saving?",
      )
    ) {
      return;
    }
    onCloseRef.current();
  };

  const panelRef = useRef<HTMLElement | null>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);

  // Focus trap once per open lead — do NOT re-run on subject/body keystrokes
  // (that was stealing focus to the close X after every character).
  useEffect(() => {
    prevFocusRef.current = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    const focusables = () =>
      panel
        ? Array.from(
            panel.querySelectorAll<HTMLElement>(
              'button, [href], input, select, textarea, [contenteditable="true"], [tabindex]:not([tabindex="-1"])',
            ),
          ).filter((el) => !el.hasAttribute("disabled"))
        : [];
    focusables()[0]?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        requestClose();
        return;
      }
      if (e.key !== "Tab" || !panel) return;
      const list = focusables();
      if (list.length === 0) return;
      const firstEl = list[0]!;
      const lastEl = list[list.length - 1]!;
      if (e.shiftKey && document.activeElement === firstEl) {
        e.preventDefault();
        lastEl.focus();
      } else if (!e.shiftKey && document.activeElement === lastEl) {
        e.preventDefault();
        firstEl.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      prevFocusRef.current?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount/lead only
  }, [lead.id]);

  /** Persist composer fields before send so edits aren't lost. */
  const persistIfDirty = async () => {
    if (!outreach || !dirty) return;
    await props.onSaveDraft(
      outreach.id,
      { subject, body, toEmail: toEmail || null },
      { silent: true },
    );
    setSavedDraft({ subject, body, toEmail });
  };

  const run = async (key: string, fn: () => Promise<void | boolean>) => {
    setBusy(key);
    try { await fn(); } finally { setBusy(null); }
  };

  // ── CRM stage change ──
  const handleStageClick = (stage: CrmStage) => {
    // Moving to New clears methods; Contacted no longer forces a method popup.
    const nextMethods = stage === "new" ? [] : contactMethods;
    void commitStage(stage, nextMethods);
  };

  const commitStage = async (stage: CrmStage, methods: ContactMethod[]) => {
    setCrmStage(stage);
    setContactMethods(methods);
    await props.onUpdateCrm(lead.id, {
      crmStage: stage,
      contactMethods: methods,
    });
  };

  /** Toggle a contact method (multi-select). Phone/email open a journal composer. */
  const toggleMethod = async (method: ContactMethod) => {
    if (method === "email") {
      if (!contactMethods.includes("email")) {
        const next: ContactMethod[] = [...contactMethods, "email"];
        const stage = crmStage === "new" ? "contacted" : crmStage;
        await commitStage(stage, next);
      }
      setCallPrompt("email");
      setShowAddNote(true);
      setComposerKind("note");
      setNewNoteDate(todayIsoDate());
      setNewNoteText(emailSentNotePrefix(actorName));
      return;
    }
    const addedPhone = method === "phone" && !contactMethods.includes("phone");
    const next = toggleContactMethod(contactMethods, method);
    const stage =
      next.length > 0 && crmStage === "new" ? "contacted" : crmStage;
    await commitStage(stage, next);
    if (addedPhone) {
      setCallPrompt("call");
      setShowAddNote(true);
      setComposerKind("note");
      setNewNoteDate(todayIsoDate());
      setNewNoteText(phoneCallNotePrefix(actorName));
    }
  };

  const isPastNew =
    crmStage === "contacted" ||
    crmStage === "in_conversation" ||
    crmStage === "closed" ||
    crmStage === "not_interested";
  const needsMethod = isPastNew && contactMethods.length === 0;
  const outreachSent = outreach?.status === "sent";
  const hasUsableEmail = Boolean(
    (outreach?.toEmail ?? lead.emails[0] ?? "").trim(),
  );
  /** Phone/form/IG-only (no email) — log channels; email leads can still draft/send. */
  const registerOnly = isPastNew && !outreachSent && !hasUsableEmail;

  const promptingCall =
    callPrompt === "call" ||
    callPrompt === "missed" ||
    promptNote === "call" ||
    promptNote === "missed";
  const promptingEmail = callPrompt === "email";
  const promptingChannel = promptingCall || promptingEmail;

  const openComposer = (kind: "note" | "follow_up" | "task") => {
    setShowAddNote(true);
    setCallPrompt(false);
    setComposerKind(kind);
    if (kind === "follow_up") {
      setNewNoteDate(addDaysIso(7));
      setNewNoteText("Follow up");
    } else {
      setNewNoteDate(todayIsoDate());
      setNewNoteText("");
    }
  };

  /** Dismiss the post-contact note prompt and put the lead back in New. */
  const cancelContactPrompt = async () => {
    setShowAddNote(false);
    setCallPrompt(false);
    setComposerKind("note");
    setNewNoteDate(todayIsoDate());
    setNewNoteText("");
    if (props.onUndoMarkContacted) {
      await props.onUndoMarkContacted();
      return;
    }
    await commitStage("new", []);
    if (promptNote) props.onPromptNoteDone?.();
  };

  // ── Dated notes (journal) ──
  const addNote = async (variant?: "call" | "missed" | "email") => {
    const callMode = variant ?? (callPrompt || (promptNote ? promptNote : false));
    let text = newNoteText.trim();
    if (callMode === "missed") {
      text = missedCallNotePrefix(actorName).trim();
    } else if (callMode === "call" && !text) {
      text = phoneCallNotePrefix(actorName).trim();
    } else if (callMode === "email" && !text) {
      const to = (lead.emails.find((e) => e.trim()) ?? outreach?.toEmail ?? "").trim();
      text = to ? `Email sent to ${to}` : emailSentNotePrefix(actorName).trim();
    }
    if (callMode === "email") text = normalizeEmailSentNote(text);
    if (!newNoteDate || !text) return;
    const inferred = inferFollowUpKind(text);
    const isCall =
      inferred === "phone" || callMode === "call" || callMode === "missed";
    const isEmailLog = inferred === "email" || callMode === "email";
    const kind: FollowUpKind = isCall
      ? "phone"
      : isEmailLog
        ? "email"
        : composerKind === "follow_up"
          ? "follow_up"
          : composerKind === "task"
            ? "task"
            : "note";
    const bareEmail = isEmailLog && /^email sent$/i.test(text);
    const fu = withFollowUpAuthor(
      {
        id: bareEmail ? emailSentFollowUpId(lead.id, newNoteDate) : newId("fu"),
        date: newNoteDate,
        note: text,
        done: isCall || isEmailLog || kind === "note",
        kind,
      },
      actorName,
    );
    const withoutSame = bareEmail
      ? followUps.filter((f) => f.id !== fu.id)
      : followUps;
    const updated = collapseEmailSentFollowUps([...withoutSame, fu], actorName);
    setFollowUps(updated);
    setShowAddNote(false);
    setCallPrompt(false);
    setComposerKind("note");
    setNewNoteDate(todayIsoDate());
    setNewNoteText("");
    // Missed = journal only. A connected call (Save / Skip details) is what
    // advances CRM — otherwise Ready phone-only leads jumped to Contacted.
    let crmPatch: {
      followUps: FollowUp[];
      notes: null;
      crmStage?: CrmStage;
      contactMethods?: ContactMethod[];
    } = { followUps: updated, notes: null };
    if (callMode === "missed") {
      const methods = contactMethods.filter((m) => m !== "phone");
      const stage =
        methods.length === 0 && (crmStage === "contacted" || crmStage === "new")
          ? "new"
          : crmStage;
      crmPatch = {
        ...crmPatch,
        crmStage: stage,
        contactMethods: methods,
      };
      setCrmStage(stage);
      setContactMethods(methods);
    } else if (callMode === "call") {
      const methods: ContactMethod[] = contactMethods.includes("phone")
        ? contactMethods
        : [...contactMethods, "phone"];
      const stage = crmStage === "new" ? "contacted" : crmStage;
      crmPatch = {
        ...crmPatch,
        crmStage: stage,
        contactMethods: methods,
      };
      setCrmStage(stage);
      setContactMethods(methods);
    } else if (callMode === "email") {
      const methods: ContactMethod[] = contactMethods.includes("email")
        ? contactMethods
        : [...contactMethods, "email"];
      const stage = crmStage === "new" ? "contacted" : crmStage;
      crmPatch = {
        ...crmPatch,
        crmStage: stage,
        contactMethods: methods,
      };
      setCrmStage(stage);
      setContactMethods(methods);
    }
    await props.onUpdateCrm(lead.id, crmPatch);
    if (promptNote) props.onPromptNoteDone?.();
  };

  const deleteFollowUp = async (fuId: string) => {
    const removed = followUps.find((f) => f.id === fuId);
    if (!removed) return;
    const previous = followUps;
    const updated = followUps.filter((f) => f.id !== fuId);
    setFollowUps(updated);
    if (editingId === fuId) setEditingId(null);
    props.onNoteDeleted?.(removed);
    try {
      await props.onUpdateCrm(lead.id, { followUps: updated });
    } catch {
      setFollowUps(previous);
    }
  };

  const toggleFollowUpDone = async (fu: FollowUp) => {
    const nextDone = !followUpIsDone(fu.done);
    const updated = followUps.map((f) =>
      f.id === fu.id ? { ...f, done: nextDone } : f,
    );
    setFollowUps(updated);
    await props.onUpdateCrm(lead.id, { followUps: updated });
  };

  const startEditFollowUp = (fu: FollowUp) => {
    setEditingId(fu.id);
    setEditDate(fu.date);
    setEditText(fu.note);
  };

  const saveEditFollowUp = async () => {
    if (!editingId || !editDate) return;
    const updated = followUps.map((f) =>
      f.id === editingId
        ? {
            ...f,
            date: editDate,
            note: normalizeEmailSentNote(
              normalizeMissedCallNote(editText.trim()),
            ),
          }
        : f,
    );
    setFollowUps(updated);
    setEditingId(null);
    await props.onUpdateCrm(lead.id, { followUps: updated });
  };

  /** Recipient required; Send is the per-lead human gate. */
  const canSend =
    Boolean(parseRecipientEmail(toEmail)) && outreach?.status !== "uncertain";
  const subjectIssue = outreachSubjectIssue(subject);
  const sent = outreach?.status === "sent";

  return (
    // Above Leaflet panes/controls (marker ~600, control ~1000).
    <div
      data-lead-drawer=""
      className="fixed inset-0 z-[1100] flex items-stretch justify-center p-0 md:items-center md:p-4 lg:p-6"
    >
      <div
        className="absolute inset-0 bg-ink-950/70 backdrop-blur-sm"
        onClick={requestClose}
        aria-hidden
      />
      <aside
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="lead-drawer-title"
        aria-busy={lead.detailLoaded !== true}
        className={`relative flex w-full flex-col overflow-visible border-white/10 bg-ink-900 shadow-2xl max-md:h-dvh max-md:border-0 md:animate-float-up md:border ${
          mode === "info"
            ? "max-md:max-h-none md:max-h-[min(90dvh,720px)] md:max-w-[67.1rem] md:rounded-xl2"
            : "max-md:max-h-none md:h-[min(90dvh,860px)] md:max-w-[56rem] md:rounded-xl2"
        }`}
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden max-md:rounded-none md:rounded-xl2">

        {/* Header */}
        <div className="sticky top-0 z-10 flex shrink-0 flex-col gap-2 bg-ink-900/90 p-4 pt-[max(0.75rem,env(safe-area-inset-top))] backdrop-blur-xl max-md:border-b-0 md:flex-row md:items-start md:justify-between md:gap-3 md:border-b md:border-white/5 md:p-6 md:pt-6">
          <div className="flex items-center justify-between gap-2 md:hidden">
            <button
              type="button"
              onClick={requestClose}
              className="studio-icon-btn text-mist-200"
              aria-label="Close (Esc)"
              title="Close (Esc)"
            >
              <XIcon className="h-5 w-5" />
            </button>
            <div className="flex shrink-0 items-center gap-1">
              {mode === "info" ? (
                <button
                  type="button"
                  onClick={() => setTreeOpen(true)}
                  className="studio-icon-btn text-mist-400"
                  aria-label="Onboarding tree"
                  title="Onboarding"
                >
                  <TreeIcon className="h-5 w-5" />
                </button>
              ) : null}
              {props.onDeleteLead ? (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="studio-icon-btn text-mist-400"
                  aria-label={`Delete ${lead.company}`}
                >
                  <TrashIcon className="h-5 w-5" />
                </button>
              ) : null}
            </div>
          </div>
          {confirmDelete && props.onDeleteLead ? (
            <div className="flex items-center gap-2 md:hidden">
              <button
                type="button"
                onClick={() => {
                  void props.onDeleteLead!(lead.id);
                }}
                className="inline-flex min-h-11 flex-1 items-center justify-center rounded-full bg-rose-500 px-3 text-sm font-medium text-white"
              >
                Delete lead
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="inline-flex min-h-11 items-center rounded-full px-3 text-sm text-mist-300"
              >
                Cancel
              </button>
            </div>
          ) : null}
          <div className="min-w-0 flex-1 md:pr-2">
            {lead.detailLoaded !== true ? (
              <p className="sr-only" role="status">
                Loading full details
              </p>
            ) : null}
            {mode === "draft" ? (
              <>
                <h2
                  id="lead-drawer-title"
                  className="truncate font-display text-2xl font-semibold"
                >
                  Draft
                </h2>
                <p className="mt-1 truncate text-base text-mist-500">{lead.company}</p>
              </>
            ) : (
              <div className="min-w-0">
                <input
                  id="lead-drawer-title"
                  ref={companyInputRef}
                  key={`${lead.id}-company-${lead.company}`}
                  defaultValue={lead.company}
                  placeholder="Company name"
                  aria-invalid={companyInvalid}
                  aria-required
                  onChange={(e) => {
                    setCompanyDraft(e.target.value);
                    if (companyInvalid && e.target.value.trim()) {
                      setCompanyInvalid(false);
                    }
                  }}
                  onBlur={(e) => {
                    const next = e.target.value.trim();
                    if (!next) {
                      // Don't shake on blur — only on submit (Enter / close).
                      if (lead.company.trim()) {
                        e.target.value = lead.company;
                      }
                      return;
                    }
                    setCompanyInvalid(false);
                    if (next !== lead.company) {
                      void props.onUpdateCrm(lead.id, { company: next });
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter") return;
                    e.preventDefault();
                    const next = e.currentTarget.value.trim();
                    if (!next) {
                      flashCompanyRequired();
                      return;
                    }
                    setCompanyInvalid(false);
                    e.currentTarget.blur();
                    if (next !== lead.company) {
                      void props.onUpdateCrm(lead.id, { company: next });
                    }
                  }}
                  aria-label="Company name"
                  onAnimationEnd={() => setCompanyShaking(false)}
                  className={`min-h-11 w-full min-w-0 rounded-md py-1 font-display text-2xl font-semibold tracking-tight outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/70 max-md:min-h-0 max-md:py-0 max-md:text-[1.5rem] max-md:leading-tight ${
                    companyInvalid
                      ? `bg-ink-950/40 text-mist-100 ${
                          companyShaking ? "animate-field-shake" : ""
                        }`
                      : "bg-transparent text-mist-100 placeholder:text-mist-500 focus:bg-ink-950/40 focus:underline focus:decoration-aurora-400/50"
                  } disabled:cursor-not-allowed disabled:opacity-70`}
                />
                {duplicateMatches.length > 0 ? (
                  <div
                    className="mt-2 rounded-lg border border-amber-400/25 bg-amber-400/10 px-3 py-2"
                    role="status"
                    data-testid="lead-duplicate-warning"
                  >
                    <p className="text-xs font-medium text-amber-200">
                      Possible duplicate. You can keep editing and save anyway.
                    </p>
                    <ul className="mt-1 space-y-1">
                      {duplicateMatches.map((match) => (
                        <li key={match.id}>
                          <button
                            type="button"
                            className="text-left text-xs text-aurora-300 underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-aurora-400/70"
                            onClick={() => props.onOpenLead?.(match.id)}
                          >
                            {match.company || "Existing lead"} ({match.reasons.join(", ")})
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {mode === "info" ? (
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 md:hidden">
                    {lead.companyType?.trim() ? (
                      <span className="text-sm text-mist-400">{lead.companyType}</span>
                    ) : null}
                    <CrmStagePill stage={crmStage} />
                  </div>
                ) : null}
              </div>
            )}
          </div>
          <div className="hidden shrink-0 items-center gap-1 md:flex">
            {props.onDeleteLead ? (
              confirmDelete ? (
                <div className="mr-1 flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      void props.onDeleteLead!(lead.id);
                    }}
                    className="rounded-full bg-rose-400 px-3 py-1.5 text-xs font-medium text-on-accent hover:bg-rose-300"
                  >
                    Delete lead
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="rounded-full px-2 py-1.5 text-xs text-mist-400 hover:text-mist-100"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="rounded-lg p-2 text-mist-500 transition-colors hover:bg-rose-400/10 hover:text-rose-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-400/60 disabled:opacity-50"
                    aria-label={
                      `Delete ${lead.company}`
                    }
                    title="Delete lead"
                  >
                    <TrashIcon className="h-5 w-5" />
                  </button>
              )
            ) : null}
            {leadHasEmailThread(lead) ? (
              <a
                href={
                  lead.emailThreadUrl && !isHermesConversationUrl(lead.emailThreadUrl)
                    ? lead.emailThreadUrl
                    : leadConversationUrl(
                        typeof window !== "undefined"
                          ? window.location.origin
                          : "http://localhost:3000",
                        lead.id,
                        lead.boardId,
                      )
                }
                className="rounded-lg p-2 text-mist-500 transition-colors hover:bg-white/5 hover:text-aurora-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-aurora-400/70"
                aria-label="Open conversation"
                title="Open conversation"
              >
                <MailIcon className="h-5 w-5" />
              </a>
            ) : null}
            {mode === "info" ? (
              <button
                type="button"
                onClick={() => setTreeOpen(true)}
                className="rounded-lg p-2 text-mist-500 transition-colors hover:bg-white/5 hover:text-aurora-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-aurora-400/70"
                aria-label="Onboarding tree"
                title="Onboarding"
              >
                <TreeIcon className="h-5 w-5" />
              </button>
            ) : null}
          </div>
        </div>

        <div
          className={
            mode === "info"
              ? "flex min-h-0 flex-1 flex-col overflow-hidden"
              : "min-h-0 flex-1 space-y-5 overflow-y-auto p-5 sm:p-6"
          }
        >
          {mode === "info" ? (
            <>
          <div className="shrink-0 px-4 pb-3 md:hidden">
            <div className="grid grid-cols-4 gap-2">
              {(
                [
                  {
                    label: "Call",
                    icon: <PhoneIcon className="h-5 w-5" />,
                    href: lead.phones.find((p) => p.trim())
                      ? `tel:${lead.phones.find((p) => p.trim())}`
                      : null,
                  },
                  {
                    label: "Email",
                    icon: <MailIcon className="h-5 w-5" />,
                    href: lead.emails.find((e) => e.trim())
                      ? `mailto:${lead.emails.find((e) => e.trim())}`
                      : null,
                  },
                  {
                    label: "Website",
                    icon: <GlobeIcon className="h-5 w-5" />,
                    href: isUsableWebsite(lead.website) ? lead.website : null,
                    external: true,
                  },
                  {
                    label: "Chat",
                    icon: <HistoryIcon className="h-5 w-5" />,
                    href: leadHasEmailThread(lead)
                      ? lead.emailThreadUrl &&
                        !isHermesConversationUrl(lead.emailThreadUrl)
                        ? lead.emailThreadUrl
                        : leadConversationUrl(
                            typeof window !== "undefined"
                              ? window.location.origin
                              : "http://localhost:3000",
                            lead.id,
                            lead.boardId,
                          )
                      : null,
                  },
                ] as const
              ).map((action) =>
                action.href ? (
                  <a
                    key={action.label}
                    href={action.href}
                    target={"external" in action && action.external ? "_blank" : undefined}
                    rel={"external" in action && action.external ? "noreferrer" : undefined}
                    className="flex min-h-11 flex-col items-center gap-1 text-[12px] font-medium text-aurora-300"
                    aria-label={action.label === "Chat" ? "Open conversation" : action.label}
                  >
                    <span className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-aurora-400/15">
                      {action.icon}
                    </span>
                    {action.label === "Chat" ? "Conversation" : action.label}
                  </a>
                ) : (
                  <button
                    key={action.label}
                    type="button"
                    onClick={() =>
                      toast(
                        "err",
                        action.label === "Chat"
                          ? "No conversation yet."
                          : `No ${action.label.toLowerCase()} on this lead.`,
                      )
                    }
                    className="flex min-h-11 flex-col items-center gap-1 text-[12px] font-medium text-mist-500"
                    aria-label={action.label === "Chat" ? "Open conversation" : action.label}
                  >
                    <span className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-white/5">
                      {action.icon}
                    </span>
                    {action.label === "Chat" ? "Conversation" : action.label}
                  </button>
                ),
              )}
            </div>
          </div>
          <div className="flex shrink-0 gap-1 border-b border-stroke px-3 py-2 sm:hidden">
            <button
              type="button"
              onClick={() => setMobileTab("details")}
              className={`min-h-11 flex-1 rounded-full px-3 text-sm font-medium ${
                mobileTab === "details"
                  ? "bg-aurora-400 text-on-accent"
                  : "text-mist-300"
              }`}
            >
              Details
            </button>
            <button
              type="button"
              onClick={() => setMobileTab("notes")}
              className={`min-h-11 flex-1 rounded-full px-3 text-sm font-medium ${
                mobileTab === "notes"
                  ? "bg-aurora-400 text-on-accent"
                  : "text-mist-300"
              }`}
            >
              Notes & Activity
            </button>
          </div>
          <div className="grid min-h-0 flex-1 overflow-hidden sm:grid-cols-[minmax(0,1.25fr)_minmax(15rem,0.9fr)]">
          <div className={`min-h-0 min-w-0 space-y-6 overflow-y-auto p-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] md:p-6 ${mobileTab === "notes" ? "hidden sm:block" : ""}`}>
          {/* CRM Stage picker */}
          <section className="min-w-0">
            <div className="mb-4 overflow-hidden rounded-xl bg-ink-950/45 md:hidden">
              <button
                type="button"
                onClick={() => setStageSheet(true)}
                className="flex min-h-11 w-full items-center justify-between px-4 text-left"
              >
                <span className="text-base text-mist-100">Stage</span>
                <span className="text-base text-mist-400">{crmStageLabel(crmStage)}</span>
              </button>
              {crmStage !== "new" && crmStage !== "in_conversation" ? (
                <button
                  type="button"
                  onClick={() => setMethodSheet(true)}
                  className="flex min-h-11 w-full items-center justify-between border-t border-white/5 px-4 text-left"
                >
                  <span className="text-base text-mist-100">Reached via</span>
                  <span className="max-w-[55%] truncate text-base text-mist-400">
                    {contactMethods.length
                      ? contactMethods
                          .map(
                            (m) =>
                              CONTACT_METHODS.find((c) => c.method === m)?.label ?? m,
                          )
                          .join(", ")
                      : "Choose"}
                  </span>
                </button>
              ) : null}
              {crmStage === "in_conversation" ? (
                <button
                  type="button"
                  onClick={() => setStepSheet(true)}
                  className="flex min-h-11 w-full items-center justify-between border-t border-white/5 px-4 text-left"
                >
                  <span className="text-base text-mist-100">Where they are</span>
                  <span className="max-w-[55%] truncate text-base text-mist-400">
                    {CONVERSATION_STEPS.find((s) => s.id === conversationStep)?.label ??
                      "Choose"}
                  </span>
                </button>
              ) : null}
            </div>
            <div className="hidden md:block">
            <SectionLabel>Sales stage</SectionLabel>
            <div className="flex min-w-0 flex-wrap gap-2">
              {CRM_STAGES.map(({ stage, label, color }) => (
                  <button key={stage}
                    type="button"
                    onClick={() => handleStageClick(stage)}
                    className={`inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-3 text-sm font-medium ring-1 ring-inset transition-all disabled:opacity-60 ${
                      crmStage === stage
                        ? color
                        : "bg-white/5 text-mist-500 ring-white/10 hover:text-mist-300"
                    }`}
                  >
                    {label}
                  </button>
              ))}
            </div>

            {/* How contacted — skip In Conversation (collaborators already reached). */}
            {crmStage !== "new" && crmStage !== "in_conversation" && (
              <div className="mt-3 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5">
                <p className="text-sm font-medium text-mist-400">
                  {needsMethod ? "How did you reach them?" : "Reached via"}
                </p>
                <div className="mt-1.5">
                  <ContactMethodChips
                    selected={contactMethods}
                    onToggle={(m) => void toggleMethod(m)}
                  />
                </div>
              </div>
            )}

            {crmStage === "in_conversation" ? (
              <div className="mt-3 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5">
                <p className="text-sm font-medium text-mist-400">Where they are</p>
                <div className="mt-1.5">
                  <ConversationStepChips
                    selected={conversationStep}
                    onSelect={(next) => {
                      setConversationStep(next);
                      void props.onUpdateCrm(lead.id, {
                        crmStage: "in_conversation",
                        conversationStep: next,
                        conversationStepAt: todayIsoDate(),
                      });
                    }}
                  />
                </div>
              </div>
            ) : null}
            </div>
          </section>

          {/* Contact info — all fields editable */}
          <section className="grid min-w-0 gap-2.5 max-md:gap-0 max-md:overflow-hidden max-md:rounded-xl max-md:bg-ink-950/45">
              <EditableInfoRow
                icon={<GlobeIcon className="h-4 w-4" />}
                label="Website"
                defaultValue={lead.website ?? ""}
                fieldKey={`${lead.id}-website-${lead.website ?? ""}`}
                placeholder="https://…"
                phoneEllipsis
                trailing={
                  isUsableWebsite(lead.website) ? (
                    <a
                      href={lead.website!}
                      target="_blank"
                      rel="noreferrer"
                      title={`Open ${displayWebsite(lead.website)}`}
                      aria-label={`Open ${displayWebsite(lead.website)}`}
                      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-mist-500 transition-colors hover:bg-white/5 hover:text-aurora-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-aurora-400/70 md:h-8 md:w-8"
                    >
                      <ExternalLinkIcon className="h-4 w-4 md:h-3.5 md:w-3.5" />
                    </a>
                  ) : null
                }
                onSave={(raw) => {
                  const next = raw.trim() || null;
                  if (next !== (lead.website ?? null)) {
                    void props.onUpdateCrm(lead.id, { website: next });
                  }
                }}
              />
            <EditableInfoRow
              icon={<BuildingIcon className="h-4 w-4" />}
              label="Company type"
              defaultValue={lead.companyType ?? ""}
              fieldKey={`${lead.id}-ctype-${lead.companyType ?? ""}`}
              placeholder="Company type — e.g. Pharmacy"
              onSave={(raw) => {
                const next = raw.trim() || null;
                if (next !== (lead.companyType ?? null)) {
                  void props.onUpdateCrm(lead.id, { companyType: next });
                }
              }}
            />
            <EmailsEditor
              key={`${lead.id}-emails-${lead.emails.join(",")}`}
              emails={lead.emails}
              onSave={(next) => {
                if (next.join("\0") !== lead.emails.join("\0")) {
                  void props.onUpdateCrm(lead.id, { emails: next });
                }
              }}
            />
            <EditableInfoRow
              icon={<PhoneIcon className="h-4 w-4" />}
              label="Phones"
              defaultValue={lead.phones.join(", ")}
              fieldKey={`${lead.id}-phones-${lead.phones.join(",")}`}
              placeholder="Phone number"
              onSave={(raw) => {
                const next = parseList(raw);
                if (next.join("\0") !== lead.phones.join("\0")) {
                  void props.onUpdateCrm(lead.id, { phones: next });
                }
              }}
            />
            <EditableInfoRow
              icon={<PinIcon className="h-4 w-4" />}
              label="Location"
              defaultValue={lead.location ?? ""}
              fieldKey={`${lead.id}-loc-${lead.location ?? ""}`}
              placeholder="City, region"
              onSave={(raw) => {
                const next = raw.trim() || null;
                if (next !== (lead.location ?? null)) {
                  void props.onUpdateCrm(lead.id, { location: next });
                }
              }}
            />
          </section>
          <section>
            <SectionLabel>About</SectionLabel>
            {lead.detailLoaded !== true ? (
              <LeadDrawerPendingSkeleton variant="about" />
            ) : (
              <AutoGrowAbout
                key={`${lead.id}-about-${lead.aboutBlurb ?? ""}`}
                defaultValue={lead.aboutBlurb ?? ""}
                onSave={(raw) => {
                  const next = raw.trim() || null;
                  if (next !== (lead.aboutBlurb ?? null)) {
                    void props.onUpdateCrm(lead.id, { aboutBlurb: next });
                  }
                }}
              />
            )}
          </section>
          {crmStage === "closed" ? (
            <LeadDocuments
              leadId={lead.id}
            />
          ) : null}
          </div>

          {/* Notes column — grows independently so the left profile stays readable */}
          <aside
            ref={notesPaneRef}
            className={`flex min-h-0 flex-col border-t border-stroke bg-ink-950/40 sm:border-l sm:border-t-0 ${
              mobileTab === "details" ? "hidden sm:flex" : ""
            }`}
          >
            <div className="flex shrink-0 flex-col gap-2 border-b border-white/5 px-4 py-3 max-md:hidden sm:flex-row sm:items-center sm:justify-between">
              <SectionLabel className="mb-0 shrink-0">Notes</SectionLabel>
              <div className={noteActionRowClass}>
                  <button
                    type="button"
                    onClick={() => openComposer("note")}
                    className={noteActionClass("amber")}
                  >
                    Add Note
                  </button>
                  <button
                    type="button"
                    onClick={() => openComposer("follow_up")}
                    className={noteActionClass("violet")}
                  >
                    Follow up
                  </button>
                  <button
                    type="button"
                    onClick={() => openComposer("task")}
                    className={noteActionClass("aurora")}
                  >
                    Add Task
                  </button>
                  <button
                    type="button"
                    onClick={() => void addNote("missed")}
                    className={noteActionClass("mist")}
                  >
                    Missed call
                  </button>
              </div>
            </div>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
              {lead.detailLoaded !== true ? (
                <LeadDrawerPendingSkeleton
                  variant="notes"
                  noteRows={Math.max(2, followUps.length)}
                />
              ) : (
                <>
              {lead.notes?.trim() && followUps.length === 0 && (
                <p className="text-sm leading-relaxed text-mist-400">
                  <span className="font-semibold text-mist-200">Earlier note:</span>{" "}
                  {lead.notes.trim()}
                </p>
              )}

              {promptingCall ? (
                <div className="rounded-xl border border-aurora-400/25 bg-aurora-400/10 px-3 py-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-aurora-200">
                        Log the call
                      </p>
                    </div>
                    {props.onUndoMarkContacted || promptingChannel ? (
                      <button
                        type="button"
                        disabled={busy === "undo-contact"}
                        onClick={() =>
                          void run("undo-contact", () => cancelContactPrompt())
                        }
                        className="inline-flex min-h-11 shrink-0 items-center rounded-full border border-white/15 bg-ink-950/40 px-3 text-sm font-medium text-mist-200 transition-colors hover:border-amber-400/40 hover:bg-amber-400/10 hover:text-amber-100 disabled:opacity-50 md:min-h-0 md:px-2.5 md:py-1 md:text-[11px]"
                      >
                        {busy === "undo-contact" ? (
                          <Spinner className="h-3 w-3" />
                        ) : (
                          "Cancel"
                        )}
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {showAddNote && (
                <div
                  className={`space-y-2 rounded-xl border p-3 max-md:hidden ${
                    composerKind === "task"
                      ? "border-aurora-400/35 bg-aurora-400/10"
                      : "border-white/10 bg-ink-900/60"
                  }`}
                >
                  {composerKind === "task" ? (
                    <p className="text-xs font-medium text-aurora-200">
                      What they expect from us
                    </p>
                  ) : null}
                  <DatePicker
                    label={
                      promptingCall
                        ? "Call date"
                        : promptingEmail
                          ? "Email date"
                          : composerKind === "follow_up"
                            ? "Follow up on"
                            : composerKind === "task"
                              ? "Due"
                              : "Date"
                    }
                    value={newNoteDate}
                    onChange={setNewNoteDate}
                  />
                  <textarea
                    ref={noteInputRef}
                    value={newNoteText}
                    onChange={(e) => setNewNoteText(e.target.value)}
                    rows={3}
                    placeholder={
                      promptingCall
                        ? "how the conversation went…"
                        : promptingEmail
                          ? "what you sent…"
                          : composerKind === "follow_up"
                            ? "Follow up"
                            : composerKind === "task"
                              ? "Proposal, callback, pricing…"
                              : "What happened…"
                    }
                    className="w-full resize-y rounded-lg border border-white/10 bg-ink-950/60 px-3 py-2 text-base text-mist-100 outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/70 placeholder:text-mist-600 focus:border-aurora-400/60 md:text-sm"
                  />
                  <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => void addNote()}
                        disabled={
                          !newNoteDate || !newNoteText.trim()
                        }
                        className="inline-flex min-h-11 items-center rounded-full bg-aurora-400 px-4 text-sm font-medium text-on-accent disabled:opacity-40 md:min-h-0 md:px-3 md:py-1 md:text-xs"
                      >
                        Save
                      </button>
                    {promptingCall ? (
                        <button
                          type="button"
                          onClick={() => void addNote("missed")}
                          disabled={!newNoteDate}
                          className="inline-flex min-h-11 items-center rounded-full border border-white/15 px-4 text-sm font-medium text-mist-400 hover:bg-white/5 disabled:opacity-40 md:min-h-0 md:px-3 md:py-1 md:text-xs"
                        >
                          Missed call
                        </button>
                    ) : null}
                    {promptingChannel ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            if (promptingCall) {
                              void addNote("call");
                              return;
                            }
                            if (promptingEmail) {
                              void addNote("email");
                              return;
                            }
                          }}
                          className="inline-flex min-h-11 items-center rounded-full border border-white/10 px-4 text-sm text-mist-500 hover:text-mist-300 md:min-h-0 md:px-3 md:py-1 md:text-xs"
                        >
                          Skip details
                        </button>
                        <button
                          type="button"
                          disabled={busy === "undo-contact"}
                          onClick={() =>
                            void run("undo-contact", () => cancelContactPrompt())
                          }
                          title={
                            "Cancel and move lead back to New"
                          }
                          className="ml-auto inline-flex min-h-11 items-center rounded-full border border-rose-400/35 px-4 text-sm font-medium text-rose-200 hover:bg-rose-400/10 disabled:opacity-50 md:min-h-0 md:px-3 md:py-1 md:text-xs"
                        >
                          {busy === "undo-contact" ? (
                            <Spinner className="h-3 w-3" />
                          ) : (
                            "Cancel"
                          )}
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setShowAddNote(false);
                          setCallPrompt(false);
                          setComposerKind("note");
                          setNewNoteText("");
                          setNewNoteDate(todayIsoDate());
                        }}
                        className="inline-flex min-h-11 items-center rounded-full border border-white/10 px-4 text-sm text-mist-500 hover:text-mist-300 md:min-h-0 md:px-3 md:py-1 md:text-xs"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </div>
              )}

              {followUps.length === 0 && !showAddNote ? (
                deletedNote ? null : (
                <p className="text-sm text-mist-500">
                  No notes yet.
                </p>
                )
              ) : (
                <JournalEntries
                  followUps={followUps}
                  editingId={editingId}
                  editDate={editDate}
                  editText={editText}
                  onEditDate={setEditDate}
                  onEditText={setEditText}
                  onStartEdit={startEditFollowUp}
                  onSaveEdit={() => void saveEditFollowUp()}
                  notesLastSeenAt={props.notesLastSeenAt}
                  viewer={props.viewer}
                  onCancelEdit={() => setEditingId(null)}
                  onDelete={(id) => void deleteFollowUp(id)}
                  onToggleDone={(fu) => void toggleFollowUpDone(fu)}
                />
              )}
                </>
              )}
            </div>
            <div className="shrink-0 border-t border-stroke bg-ink-900 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:hidden">
              <div className="mb-2 flex gap-2 overflow-x-auto">
                <button
                  type="button"
                  onClick={() => openComposer("follow_up")}
                  className="inline-flex min-h-11 shrink-0 items-center rounded-full px-3 text-sm text-mist-300"
                >
                  Follow up
                </button>
                <button
                  type="button"
                  onClick={() => openComposer("task")}
                  className="inline-flex min-h-11 shrink-0 items-center rounded-full px-3 text-sm text-mist-300"
                >
                  Task
                </button>
                <button
                  type="button"
                  onClick={() => void addNote("missed")}
                  className="inline-flex min-h-11 shrink-0 items-center rounded-full px-3 text-sm text-mist-300"
                >
                  Missed call
                </button>
              </div>
              <div className="flex items-end gap-2">
                <textarea
                  value={newNoteText}
                  onChange={(e) => setNewNoteText(e.target.value)}
                  onFocus={() => {
                    if (!showAddNote) setShowAddNote(true);
                  }}
                  rows={1}
                  placeholder="Add note"
                  aria-label="Add note"
                  className="min-h-11 min-w-0 flex-1 resize-none rounded-2xl bg-ink-950/70 px-3 py-2.5 text-base text-mist-100 outline-none placeholder:text-mist-500 focus-visible:ring-2 focus-visible:ring-aurora-400/70"
                />
                <button
                  type="button"
                  onClick={() => void addNote()}
                  disabled={!newNoteText.trim()}
                  className="inline-flex min-h-11 items-center rounded-full bg-aurora-400 px-4 text-sm font-medium text-on-accent disabled:opacity-40"
                >
                  Add
                </button>
              </div>
            </div>
          </aside>
          </div>
            </>
          ) : (
            <>
          {/* Draft / register composer */}
          <section>
            <div className="mb-4 flex items-center justify-between">
              <h3 className="font-display text-lg font-semibold">
                {registerOnly ? "Outreach log" : "Email"}
              </h3>
              {outreach && !sent && !registerOnly ? (
                  <button
                    onClick={() =>
                      run("draft", async () => {
                        await props.onDraft(lead.id);
                      })
                    }
                    disabled={busy === "draft"}
                    title="Rewrite this draft"
                    className="inline-flex items-center gap-1 rounded-full border border-white/15 px-2.5 py-1 text-xs text-mist-300 transition-colors hover:bg-white/5 disabled:opacity-40"
                  >
                  {busy === "draft" ? <Spinner className="h-3 w-3" /> : <SparkIcon className="h-3.5 w-3.5" />}
                  Regenerate
                </button>
              ) : null}
            </div>

            {registerOnly && !outreach ? (
              <div className="space-y-3">
                <p className="text-sm text-mist-300">
                  No email on this lead — log how you reached them below. Add an
                  email in Lead info if you want to draft and send later.
                </p>
                <div className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5">
                  <p className="text-sm font-medium text-mist-400">
                    {needsMethod
                      ? "Select how you reached them"
                      : "Contact channels"}
                  </p>
                  <div className="mt-2">
                    <ContactMethodChips
                      selected={contactMethods}
                      onToggle={(m) => void toggleMethod(m)}
                    />
                  </div>
                </div>
                <p className="text-xs text-mist-500">
                  Use the lead card to add dated notes anytime.
                </p>
              </div>
            ) : !outreach ? (
              <div className="text-center">
                <p className="text-sm text-mist-300">
                  No draft yet. Generate a personalized first email for this lead.
                </p>
                  <button
                    onClick={() =>
                      run("draft", async () => {
                        await props.onDraft(lead.id);
                      })
                    }
                    disabled={busy === "draft"}
                    className="btn-primary mt-4"
                  >
                    {busy === "draft" ? <Spinner className="h-4 w-4" /> : <SparkIcon className="h-4 w-4" />}
                    Draft outreach
                  </button>
              </div>
            ) : lead.detailLoaded !== true ? (
              <div
                className="space-y-3"
                role="status"
                aria-busy="true"
                aria-label="Loading email draft"
              >
                <FieldMini label="To">
                  <input
                    value={toEmail}
                    onChange={(e) => setToEmail(e.target.value)}
                    disabled
                    placeholder="name@company.com"
                    className="min-h-11 w-full rounded-lg border border-white/10 bg-ink-900/60 px-3 py-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/70 disabled:opacity-60 md:min-h-0 md:text-sm"
                  />
                </FieldMini>
                <FieldMini label="Subject">
                  <Bone className="h-10 w-full" />
                </FieldMini>
                <FieldMini label="Body">
                  <LeadDrawerPendingSkeleton variant="email" />
                </FieldMini>
              </div>
            ) : (
              <div className="space-y-3">
                <FromSenderPill profileId={props.profileId} />
                <FieldMini label="To">
                  <input
                    value={toEmail}
                    onChange={(e) => setToEmail(e.target.value)}
                    onBlur={() => {
                      const next = parseRecipientEmail(toEmail);
                      if (toEmail.trim() && !next) {
                        setToEmail("");
                        if (lead.emails.some((e) => e.trim())) {
                          void props.onUpdateCrm(lead.id, {
                            emails: sanitizeEmailList(lead.emails),
                          });
                        }
                      } else if (next && next !== toEmail.trim()) {
                        setToEmail(next);
                      } else if (toEmail.trim() && !next) {
                        toast(
                          "err",
                          "Not a real address (needs name@example.com). It will be removed.",
                        );
                      }
                    }}
                    disabled={sent}
                    placeholder="name@company.com"
                    aria-invalid={
                      toEmail.trim() && !parseRecipientEmail(toEmail)
                        ? true
                        : undefined
                    }
                    className="min-h-11 w-full rounded-lg border border-white/10 bg-ink-900/60 px-3 py-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/70 focus:border-aurora-400/60 disabled:opacity-60 md:min-h-0 md:text-sm"
                  />
                </FieldMini>
                <FieldMini label="Subject">
                  <input
                    value={subject}
                    onChange={(e) => {
                      setSubject(e.target.value);
                    }}
                    onBlur={() => {
                      if (!sent && subjectIssue) toast("err", subjectIssue);
                    }}
                    disabled={sent}
                    aria-invalid={!sent && subjectIssue ? true : undefined}
                    className="min-h-11 w-full rounded-lg border border-white/10 bg-ink-900/60 px-3 py-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/70 focus:border-aurora-400/60 disabled:opacity-60 md:min-h-0 md:text-sm"
                  />
                </FieldMini>
                <FieldMini label="Body">
                  {sent ? (
                    <div
                      className="min-h-[6rem] rounded-lg border border-white/10 bg-ink-900/60 px-3 py-2 font-sans text-sm leading-relaxed text-mist-200 opacity-60 [&_b]:font-semibold [&_strong]:font-semibold [&_em]:italic [&_i]:italic [&_u]:underline [&_ul]:my-1 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-1 [&_ol]:list-decimal [&_ol]:pl-5"
                      dangerouslySetInnerHTML={{
                        __html: normalizePitchHtml(body),
                      }}
                    />
                  ) : (
                      <PitchEditor
                        value={body}
                        onChange={(html) => setBody(html)}
                        placeholder="Email body…"
                      />
                  )}
                </FieldMini>

                {sent ? (
                  <div className="space-y-4 pt-1">
                    <div>
                      <p className="mb-2 text-center text-xs font-medium uppercase tracking-widest text-mist-500">
                        Delivery outcome
                      </p>
                      <div className="flex flex-wrap justify-center gap-2">
                        {(
                          [
                            { id: "sent", label: "Delivered" },
                            { id: "replied", label: "Replied" },
                          ] as const
                        ).map((opt) => {
                          const status = outreach.deliveryStatus ?? "unknown";
                          const active =
                            status === opt.id ||
                            (opt.id === "sent" && status === "delivered");
                          return (
                              <button key={opt.id}
                                type="button"
                                disabled={busy === "delivery"}
                                onClick={() =>
                                  run("delivery", () =>
                                    props.onSetDelivery(outreach.id, opt.id),
                                  )
                                }
                                className={`rounded-full px-3 py-1.5 text-xs font-medium ring-1 ring-inset transition-colors disabled:opacity-50 ${
                                  active
                                    ? opt.id === "replied"
                                      ? "bg-sky-500/15 text-sky-300 ring-sky-400/30"
                                      : "bg-aurora-400/15 text-aurora-300 ring-aurora-400/30"
                                    : "text-mist-400 ring-white/10 hover:bg-white/5 hover:text-mist-100"
                                }`}
                              >
                                {opt.label}
                              </button>
                          );
                        })}
                      </div>
                    </div>
                    <div className="text-center text-xs text-mist-400">
                      {props.openTrackingAvailable ? (
                        <>
                          <p>
                            First opened{" "}
                            <span className="text-mist-200">
                              {outreach.firstOpenedAt
                                ? new Date(outreach.firstOpenedAt).toLocaleString()
                                : "—"}
                            </span>
                          </p>
                          <p className="mt-1">
                            Opens{" "}
                            <span className="tabular-nums text-mist-200">
                              {outreach.openCount ?? 0}
                            </span>
                            {" · "}
                            Real{" "}
                            <span className="tabular-nums text-mist-200">
                              {outreach.realOpenCount ?? 0}
                            </span>
                          </p>
                          <p className="mt-1">
                            Last opened{" "}
                            <span className="text-mist-200">
                              {outreach.lastOpenedAt || outreach.firstOpenedAt
                                ? new Date(
                                    outreach.lastOpenedAt ??
                                      outreach.firstOpenedAt ??
                                      "",
                                  ).toLocaleString()
                                : "—"}
                            </span>
                          </p>
                        </>
                      ) : (
                        <p>Opens not tracked</p>
                      )}
                    </div>
                  </div>
                ) : null}


                {!sent && registerOnly ? (
                  <p className="rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-mist-400">
                    No email on this lead — register contact channels above, or
                    add an address in Lead info to unlock Send.
                  </p>
                ) : null}

                {!sent && !registerOnly && (
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() =>
                          run("save", async () => {
                            await props.onSaveDraft(outreach.id, {
                              subject,
                              body,
                              toEmail: toEmail || null,
                            });
                            setSavedDraft({ subject, body, toEmail });
                          })
                        }
                        disabled={busy === "save"}
                        className="inline-flex items-center gap-1.5 rounded-full border border-white/15 px-4 py-2 text-sm text-mist-100 transition-colors hover:bg-white/5 disabled:opacity-50"
                      >
                        {busy === "save" ? <Spinner className="h-3.5 w-3.5" /> : null}
                        Save draft
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void (async () => {
                            if (busy === "send") return;
                            if (subjectIssue) {
                              toast("err", subjectIssue);
                              return;
                            }
                            try {
                              await persistIfDirty();
                            } catch (e) {
                              toast(
                                "err",
                                (e as Error).message ||
                                  "Could not save the draft. Try again.",
                              );
                              return;
                            }
                            // Close immediately — progress lives on the studio toast.
                            onClose();
                            void props.onSend(outreach.id);
                          })()
                        }
                        disabled={!canSend || Boolean(subjectIssue) || busy === "send"}
                        title={
                          !toEmail
                              ? "Add a recipient email first"
                              : undefined
                        }
                        className="btn-primary"
                      >
                      <ArrowIcon className="h-4 w-4" />
                      {capabilities.canSendEmail ? "Send email" : "Send (simulate)"}
                    </button>
                  </div>
                )}

                {!capabilities.canSendEmail && !sent && !registerOnly && (
                  <p className="text-xs text-mist-500">
                    No email provider configured — sending is simulated and won&apos;t
                    actually deliver. Add a Resend or SMTP key in Settings.
                  </p>
                )}
              </div>
            )}
          </section>
            </>
          )}
        </div>
        </div>
        <MobileSheet open={stageSheet} title="Stage" onClose={() => setStageSheet(false)}>
          {CRM_STAGES.map(({ stage, label }) => (
            <SheetChoice
              key={stage}
              label={label}
              selected={crmStage === stage}
              onClick={() => {
                handleStageClick(stage);
                setStageSheet(false);
              }}
            />
          ))}
        </MobileSheet>
        <MobileSheet open={methodSheet} title="Reached via" onClose={() => setMethodSheet(false)}>
          {CONTACT_METHODS.map(({ method, label }) => (
            <SheetChoice
              key={method}
              label={label}
              selected={contactMethods.includes(method)}
              onClick={() => void toggleMethod(method)}
            />
          ))}
        </MobileSheet>
        <MobileSheet open={stepSheet} title="Where they are" onClose={() => setStepSheet(false)}>
          {CONVERSATION_STEPS.map((step) => (
            <SheetChoice
              key={step.id}
              label={step.label}
              selected={conversationStep === step.id}
              onClick={() => {
                setConversationStep(step.id);
                void props.onUpdateCrm(lead.id, {
                  crmStage: "in_conversation",
                  conversationStep: step.id,
                  conversationStepAt: todayIsoDate(),
                });
                setStepSheet(false);
              }}
            />
          ))}
        </MobileSheet>
        <button
          type="button"
          onClick={requestClose}
          className="absolute z-30 hidden h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-ink-800 text-mist-200 shadow-lg transition-colors hover:bg-ink-700 hover:text-mist-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-aurora-400/70 md:-right-4 md:-top-4 md:flex"
          aria-label="Close (Esc)"
          title="Close (Esc)"
        >
          <XIcon className="h-4 w-4" />
        </button>
      </aside>
      {treeOpen ? (
        <OnboardingTreeDialog
          lead={lead}
          onClose={() => setTreeOpen(false)}
          onSetDone={(leadTree, activationDate) => {
            void props.onUpdateCrm(
              lead.id,
              activationDate
                ? {
                    leadTree,
                    customFields: {
                      ...(lead.customFields ?? {}),
                      [ACTIVATION_FIELD]: activationDate,
                    },
                  }
                : { leadTree },
            );
          }}
        />
      ) : null}
    </div>
  );
}

// ─── Small helpers ────────────────────────────────────────────────────────────

/**
 * Controlled field with a local draft. Server/poll updates only replace the
 * text while the user is not editing it, and a dirty draft is saved on blur,
 * Enter, and when the drawer unmounts (Escape / switching leads skip blur).
 * `onSave` may return a warning; the typed text then stays in the field so
 * nothing silently disappears.
 */

const EMAIL_ROW_INPUT =
  "min-h-11 min-w-0 flex-1 bg-transparent text-base text-mist-100 outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/70 placeholder:text-mist-500 disabled:cursor-not-allowed disabled:opacity-70 md:min-h-0 md:text-sm";

function EmailsEditor({
  emails,
  onSave,
  disabled = false,
}: {
  emails: string[];
  onSave: (emails: string[]) => void;
  disabled?: boolean;
}) {
  const [rows, setRows] = useState(emails);
  const [focusIndex, setFocusIndex] = useState<number | null>(null);
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const { toast } = useToast();

  const commit = (nextRows: string[]) => {
    const typed = nextRows.flatMap(parseList);
    const next = sanitizeEmailList(typed);
    const rejected = typed.filter((t) => t.trim() && !parseRecipientEmail(t));
    setRows(next);
    const nextWarning = rejected.length
      ? `Not saved — not a valid email: ${rejected.join(", ")}`
      : null;
    if (nextWarning) toast("err", nextWarning);
    if (next.join("\0") !== emails.join("\0")) onSave(next);
    return next;
  };

  const shown = rows.length > 0 ? rows : [""];
  const atCap = rows.filter((row) => row.trim()).length >= MAX_LEAD_EMAILS;

  useEffect(() => {
    if (focusIndex == null) return;
    inputRefs.current[focusIndex]?.focus();
    setFocusIndex(null);
  }, [focusIndex, shown.length]);

  return (
    <div className="flex min-w-0 max-w-full flex-col gap-1 max-md:border-b max-md:border-white/5 max-md:px-4 max-md:py-2.5">
      <p className="text-xs font-medium text-mist-500 md:hidden">Email</p>
      <div className="flex min-w-0 items-start gap-3 text-sm text-mist-100">
        <span className="hidden shrink-0 py-1.5 text-mist-500 md:inline" aria-hidden>
          <MailIcon className="h-4 w-4" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          {shown.map((email, i) => (
            <div
              key={i}
              className="flex min-h-11 min-w-0 items-center gap-1.5 max-md:px-0 max-md:py-0 md:rounded-lg md:border md:border-white/10 md:bg-ink-950/40 md:px-2.5 md:py-1.5 md:focus-within:border-aurora-400/50"
            >
              <input
                ref={(node) => {
                  inputRefs.current[i] = node;
                }}
                value={email}
                onChange={(e) => {
                  const value = e.target.value;
                  setRows((prev) => {
                    const base = prev.length > 0 ? prev : [""];
                    return base.map((row, j) => (j === i ? value : row));
                  });
                }}
                onBlur={(e) => {
                  const base = rows.length > 0 ? rows : [""];
                  const next = base.map((row, j) => (j === i ? e.target.value : row));
                  commit(next);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
                placeholder={i === 0 ? "name@company.com" : "another@company.com"}
                aria-label={
                  i === 0 && shown.length > 1
                    ? "Primary email"
                    : `Email ${i + 1}`
                }
                disabled={disabled}
                className={EMAIL_ROW_INPUT}
              />
              {shown.length > 1 && i === 0 ? (
                <span className="shrink-0 rounded-md bg-aurora-400/15 px-2 py-0.5 text-[11px] font-medium text-aurora-300">
                  Primary
                </span>
              ) : null}
              {shown.length > 1 && i > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    const base = rows.length > 0 ? rows : [""];
                    const next = [base[i], ...base.filter((_, j) => j !== i)];
                    setRows(next);
                    commit(next);
                  }}
                  disabled={disabled}
                  className="inline-flex shrink-0 items-center self-stretch rounded-md px-2 text-[11px] font-medium text-mist-400 transition-colors hover:bg-white/5 hover:text-mist-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-aurora-400/70 disabled:opacity-50"
                >
                  Make primary
                </button>
              ) : null}
              {shown.length > 1 ? (
                <button
                  type="button"
                  onClick={() => {
                    const base = rows.length > 0 ? rows : [""];
                    const next = base.filter((_, j) => j !== i);
                    setRows(next);
                    commit(next);
                  }}
                  disabled={disabled}
                  aria-label={`Remove ${email || "email"}`}
                  className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-mist-500 transition-colors hover:bg-rose-400/10 hover:text-rose-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-400/60 disabled:opacity-50 md:h-auto md:w-6"
                >
                  <XIcon className="h-4 w-4 md:h-3.5 md:w-3.5" />
                </button>
              ) : null}
              {i === shown.length - 1 && !atCap ? (
                <button
                  type="button"
                  onClick={() => {
                    const base = rows.length > 0 ? [...rows] : [""];
                    setRows([...base, ""]);
                    setFocusIndex(base.length);
                  }}
                  disabled={disabled}
                  aria-label="Add another email"
                  className="hidden h-11 w-11 shrink-0 items-center justify-center rounded-md text-mist-500 transition-colors hover:bg-white/5 hover:text-mist-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-aurora-400/70 disabled:opacity-50 md:inline-flex md:h-auto md:w-6"
                >
                  <PlusIcon className="h-4 w-4 md:h-3.5 md:w-3.5" />
                </button>
              ) : null}
            </div>
          ))}
          {!atCap ? (
            <button
              type="button"
              onClick={() => {
                const base = rows.length > 0 ? [...rows] : [""];
                setRows([...base, ""]);
                setFocusIndex(base.length);
              }}
              disabled={disabled}
              className="inline-flex min-h-11 items-center self-start text-sm font-medium text-aurora-300 md:hidden"
            >
              Add another email
            </button>
          ) : null}
          {atCap ? (
            <p className="text-[11px] text-mist-500">
              Up to {MAX_LEAD_EMAILS} emails per lead.
            </p>
          ) : null}
        </div>
      </div>
      {rows.filter((row) => row.trim()).length > 1 ? (
        <p className="pl-7 text-[11px] text-mist-500">
          Outreach is sent to the primary email only.
        </p>
      ) : null}
    </div>
  );
}

function EditableInfoRow({
  icon,
  label,
  defaultValue,
  placeholder,
  onSave,
  disabled = false,
  trailing,
  phoneEllipsis = false,
}: {
  icon: React.ReactNode;
  label: string;
  defaultValue: string;
  fieldKey?: string;
  placeholder: string;
  onSave: (raw: string) => string | null | void;
  disabled?: boolean;
  trailing?: React.ReactNode;
  phoneEllipsis?: boolean;
}) {
  const draft = useDraftField(defaultValue, onSave, disabled);
  const { toast } = useToast();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [phoneEditing, setPhoneEditing] = useState(false);
  useEffect(() => {
    if (draft.warning) toast("err", draft.warning);
  }, [draft.warning, toast]);
  return (
    <div className="flex min-w-0 max-w-full flex-col gap-1 max-md:border-b max-md:border-white/5 max-md:px-4 max-md:py-2.5">
      <p className="text-xs font-medium text-mist-500 md:hidden">{label}</p>
      <div className="flex min-w-0 items-center gap-3 text-sm text-mist-100">
        <span className="hidden shrink-0 text-mist-500 md:inline" aria-hidden>
          {icon}
        </span>
          <div
            className="flex min-h-11 min-w-0 flex-1 items-center gap-1.5 overflow-hidden max-md:min-h-0 max-md:px-0 max-md:py-0 md:rounded-lg md:border md:border-white/10 md:bg-ink-950/40 md:px-2.5 md:py-1.5 md:focus-within:border-aurora-400/50"
          >
            {phoneEllipsis && !phoneEditing ? (
              <button
                type="button"
                onClick={() => {
                  setPhoneEditing(true);
                  window.setTimeout(() => inputRef.current?.focus(), 0);
                }}
                className="min-h-11 min-w-0 flex-1 overflow-hidden truncate text-left text-base text-mist-100 md:hidden"
              >
                {draft.value || placeholder}
              </button>
            ) : null}
            <input
              ref={inputRef}
              value={draft.value}
              onChange={(e) => draft.onChange(e.target.value)}
              onFocus={() => {
                setPhoneEditing(true);
                draft.onFocus();
              }}
              onBlur={() => {
                setPhoneEditing(false);
                draft.onBlur();
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
              placeholder={placeholder}
              aria-label={label}
              aria-invalid={draft.warning ? true : undefined}
              disabled={disabled}
              className={`min-h-11 min-w-0 flex-1 overflow-x-auto bg-transparent text-base text-mist-100 outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/70 placeholder:text-mist-500 disabled:cursor-not-allowed disabled:opacity-70 md:min-h-0 md:text-sm ${
                phoneEllipsis && !phoneEditing ? "max-md:hidden" : ""
              }`}
            />
            {trailing}
          </div>
      </div>
    </div>
  );
}

function AutoGrowAbout({
  defaultValue,
  onSave,
  disabled = false,
}: {
  defaultValue: string;
  onSave: (raw: string) => string | null | void;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const draft = useDraftField(defaultValue, onSave, disabled);

  const resize = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.max(el.scrollHeight, 36)}px`;
  };

  useEffect(() => {
    resize();
  }, [draft.value]);

  return (
    <div className="flex w-full items-start gap-2 max-md:rounded-xl max-md:bg-ink-950/45 max-md:px-4 max-md:py-3 md:rounded-lg md:border md:border-white/10 md:bg-ink-950/40 md:px-2.5 md:py-1.5 md:focus-within:border-aurora-400/50">
      <textarea
        ref={ref}
        value={draft.value}
        rows={1}
        onChange={(e) => draft.onChange(e.target.value)}
        onFocus={draft.onFocus}
        onBlur={draft.onBlur}
        placeholder="Short blurb about this lead…"
        aria-label="About"
        disabled={disabled}
        className="min-h-11 min-w-0 flex-1 resize-none overflow-hidden bg-transparent py-0.5 text-base leading-relaxed text-mist-100 outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/70 placeholder:text-mist-500 disabled:cursor-not-allowed disabled:opacity-70 md:min-h-[1.5rem] md:text-sm"
      />
    </div>
  );
}

function SectionLabel({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <h4 className={`kicker ${className || "mb-2"}`}>{children}</h4>
  );
}

function FieldMini({ label, children }: { label: string; children: React.ReactNode }) {
  // Div, not <label>: wrapping PitchEditor in a label makes clicks activate the
  // first toolbar button (Bold) instead of placing the caret in the body.
  return (
    <div className="block">
      <span className="mb-1.5 block text-sm font-medium text-mist-400">{label}</span>
      {children}
    </div>
  );
}
