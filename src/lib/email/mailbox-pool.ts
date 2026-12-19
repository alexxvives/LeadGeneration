/**
 * SMTP mailbox pool: per-profile mailboxes with rotation and daily caps.
 * Pure logic only (no I/O) so it is unit-testable. Days are Europe/Madrid.
 */

import { mailboxIsPaused } from "@/lib/email/circuit-breaker";

export const MAILBOX_TZ = "Europe/Madrid";
/** Ramp: first week 5/day, then 10, 20, 30 (last step holds). */
export const DEFAULT_RAMP_STEPS = [5, 10, 20, 30];
export const MAX_DAILY_CAP = 500;
export const ALLOWED_SMTP_PORTS = [465, 587];
/** Proven reachable from Cloudflare Workers (Hostinger SMTP is not). */
export const DEFAULT_SMTP_HOST = "smtp.zoho.eu";
export const DEFAULT_SMTP_PORT = 465;
export const DEFAULT_RESEND_CAP = 25;
export type MailboxKind = "smtp" | "resend";

export function mailboxKind(raw: unknown): MailboxKind {
  return raw === "resend" ? "resend" : "smtp";
}

/** Platform monthly send meter applies to Resend; BYO SMTP is self-capped. */
export function skipMonthlySendMeter(
  mailbox: { kind?: MailboxKind } | null | undefined,
): boolean {
  return mailboxKind(mailbox?.kind) === "smtp" && mailbox != null;
}

/** Server-side mailbox row (includes encrypted password — never send to client). */
export interface SmtpMailbox {
  id: string;
  workspaceId: string;
  profileId: string;
  kind: MailboxKind;
  fromName: string | null;
  fromEmail: string;
  host: string;
  port: number;
  username: string;
  passEnc: string;
  enabled: boolean;
  /** Flat daily cap, used when no ramp and no override. */
  dailyCap: number;
  /** YYYY-MM-DD (Madrid). Ramp is active when set. */
  rampStart: string | null;
  rampSteps: number[] | null;
  /** Manual override; wins over ramp and flat cap. */
  capOverride: number | null;
  lastSentAt: string | null;
  createdAt: string;
  updatedAt: string;
  consecutiveErrors?: number;
  pausedUntil?: string | null;
  lastError?: string | null;
}

export type CapSource = "override" | "ramp" | "fixed";

/** Client-safe view with today's usage. */
export interface PublicMailbox {
  id: string;
  profileId: string;
  kind: MailboxKind;
  fromName: string | null;
  fromEmail: string;
  host: string;
  port: number;
  username: string;
  hasPass: boolean;
  enabled: boolean;
  dailyCap: number;
  rampStart: string | null;
  rampSteps: number[] | null;
  capOverride: number | null;
  effectiveCap: number;
  capSource: CapSource;
  sentToday: number;
  remainingToday: number;
  lastSentAt: string | null;
  consecutiveErrors: number;
  pausedUntil: string | null;
  lastError: string | null;
  paused: boolean;
}

