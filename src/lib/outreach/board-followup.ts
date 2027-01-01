/**
 * Per-board one-shot follow-up after the first outreach email.
 * Sending still requires a human Send click or MCP email:send (ADR 0029).
 */
import { followUpDueAt, threadHeaders } from "@/lib/outreach/follow-up-sequence";
import { madridDay } from "@/lib/email/mailbox-pool";
import type { CrmStage, DeliveryStatus } from "@/lib/types";

export const FOLLOWUP_DELAY_MIN = 5;
export const FOLLOWUP_DELAY_MAX = 7;
export const FOLLOWUP_DELAY_DEFAULT = 6;
/** Relify-style default when a board has no mailbox-pool cap. */
export const DEFAULT_BOARD_DAILY_SEND_CAP = 10;

export const DEFAULT_FOLLOWUP_TEMPLATE =
  "Hi {{contact}},\n\nJust checking whether {{company}} had a chance to look at my last note.\n\nThanks";

const BLOCKED_STAGES: ReadonlySet<string> = new Set([
  "in_conversation",
  "not_interested",
  "closed",
]);

export function clampFollowupDelayDays(raw: unknown): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n)) return FOLLOWUP_DELAY_DEFAULT;
  return Math.min(
    FOLLOWUP_DELAY_MAX,
    Math.max(FOLLOWUP_DELAY_MIN, Math.floor(n)),
  );
}

export function normalizeFollowupTemplate(raw: unknown): string {
  if (typeof raw !== "string") return DEFAULT_FOLLOWUP_TEMPLATE;
  const trimmed = raw.trim();
  return trimmed || DEFAULT_FOLLOWUP_TEMPLATE;
}

export function followupTemplateIssue(template: string): string | null {
  const text = template.trim();
  if (!text) return "Follow-up template is required";
  if (/https?:\/\//i.test(text) || /www\./i.test(text) || /<a\s/i.test(text)) {
    return "Follow-up template cannot include links";
  }
  const lines = text.split(/\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2 || lines.length > 3) {
    return "Follow-up template must be 2–3 lines";
  }
  return null;
}

export function renderFollowupTemplate(
  template: string,
  vars: { company?: string | null; contact?: string | null },
): string {
  const company = vars.company?.trim() || "there";
  const contact = vars.contact?.trim() || company;
  return normalizeFollowupTemplate(template)
    .replaceAll("{{company}}", company)
    .replaceAll("{{contact}}", contact);
}

export function followUpSubject(original: string): string {
  const subject = original.trim() || "Following up";
  return /^re:\s/i.test(subject) ? subject : `Re: ${subject}`;
}

export function normalizeRfcMessageId(raw: string | null | undefined): string | null {
  const t = raw?.trim() ?? "";
  if (!t) return null;
  const inner = t.replace(/^<|>$/g, "").trim();
  if (!inner) return null;
  return `<${inner}>`;
}

export function rfcMessageIdForSend(opts: {
  outreachId: string;
  fromEmail?: string | null;
}): string {
  const domain =
    opts.fromEmail?.split("@")[1]?.trim().toLowerCase() || "hermes.mail";
  const local = opts.outreachId.replace(/[^a-zA-Z0-9._-]/g, "").slice(0, 80);
  return `<${local || "msg"}@${domain}>`;
}

export function parentThreadId(parent: {
  rfcMessageId?: string | null;
  messageId?: string | null;
}): string | null {
  return (
    normalizeRfcMessageId(parent.rfcMessageId) ||
    normalizeRfcMessageId(parent.messageId)
  );
}

export function followUpThreadHeaders(parent: {
  rfcMessageId?: string | null;
  messageId?: string | null;
  referencesHeader?: string | null;
}): { inReplyTo: string | null; references: string | null } {
  return threadHeaders({
    parentMessageId: parentThreadId(parent),
    parentReferences: parent.referencesHeader,
  });
}

export function isBoardFollowUp(row: {
  sequenceStep?: number | null;
}): boolean {
  return (row.sequenceStep ?? 0) > 0;
}

export type FollowUpSkipReason =
  | "replied"
  | "bounced"
  | "complained"
  | "stage"
  | "already_followed_up"
  | "not_due"
  | "disabled";

