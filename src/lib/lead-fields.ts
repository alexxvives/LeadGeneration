/**
 * Lead CRM extras shared by the studio, API, and MCP.
 * Stages/substages reuse CrmStage + ConversationStep. Next action reuses
 * the soonest pending follow-up. New columns: country, leadSource, ownerName,
 * email thread URL / last-email date / summary.
 */
import type {
  ContactMethod,
  ContactedStep,
  ConversationStep,
  CrmStage,
  FollowUp,
  Lead,
} from "@/lib/types";
import { isContactedStep } from "@/lib/contacted-steps";
import { normalizeConversationStep, normalizeCrmStage } from "@/lib/types";
import { isContactMethod } from "@/lib/contact-methods";
import {
  followUpIsDone,
  isUserFollowUp,
  resolveFollowUpKind,
  todayIsoDate,
} from "@/lib/follow-ups";
import { latestConversationTouchDate } from "@/lib/conversation-steps";
import { newId } from "@/lib/id";

export const CRM_STAGES = [
  "new",
  "contacted",
  "in_conversation",
  "closed",
  "not_interested",
] as const;

export const CONVERSATION_STEPS = [
  "evaluating_pre_demo",
  "waiting_on_demo",
  "evaluating_post_demo",
  "onboarding",
  "unresponsive",
] as const;

export const CONTACTED_SUBSTAGES = ["sent", "opened", "clicked"] as const;

export const CONTACT_METHODS = [
  "email",
  "phone",
  "contact_form",
  "instagram",
  "whatsapp",
  "organic",
] as const;

/** How the lead entered the pipeline. */
export type LeadSource = "web" | "becon" | "outreach" | "direct_email";

export const LEAD_SOURCES: readonly LeadSource[] = [
  "web",
  "becon",
  "outreach",
  "direct_email",
] as const;

export const LEAD_SOURCE_LABEL: Record<LeadSource, string> = {
  web: "Web",
  becon: "Becon",
  outreach: "Outreach",
  direct_email: "Direct email",
};

/** Pipeline owners on the LUMIA board. */
export type LeadOwner = "Alex" | "Ona";

export const LEAD_OWNERS: readonly LeadOwner[] = ["Alex", "Ona"] as const;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(raw: unknown): raw is string {
  if (typeof raw !== "string" || !ISO_DATE.test(raw)) return false;
  const t = Date.parse(`${raw}T12:00:00Z`);
  return Number.isFinite(t);
}

export function parseIsoDate(
  raw: unknown,
  field: string,
): string | null {
  if (raw == null || raw === "") return null;
  if (typeof raw !== "string") {
    throw new Error(`${field} must be YYYY-MM-DD`);
  }
  const day = raw.trim().slice(0, 10);
  if (!isIsoDate(day)) throw new Error(`${field} must be YYYY-MM-DD`);
  return day;
}

export function parseHttpUrl(raw: unknown, field: string): string | null {
  if (raw == null || raw === "") return null;
  if (typeof raw !== "string") throw new Error(`${field} must be an http(s) URL`);
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error(`${field} must be an http(s) URL`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`${field} must be an http(s) URL`);
  }
  return url.toString();
}

export function parseLeadSource(raw: unknown): LeadSource | null {
  if (raw == null || raw === "") return null;
  if (typeof raw !== "string") throw new Error("Invalid source");
  const key = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (key === "directemail") return "direct_email";
  if ((LEAD_SOURCES as readonly string[]).includes(key)) {
    return key as LeadSource;
  }
  throw new Error(
    "source must be web | becon | outreach | direct_email",
  );
}

export function parseLeadOwner(raw: unknown): LeadOwner | null {
  if (raw == null || raw === "") return null;
  if (typeof raw !== "string") throw new Error("Invalid owner");
  const t = raw.trim();
  const hit = LEAD_OWNERS.find((o) => o.toLowerCase() === t.toLowerCase());
  if (!hit) throw new Error("owner must be Alex | Ona");
  return hit;
}

export function parseCrmStageStrict(raw: unknown): CrmStage {
  if (typeof raw !== "string") throw new Error("Invalid stage");
  const stage = normalizeCrmStage(raw);
  if (raw === "discarded") return "not_interested";
  if (!(CRM_STAGES as readonly string[]).includes(raw) && raw !== "discarded") {
    throw new Error(
      "stage must be new | contacted | in_conversation | closed | not_interested",
    );
  }
  return stage;
}