/** Madrid calendar day (YYYY-MM-DD) for an instant. */
export function madridDay(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: MAILBOX_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDay(s: unknown): s is string {
  if (typeof s !== "string" || !DAY_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function dayDiff(from: string, to: string): number {
  return Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
      86_400_000,
  );
}

/** Ramp cap for `today`: 0 before the start date, then one step per week. */
export function rampCapFor(
  rampStart: string,
  steps: number[] | null | undefined,
  today: string,
): number {
  const list = steps && steps.length > 0 ? steps : DEFAULT_RAMP_STEPS;
  const days = dayDiff(rampStart, today);
  if (days < 0) return 0;
  const week = Math.floor(days / 7);
  return Math.max(0, list[Math.min(week, list.length - 1)] ?? 0);
}

export function effectiveCap(
  m: Pick<SmtpMailbox, "dailyCap" | "rampStart" | "rampSteps" | "capOverride">,
  today: string,
): { cap: number; source: CapSource } {
  if (m.capOverride != null && m.capOverride >= 0) {
    return { cap: m.capOverride, source: "override" };
  }
  if (m.rampStart && isIsoDay(m.rampStart)) {
    return { cap: rampCapFor(m.rampStart, m.rampSteps, today), source: "ramp" };
  }
  return { cap: Math.max(0, m.dailyCap), source: "fixed" };
}

export type PickFailure = "no_mailboxes" | "no_enabled" | "all_at_cap" | "sticky_at_cap";

export type PickResult =
  | { ok: true; candidates: SmtpMailbox[] }
  | { ok: false; reason: PickFailure; error: string };

/**
 * Order the mailboxes to try for one send.
 * - Follow-ups: stay on the mailbox that sent before (if enabled); if it is at
 *   cap today, refuse rather than switch identity.
 * - Otherwise: enabled mailboxes with capacity, least used today first;
 *   ties broken by oldest last send (round robin).
 */
export function pickMailboxCandidates(opts: {
  mailboxes: SmtpMailbox[];
  usedToday: Record<string, number>;
  today: string;
  stickyId?: string | null;
}): PickResult {
  const { mailboxes, usedToday, today, stickyId } = opts;
  if (mailboxes.length === 0) {
    return { ok: false, reason: "no_mailboxes", error: "No mailboxes configured" };
  }
  const enabled = mailboxes.filter((m) => m.enabled && !mailboxIsPaused(m));
  if (enabled.length === 0) {
    return {
      ok: false,
      reason: "no_enabled",
      error:
        "All mailboxes for this profile are disabled. Enable one in Settings → Sending → Mailbox pool.",
    };
  }
  const left = (m: SmtpMailbox) =>
    effectiveCap(m, today).cap - (usedToday[m.id] ?? 0);

  const sticky = stickyId ? enabled.find((m) => m.id === stickyId) : undefined;
  if (sticky) {
    if (left(sticky) > 0) return { ok: true, candidates: [sticky] };
    return {
      ok: false,
      reason: "sticky_at_cap",
      error: `Follow-ups go from the same mailbox (${sticky.fromEmail}), which has reached today's cap (${effectiveCap(sticky, today).cap}). Try again tomorrow or raise its cap.`,
    };
  }

  const open = enabled
    .filter((m) => left(m) > 0)
    .sort((a, b) => {
      const ua = usedToday[a.id] ?? 0;
      const ub = usedToday[b.id] ?? 0;
      if (ua !== ub) return ua - ub;
      const la = a.lastSentAt ?? "";
      const lb = b.lastSentAt ?? "";
      if (la !== lb) return la < lb ? -1 : 1;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
  if (open.length === 0) {
    const total = enabled.reduce((n, m) => n + effectiveCap(m, today).cap, 0);
    return {
      ok: false,
      reason: "all_at_cap",
      error: `All mailboxes have reached today's sending cap (${total} total). Sends resume tomorrow (Madrid time), or raise a cap in Settings → Sending → Mailbox pool.`,
    };
  }
  return { ok: true, candidates: open };
}

export function toPublicMailbox(
  m: SmtpMailbox,
  sentToday: number,
  today: string,
): PublicMailbox {
  const { cap, source } = effectiveCap(m, today);
  return {
    id: m.id,
    profileId: m.profileId,
    kind: mailboxKind(m.kind),
    fromName: m.fromName,
    fromEmail: m.fromEmail,
    host: m.host,
    port: m.port,
    username: m.username,
    hasPass: mailboxKind(m.kind) === "smtp" && Boolean(m.passEnc),
    enabled: m.enabled,
    dailyCap: m.dailyCap,
    rampStart: m.rampStart,
    rampSteps: m.rampSteps,
    capOverride: m.capOverride,
    effectiveCap: cap,
    capSource: source,
    sentToday,
    remainingToday: Math.max(0, cap - sentToday),
    lastSentAt: m.lastSentAt,
    consecutiveErrors: m.consecutiveErrors ?? 0,
    pausedUntil: m.pausedUntil ?? null,
    lastError: m.lastError ?? null,
    paused: mailboxIsPaused(m),
  };
}

export function poolCapacity(mailboxes: PublicMailbox[]): {
  cap: number;
  sent: number;
  remaining: number;
} {
  let cap = 0;
  let sent = 0;
  let remaining = 0;
  for (const m of mailboxes) {
    if (!m.enabled) continue;
    cap += m.effectiveCap;
    sent += m.sentToday;
    remaining += m.remainingToday;
  }
  return { cap, sent, remaining };
}
