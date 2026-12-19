/**
 * Optional multi-step follow-up sequences on an outreach profile / segment.
 * Steps auto-draft after a human first send. Sending still requires a per-lead
 * human click (constitution Art. I.1 / ADR 0029). Sequences cancel when the
 * lead replies, bounces, or leaves Contacted.
 */
import type { OutreachLang } from "@/lib/outreach/locale";

export interface FollowUpSequenceStep {
  delayDays: number;
  subject: string;
  body: string;
}

export const DEFAULT_FOLLOW_UP_DELAYS = [3, 7, 14] as const;

export function normalizeSequence(
  raw: unknown,
): FollowUpSequenceStep[] {
  if (!Array.isArray(raw)) return [];
  const out: FollowUpSequenceStep[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const delayDays = Number(rec.delayDays);
    const subject = typeof rec.subject === "string" ? rec.subject : "";
    const body = typeof rec.body === "string" ? rec.body : "";
    if (!Number.isFinite(delayDays) || delayDays < 1 || delayDays > 90) continue;
    if (!subject.trim() && !body.trim()) continue;
    out.push({
      delayDays: Math.floor(delayDays),
      subject: subject.trim(),
      body,
    });
    if (out.length >= 5) break;
  }
  return out;
}

export function sequenceForSegment(
  profile: {
    followUpSequence?: FollowUpSequenceStep[];
    segmentSequences?: Record<string, FollowUpSequenceStep[]>;
  },
  companyType: string | null | undefined,
): FollowUpSequenceStep[] {
  const key = segmentKey(companyType);
  if (key && profile.segmentSequences?.[key]?.length) {
    return normalizeSequence(profile.segmentSequences[key]);
  }
  return normalizeSequence(profile.followUpSequence);
}

export function segmentKey(companyType: string | null | undefined): string | null {
  const t = (companyType ?? "").trim().toLowerCase();
  return t.length > 0 ? t : null;
}

export function followUpDueAt(sentAtIso: string, delayDays: number): string {
  const t = Date.parse(sentAtIso);
  const base = Number.isFinite(t) ? t : Date.now();
  return new Date(base + delayDays * 86_400_000).toISOString();
}

export function shouldCancelSequence(opts: {
  deliveryStatus?: string | null;
  crmStage?: string | null;
}): boolean {
  if (opts.deliveryStatus === "replied" || opts.deliveryStatus === "bounced") {
    return true;
  }
  const stage = opts.crmStage ?? "";
  return stage === "in_conversation" || stage === "closed" || stage === "not_interested";
}

export function threadHeaders(opts: {
  parentMessageId?: string | null;
  parentReferences?: string | null;
}): { inReplyTo: string | null; references: string | null } {
  const parent = opts.parentMessageId?.trim() || null;
  if (!parent) return { inReplyTo: null, references: null };
  const prev = opts.parentReferences?.trim();
  const references = prev ? `${prev} ${parent}` : parent;
  return { inReplyTo: parent, references };
}

/** Language is unused today — sequences are stored as written on the profile. */
export function sequenceLangHint(_lang: OutreachLang): void {
  void _lang;
}