export function parseConversationStepStrict(
  raw: unknown,
): ConversationStep | null {
  if (raw == null || raw === "") return null;
  const step = normalizeConversationStep(raw);
  if (!step) {
    throw new Error(
      "substage must be evaluating_pre_demo | waiting_on_demo | evaluating_post_demo | onboarding | unresponsive",
    );
  }
  return step;
}

export function parseLeadSubstageStrict(
  raw: unknown,
  stage: CrmStage,
): ConversationStep | ContactedStep | null {
  if (raw == null || raw === "") return null;
  if (stage === "contacted") {
    if (!isContactedStep(raw)) {
      throw new Error("substage must be sent | opened | clicked when stage is contacted");
    }
    return raw;
  }
  return parseConversationStepStrict(raw);
}

export function parseContactMethodsStrict(raw: unknown): ContactMethod[] {
  if (raw == null) return [];
  if (!Array.isArray(raw)) throw new Error("contact_methods must be an array");
  const out: ContactMethod[] = [];
  for (const item of raw) {
    if (!isContactMethod(item)) {
      throw new Error(
        "contact_methods values: email | phone | contact_form | instagram | whatsapp | organic",
      );
    }
    if (!out.includes(item)) out.push(item);
  }
  return out;
}

export function parseTags(raw: unknown): string[] {
  if (raw == null) return [];
  if (!Array.isArray(raw)) throw new Error("tags must be an array of strings");
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") throw new Error("tags must be an array of strings");
    const t = item.trim();
    if (!t) continue;
    if (t.length > 40) throw new Error("Each tag must be 40 characters or fewer");
    if (!out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  if (out.length > 30) throw new Error("At most 30 tags");
  return out;
}

export function applyTagDelta(
  current: string[],
  opts: { tags?: string[]; addTags?: string[]; removeTags?: string[] },
): string[] {
  let next = opts.tags ? parseTags(opts.tags) : [...current];
  if (opts.removeTags?.length) {
    const remove = new Set(
      parseTags(opts.removeTags).map((t) => t.toLowerCase()),
    );
    next = next.filter((t) => !remove.has(t.trim().toLowerCase()));
  }
  if (opts.addTags?.length) {
    for (const t of parseTags(opts.addTags)) {
      if (!next.some((x) => x.toLowerCase() === t.toLowerCase())) next.push(t);
    }
  }
  return next;
}

/** Soonest undone follow-up — the pipeline "next action". */
export function nextActionOf(
  followUps: FollowUp[] | undefined,
): { note: string; due: string; id: string } | null {
  const pending = (followUps ?? [])
    .filter((f) => isUserFollowUp(f) && !followUpIsDone(f.done) && f.date)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const first = pending[0];
  if (!first) return null;
  return { id: first.id, note: first.note, due: first.date.slice(0, 10) };
}

export function applyNextAction(
  followUps: FollowUp[],
  input: { nextAction?: string | null; nextActionDue?: string | null },
  today = todayIsoDate(),
): FollowUp[] {
  if (input.nextAction === undefined && input.nextActionDue === undefined) {
    return followUps;
  }
  const current = nextActionOf(followUps);
  const clearing =
    (input.nextAction === null || input.nextAction === "") &&
    (input.nextActionDue === null ||
      input.nextActionDue === "" ||
      input.nextActionDue === undefined) &&
    input.nextAction !== undefined;
  if (clearing && current) {
    return followUps.map((f) =>
      f.id === current.id ? { ...f, done: true } : f,
    );
  }
  const due =
    input.nextActionDue !== undefined
      ? parseIsoDate(input.nextActionDue, "next_action_due")
      : (current?.due ?? today);
  if (!due) throw new Error("next_action_due must be YYYY-MM-DD");
  const note =
    input.nextAction !== undefined
      ? (input.nextAction ?? "").trim() || "Follow up"
      : (current?.note ?? "Follow up");
  if (note.length > 500) throw new Error("next_action must be 500 characters or fewer");
  if (current) {
    return followUps.map((f) =>
      f.id === current.id ? { ...f, note, date: due, kind: "follow_up" } : f,
    );
  }
  return [
    {
      id: newId("fu"),
      date: due,
      note,
      done: false,
      kind: "follow_up",
    },
    ...followUps,
  ];
}

const COUNTRY_TO_ISO: Record<string, string> = {
  spain: "ES",
  españa: "ES",
  espana: "ES",
  france: "FR",
  francia: "FR",
  italy: "IT",
  italia: "IT",
  germany: "DE",
  deutschland: "DE",
  portugal: "PT",
  "united kingdom": "GB",
  uk: "GB",
  england: "GB",
  scotland: "GB",
  wales: "GB",
  ireland: "IE",
  "united states": "US",
  usa: "US",
  "u.s.": "US",
  "u.s.a.": "US",
  mexico: "MX",
  méxico: "MX",
  andorra: "AD",
  switzerland: "CH",
  suiza: "CH",
  belgium: "BE",
  netherlands: "NL",
  austria: "AT",
  poland: "PL",
  polska: "PL",
  sweden: "SE",
  norway: "NO",
  denmark: "DK",
  finland: "FI",
  greece: "GR",
  turkey: "TR",
  morocco: "MA",
  brazil: "BR",
  brasil: "BR",
  argentina: "AR",
  chile: "CL",
  colombia: "CO",
  peru: "PE",
  perú: "PE",
  canada: "CA",
  australia: "AU",
  japan: "JP",
  china: "CN",
  india: "IN",
};

export function parseCountry(raw: unknown): string | null {
  if (raw == null || raw === "") return null;
  if (typeof raw !== "string") throw new Error("country must be a string");
  const t = raw.trim();
  if (!t) return null;
  if (t.length > 80) throw new Error("country must be 80 characters or fewer");
  if (/^[A-Za-z]{2}$/.test(t)) return t.toUpperCase();
  const iso = COUNTRY_TO_ISO[t.toLowerCase()];
  return iso ?? t;
}

export function countryIso(
  country: string | null | undefined,
  location?: string | null,
): string | null {
  const fromCountry = country?.trim() ? parseCountrySafe(country) : null;
  if (fromCountry && /^[A-Z]{2}$/.test(fromCountry)) return fromCountry;
  if (!location?.trim()) return fromCountry;
  const parts = location.split(",").map((p) => p.trim()).filter(Boolean);
  for (let i = parts.length - 1; i >= 0; i--) {
    const iso = parseCountrySafe(parts[i]!);
    if (iso && /^[A-Z]{2}$/.test(iso)) return iso;
  }
  return fromCountry;
}

function parseCountrySafe(raw: string): string | null {
  try {
    return parseCountry(raw);
  } catch {
    return null;
  }
}

/** Regional-indicator flag for an ISO 3166-1 alpha-2 code. */
export function countryFlagEmoji(iso: string | null | undefined): string | null {
  if (!iso || !/^[A-Za-z]{2}$/.test(iso)) return null;
  const cc = iso.toUpperCase();
  return String.fromCodePoint(
    ...[...cc].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65),
  );
}