export function followUpSkipReason(opts: {
  followupEnabled: boolean;
  deliveryStatus?: DeliveryStatus | string | null;
  complainedAt?: string | null;
  crmStage?: CrmStage | string | null;
  alreadyFollowedUp: boolean;
  dueAt?: string | null;
  nowIso?: string;
}): FollowUpSkipReason | null {
  if (!opts.followupEnabled) return "disabled";
  if (opts.alreadyFollowedUp) return "already_followed_up";
  const delivery = opts.deliveryStatus ?? "";
  if (delivery === "replied") return "replied";
  if (delivery === "bounced") return "bounced";
  if (opts.complainedAt) return "complained";
  if (BLOCKED_STAGES.has(opts.crmStage ?? "")) return "stage";
  if (opts.dueAt) {
    const due = Date.parse(opts.dueAt);
    const now = Date.parse(opts.nowIso ?? new Date().toISOString());
    if (Number.isFinite(due) && Number.isFinite(now) && due > now) {
      return "not_due";
    }
  }
  return null;
}

export function followUpSkipMessage(reason: FollowUpSkipReason): string {
  switch (reason) {
    case "replied":
      return "This lead already replied, so the follow-up was not sent.";
    case "bounced":
      return "This lead bounced, so the follow-up was not sent.";
    case "complained":
      return "This lead complained, so the follow-up was not sent.";
    case "stage":
      return "This lead is in conversation, not interested, or closed, so the follow-up was not sent.";
    case "already_followed_up":
      return "This lead already received a follow-up.";
    case "not_due":
      return "This follow-up is not due yet.";
    case "disabled":
      return "Follow-ups are off for this board.";
  }
}

export function dueAtForFirstSend(sentAtIso: string, delayDays: number): string {
  return followUpDueAt(sentAtIso, clampFollowupDelayDays(delayDays));
}

/**
 * Shared daily cap math. Due follow-ups reserve slots so new leads cannot
 * consume the whole limit.
 */
export function remainingSlotsForNewLeads(opts: {
  cap: number;
  sentToday: number;
  dueFollowUps: number;
}): number {
  const remaining = Math.max(0, opts.cap - opts.sentToday);
  return Math.max(0, remaining - Math.max(0, opts.dueFollowUps));
}

export function canSendFollowUpToday(opts: {
  cap: number;
  sentToday: number;
}): boolean {
  return opts.sentToday < opts.cap;
}

export function canSendNewLeadToday(opts: {
  cap: number;
  sentToday: number;
  dueFollowUps: number;
}): boolean {
  return remainingSlotsForNewLeads(opts) > 0;
}

export function boardDailyCap(opts: {
  poolCap: number | null;
  boardDailySendCap?: number | null;
}): number {
  if (opts.poolCap != null && opts.poolCap >= 0) return opts.poolCap;
  const board = opts.boardDailySendCap;
  if (typeof board === "number" && Number.isFinite(board) && board > 0) {
    return Math.floor(board);
  }
  return DEFAULT_BOARD_DAILY_SEND_CAP;
}

/** UTC ISO for midnight Europe/Madrid on the current Madrid calendar day. */
export function madridDayStartIso(now = new Date()): string {
  const day = madridDay(now);
  for (const offset of ["+01:00", "+02:00"] as const) {
    const start = new Date(`${day}T00:00:00${offset}`);
    const prev = new Date(start.getTime() - 1000);
    if (madridDay(start) === day && madridDay(prev) !== day) {
      return start.toISOString();
    }
  }
  return new Date(`${day}T00:00:00.000Z`).toISOString();
}

export function followUpHasTrackingOrLinks(opts: {
  tracking?: boolean;
  signatureUtm?: unknown;
  body: string;
  html?: string | null;
}): boolean {
  if (opts.tracking) return true;
  if (opts.signatureUtm) return true;
  const blob = `${opts.body}\n${opts.html ?? ""}`;
  if (/https?:\/\//i.test(blob) || /<img\b/i.test(blob)) return true;
  if (/unsubscribe/i.test(blob)) return true;
  return false;
}