/**
 * Days since the newest journal note. Calls, sends, tasks, and follow-up
 * reminders do not count. With no note, fall back to the lead created date
 * so the card still shows a counter.
 */
export function daysSinceLastNote(
  lead: Pick<Lead, "followUps" | "createdAt">,
  today = todayIsoDate(),
): number | null {
  let last: string | null = null;
  for (const fu of lead.followUps ?? []) {
    if (resolveFollowUpKind(fu) !== "note") continue;
    const day = fu.date?.slice(0, 10);
    if (!day || day > today) continue;
    if (!last || day > last) last = day;
  }
  if (!last) last = lead.createdAt?.slice(0, 10) || null;
  if (!last || last > today) return null;
  const ms =
    Date.parse(`${today}T12:00:00Z`) - Date.parse(`${last}T12:00:00Z`);
  return Math.max(0, Math.round(ms / 86_400_000));
}

function isoDay(value: string | null | undefined): string | null {
  const day = value?.slice(0, 10) ?? "";
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
}

/** Journal lines that record an inbound reply from the lead. */
export function isInboundReplyNote(note: string): boolean {
  const text = note.trim();
  return /^reply received\b/i.test(text) || /^re:\s/i.test(text);
}

/**
 * Days since the lead last replied. With no reply, days since the first
 * outreach send. With no send either, days since the lead was created.
 */
export function daysSinceLastResponse(
  lead: Pick<Lead, "followUps" | "createdAt"> &
    Partial<Pick<Lead, "lastEmailAt" | "lastReplyAt" | "firstOutreachSentAt">> & {
    outreach?: {
      sentAt?: string | null;
      deliveryStatus?: string | null;
      updatedAt?: string | null;
    } | null;
  },
  today = todayIsoDate(),
): number | null {
  let reply = isoDay(lead.lastReplyAt);
  for (const fu of lead.followUps ?? []) {
    if (!isInboundReplyNote(fu.note ?? "")) continue;
    const day = isoDay(fu.date);
    if (!day || day > today) continue;
    if (!reply || day > reply) reply = day;
  }
  if (!reply && lead.outreach?.deliveryStatus === "replied") {
    reply =
      isoDay(lead.lastEmailAt) ||
      isoDay(lead.outreach.updatedAt) ||
      null;
    if (reply && reply > today) reply = null;
  }
  const sent = isoDay(lead.firstOutreachSentAt) || isoDay(lead.outreach?.sentAt);
  const created = isoDay(lead.createdAt);
  const day = reply || (sent && sent <= today ? sent : null) || created;
  if (!day || day > today) return null;
  const ms =
    Date.parse(`${today}T12:00:00Z`) - Date.parse(`${day}T12:00:00Z`);
  return Math.max(0, Math.round(ms / 86_400_000));
}

export function daysSinceLastContact(
  lead: Pick<Lead, "followUps" | "conversationStepAt" | "lastEmailAt"> & {
    outreach?: { sentAt?: string | null } | null;
  },
  today = todayIsoDate(),
): number | null {
  const touch = latestConversationTouchDate(lead.followUps, today);
  const sent = lead.outreach?.sentAt?.slice(0, 10) || null;
  const emailed = lead.lastEmailAt?.slice(0, 10) || null;
  const placed = lead.conversationStepAt?.slice(0, 10) || null;
  const last = [touch, sent, emailed, placed]
    .filter((d): d is string => !!d && d <= today)
    .sort()
    .at(-1);
  if (!last) return null;
  const ms =
    Date.parse(`${today}T12:00:00Z`) - Date.parse(`${last}T12:00:00Z`);
  return Math.max(0, Math.round(ms / 86_400_000));
}

export function resolveLeadOwner(
  lead: Pick<Lead, "ownerName" | "contactedByName">,
): LeadOwner | null {
  if (lead.ownerName) {
    try {
      return parseLeadOwner(lead.ownerName);
    } catch {
      /* fall through */
    }
  }
  const contacted = lead.contactedByName?.trim();
  if (!contacted) return null;
  try {
    return parseLeadOwner(contacted);
  } catch {
    if (/^alex\b/i.test(contacted)) return "Alex";
    if (/^ona\b/i.test(contacted)) return "Ona";
    return null;
  }
}

export function leadSchemaCatalog() {
  return {
    stages: [...CRM_STAGES],
    substages: [...CONVERSATION_STEPS],
    substagesApplyWhen: "in_conversation",
    contactedSubstages: [...CONTACTED_SUBSTAGES],
    contactedSubstagesApplyWhen: "contacted",
    contactMethods: [...CONTACT_METHODS],
    sources: [...LEAD_SOURCES],
    owners: [...LEAD_OWNERS],
    dateFormat: "YYYY-MM-DD",
    emailThreadUrl: "http or https URL",
    fields: {
      company: "string",
      website: "string | null",
      emails: "string[] (first is primary)",
      phones: "string[]",
      contact_name: "string | null",
      location: "string | null",
      about_blurb: "string | null (About)",
      company_type: "string | null (business type)",
      country: "ISO 3166-1 alpha-2 or country name",
      source: "web | becon | outreach | direct_email",
      owner: "Alex | Ona",
      tags: "string[]",
      add_tags: "string[]",
      remove_tags: "string[]",
      stage: "CRM stage",
      substage:
        "in_conversation: evaluating_pre_demo | waiting_on_demo | evaluating_post_demo | onboarding | unresponsive. contacted: sent | opened | clicked",
      conversation_step: "alias of substage",
      contact_methods: "ContactMethod[]",
      notes: "string | null",
      next_action: "string — soonest pending follow-up note",
      next_action_due: "YYYY-MM-DD",
      email_thread_url: "http(s) URL into webmail",
      last_email_at: "YYYY-MM-DD",
      last_email_summary: "short string",
      status: "email workflow status",
    },
  };
}

export function assertSubstageForStage(
  stage: CrmStage,
  substage: ConversationStep | ContactedStep | null | undefined,
): void {
  if (substage == null) return;
  if (stage === "contacted") {
    if (!isContactedStep(substage)) {
      throw new Error(
        "substage must be sent | opened | clicked when stage is contacted",
      );
    }
    return;
  }
  if (stage === "in_conversation") {
    if (isContactedStep(substage) || !normalizeConversationStep(substage)) {
      throw new Error(
        "substage must be evaluating_pre_demo | waiting_on_demo | evaluating_post_demo | onboarding | unresponsive when stage is in_conversation",
      );
    }
    return;
  }
  throw new Error(
    "substage is only valid when stage is contacted or in_conversation",
  );
}
