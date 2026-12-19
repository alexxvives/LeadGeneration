/**
 * Client-side outreach profiles (voice + pitch versions by language).
 * Non-secret only — SMTP keys stay in .env (constitution Art. III.5).
 */
import { readMigratedKey } from "@/lib/browser-storage";
import {
  isLangRouting,
  outreachLangEvidenceForLead,
  outreachLangFromText,
  type LangRouting,
  type LeadLangInput,
  type OutreachLang,
} from "@/lib/outreach/locale";
import {
  normalizeSequence,
  segmentKey,
  type FollowUpSequenceStep,
} from "@/lib/outreach/follow-up-sequence";

/** AKADEMO outreach profile — Spain → es, France → fr, everywhere else → en. */
export const AKADEMO_PROFILE_ID = "op_kmptks9q";

const KEY = "hermes_sender_profiles";
const LEGACY_MULTI = ["leadify_sender_profiles"];
const LEGACY_SINGLE = "hermes_sender_profile";
const LEGACY_KEYS = ["leadify_sender_profile", "lodestar_sender_profile"];

/** Fired when profiles / activeId change (Settings Sending listens). */
export const OUTREACH_PROFILE_CHANGE_EVENT = "hermes-outreach-profile-change";

export type OutreachProfile = {
  id: string;
  name: string;
  displayName: string;
  company: string;
  title: string;
  /** Kept for backward-compat / AI generate website hint. */
  website: string;
  signature: string;
  /** Fallback subject when no per-language subject is set. */
  subjectTemplate: string;
  /**
   * Subject templates by language (optional). Preview/drafting prefer these
   * over `subjectTemplate`.
   */
  subjects: Partial<Record<OutreachLang, string>>;
  /**
   * Email body template versions by language. Same offer, different language —
   * preview and drafting pick the matching version (no sample substitution).
   * May contain light HTML (bold / lists) from the Settings editor.
   */
  pitches: Partial<Record<OutreachLang, string>>;
  /**
   * Settings preview-language flag. Persists across visits. Changing it only
   * updates the preview (translate-for-display); editors keep the source
   * template unchanged.
   */
  templateLang?: OutreachLang;
  /**
   * When true, each draft is AI-rewritten so wording varies per lead.
   * When false, the email body template is used as-is (placeholders only).
   */
  aiPersonalize?: boolean;
  /**
   * Optional geography → language mapping. Unset profiles use `default`,
   * except AKADEMO (`op_kmptks9q`) which defaults to Spain/France/else-en
   * without writing the field back to the stored profile.
   */
  langRouting?: LangRouting;
  /**
   * @deprecated Prefer aiPersonalize. Kept for migration of older profiles.
   * true = raw template; false = legacy assembled opener/CTA.
   */
  staticBody?: boolean;
  /**
   * Optional per-segment subject/pitch overrides keyed by companyType
   * (case-insensitive). Missing keys fall back to the language template.
   */
  segmentTemplates?: Record<
    string,
    {
      subjects?: Partial<Record<OutreachLang, string>>;
      pitches?: Partial<Record<OutreachLang, string>>;
      subjectTemplate?: string;
    }
  >;
  /** Default Day 3 / 7 / 14 follow-up steps (optional). */
  followUpSequence?: FollowUpSequenceStep[];
  /** Per-segment follow-up steps; falls back to followUpSequence. */
  segmentSequences?: Record<string, FollowUpSequenceStep[]>;
  /** When true, human Send queues into the Madrid business-hours window. */
  sendWindowEnabled?: boolean;
};

export type SenderProfile = OutreachProfile;

type ProfileStore = {
  profiles: OutreachProfile[];
  activeId: string | null;
  /** ISO timestamp of last local write — used to win hydrate races. */
  updatedAt?: string;
};

/** Monotonic local write clock so a slow hydrate cannot clobber a fresh save. */
let lastLocalWriteMs = 0;
let hydrateGeneration = 0;

/** Default sign-off shown as placeholder + empty-state resolve target. */
export const SIGNATURE_PLACEHOLDER = [
  "Your Name",
  "Your role | Your company",
].join("\n");

export const DEFAULT_COMPANY = "Your company";

/** Common titles for the optional role dropdown (custom still allowed). */
export const TITLE_OPTIONS = [
  "Founder",
  "Co-founder",
  "Co-founder & CEO",
  "CEO",
  "CTO",
  "COO",
  "Head of Growth",
  "Head of Sales",
  "Marketing Director",
  "Account Executive",
  "Partner",
  "Consultant",
] as const;

function newId(): string {
  return `op_${Math.random().toString(36).slice(2, 10)}`;
}

const OUTREACH_LANGS: OutreachLang[] = [
  "en",
  "es",
  "fr",
  "it",
  "de",
  "pt",
  "pl",
];

function isOutreachLang(v: unknown): v is OutreachLang {
  return typeof v === "string" && (OUTREACH_LANGS as string[]).includes(v);
}

function emptyProfile(partial?: Partial<OutreachProfile>): OutreachProfile {
  return {
    id: partial?.id ?? newId(),
    name: partial?.name ?? "Profile 1",
    displayName: partial?.displayName ?? "",
    company: partial?.company ?? DEFAULT_COMPANY,
    title: partial?.title ?? "",
    website: partial?.website ?? "",
    signature: partial?.signature ?? "",
    subjectTemplate: partial?.subjectTemplate ?? "",
    subjects: partial?.subjects ?? {},
    pitches: partial?.pitches ?? {},
    templateLang: isOutreachLang(partial?.templateLang)
      ? partial.templateLang
      : undefined,
    aiPersonalize: partial?.aiPersonalize ?? false,
    staticBody: partial?.staticBody,
    langRouting: isLangRouting(partial?.langRouting)
      ? partial.langRouting
      : undefined,
    segmentTemplates: normalizeSegmentTemplates(partial?.segmentTemplates),
    followUpSequence: normalizeSequence(partial?.followUpSequence),
    segmentSequences: normalizeSegmentSequences(partial?.segmentSequences),
    sendWindowEnabled: partial?.sendWindowEnabled === true,
  };
}

function normalizeSegmentTemplates(
  raw: OutreachProfile["segmentTemplates"] | unknown,
): OutreachProfile["segmentTemplates"] {
  if (!raw || typeof raw !== "object") return undefined;
  const out: NonNullable<OutreachProfile["segmentTemplates"]> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = segmentKey(k);
    if (!key || !v || typeof v !== "object") continue;
    const rec = v as Record<string, unknown>;
    out[key] = {
      subjects:
        rec.subjects && typeof rec.subjects === "object"
          ? (rec.subjects as Partial<Record<OutreachLang, string>>)
          : undefined,
      pitches:
        rec.pitches && typeof rec.pitches === "object"
          ? (rec.pitches as Partial<Record<OutreachLang, string>>)
          : undefined,
      subjectTemplate:
        typeof rec.subjectTemplate === "string" ? rec.subjectTemplate : undefined,
    };
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function normalizeSegmentSequences(
  raw: unknown,
): Record<string, FollowUpSequenceStep[]> | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const out: Record<string, FollowUpSequenceStep[]> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = segmentKey(k);
    if (!key) continue;
    const steps = normalizeSequence(v);
    if (steps.length) out[key] = steps;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Build a 2–3 line sign-off from profile fields. */
export function buildSignature(
  p: Pick<OutreachProfile, "displayName" | "title" | "company" | "website">,
): string {
  const lines: string[] = [];
  const name = p.displayName.trim();
  if (name) lines.push(name);
  const role = [p.title.trim(), p.company.trim()].filter(Boolean).join(" | ");
  if (role) lines.push(role);
  const site = p.website.trim().replace(/^https?:\/\//i, "").replace(/\/$/, "");
  if (site) lines.push(site);
  return lines.join("\n");
}

/** Prefer saved signature; otherwise build from fields; else placeholder. */
export function resolveSignature(p: OutreachProfile): string {
  const saved = p.signature.trim();
  if (saved) return saved;
  const built = buildSignature(p);
  return built || SIGNATURE_PLACEHOLDER;
}

function segmentOverride(
  p: OutreachProfile,
  companyType: string | null | undefined,
) {
  const key = segmentKey(companyType);
  if (!key) return null;
  return p.segmentTemplates?.[key] ?? null;
}

/** Pitch for a language; prefer English when the requested slot is empty. */
export function pitchForLang(
  p: OutreachProfile,
  lang: OutreachLang,
  companyType?: string | null,
): string {
  const seg = segmentOverride(p, companyType);
  const segExact = seg?.pitches?.[lang]?.trim();
  if (segExact) return segExact;
  const exact = p.pitches[lang]?.trim();
  if (exact) return exact;
  const segEn = seg?.pitches?.en?.trim();
  if (segEn) return segEn;
  const en = p.pitches.en?.trim();
  if (en) return en;
  for (const v of Object.values(seg?.pitches ?? {})) {
    if (v?.trim()) return v.trim();
  }
  for (const v of Object.values(p.pitches)) {
    if (v?.trim()) return v.trim();
  }
  return "";
}

/** Subject template for a language; prefer English, then the shared template. */
export function subjectForLang(
  p: OutreachProfile,
  lang: OutreachLang,
  companyType?: string | null,
): string {
  const seg = segmentOverride(p, companyType);
  const segExact = seg?.subjects?.[lang]?.trim() || seg?.subjectTemplate?.trim();
  if (segExact) return segExact;
  const exact = p.subjects[lang]?.trim();
  if (exact) return exact;
  const segEn = seg?.subjects?.en?.trim();
  if (segEn) return segEn;
  const en = p.subjects.en?.trim();
  if (en) return en;
  const primary = primaryPitchLang(p);
  if (primary && primary !== lang && primary !== "en") {
    const fromPitchLang = p.subjects[primary]?.trim();
    if (fromPitchLang) return fromPitchLang;
  }
  return p.subjectTemplate.trim();
}

function hasTemplateForLang(p: OutreachProfile, lang: OutreachLang): boolean {
  return Boolean(p.pitches[lang]?.trim() || p.subjects[lang]?.trim());
}

/**
 * Effective routing for a profile. AKADEMO defaults to the
 * Spain → es / France → fr / else → en rule without a D1 write.
 */
export function profileLangRouting(p: Pick<OutreachProfile, "id" | "langRouting">): LangRouting {
  if (isLangRouting(p.langRouting)) return p.langRouting;
  if (p.id === AKADEMO_PROFILE_ID) return "spainEsFranceFrElseEn";
  return "default";
}

/**
 * Language for drafting from the active profile.
 * Prefer the lead's country / website TLD / email TLD / phone so Create
 * matches the prospect — not the flag currently open in Settings.
 * If that language has no saved template, fall back to `en` when present.
 */
export function resolveDraftLang(
  p: OutreachProfile,
  leadOrLocation: LeadLangInput | string | null | undefined,
): OutreachLang {
  const routing = profileLangRouting(p);
  const evidence = outreachLangEvidenceForLead(leadOrLocation, routing);
  const intended = evidence.confident
    ? evidence.lang
    : routing === "spainEsFranceFrElseEn"
      ? "en"
      : (primaryPitchLang(p) ?? "en");
  if (hasTemplateForLang(p, intended)) return intended;
  if (intended !== "en" && hasTemplateForLang(p, "en")) return "en";
  return primaryPitchLang(p) ?? intended;
}

/** Per-lead subject + pitch for Search auto-draft and board drafting. */
export function draftCopyForLead(
  p: OutreachProfile,
  lead: LeadLangInput,
): {
  lang: OutreachLang;
  offerNotes: string;
  subjectTemplate: string;
} {
  const lang = resolveDraftLang(p, lead);
  const companyType =
    lead && typeof lead === "object" && "companyType" in lead
      ? ((lead as { companyType?: string | null }).companyType ?? null)
      : null;
  return {
    lang,
    offerNotes: pitchForLang(p, lang, companyType),
    subjectTemplate: subjectForLang(p, lang, companyType),
  };
}

/**
 * Language of the user-maintained template body.
 * Ignores `templateLang` (that is the Settings *preview* flag only).
 */
export function primaryPitchLang(p: OutreachProfile): OutreachLang | null {
  const filled = OUTREACH_LANGS.filter((lang) => p.pitches[lang]?.trim());
  if (filled.length === 0) return null;
  if (filled.length === 1) return filled[0]!;

  // Prefer slots whose text language matches the key (avoids stale preview
  // translations in other keys stealing the editors after refresh).
  const matching = filled.filter(
    (lang) => outreachLangFromText(p.pitches[lang] ?? "") === lang,
  );
  const subjLang = outreachLangFromText(
    p.subjectTemplate.trim() || Object.values(p.subjects).find((s) => s?.trim()) || "",
  );
  if (matching.includes(subjLang)) return subjLang;
  if (matching.length === 1) return matching[0]!;

  const pool = matching.length > 0 ? matching : filled;
  let best = pool[0]!;
  let bestLen = 0;
  for (const lang of pool) {
    const text = (p.pitches[lang] ?? "").replace(/<[^>]+>/g, " ").trim();
    if (text.length > bestLen) {
      bestLen = text.length;
      best = lang;
    }
  }
  return best;
}

/** Canonical subject + body the Settings editors should show (never preview flag). */
export function canonicalTemplateSource(p: OutreachProfile): {
  lang: OutreachLang;
  pitch: string;
  subject: string;
} {
  const lang = primaryPitchLang(p) ?? "en";
  const pitch =
    p.pitches[lang] !== undefined
      ? (p.pitches[lang] ?? "")
      : pitchForLang(p, lang);
  // Keep interior/trailing spaces so the Settings subject field can type them.
  // Drafting still uses subjectForLang(), which trims.
  const subject =
    p.subjectTemplate ||
    p.subjects[lang] ||
    p.subjects.en ||
    "";
  return { lang, pitch, subject };
}

function migrateLegacySingle(raw: string): ProfileStore {
  try {
    const parsed = JSON.parse(raw) as Partial<OutreachProfile> & {
      defaultOffer?: string;
    };
    const offer = String(parsed.defaultOffer ?? "").trim();
    const pitches: Partial<Record<OutreachLang, string>> = {
      ...(parsed.pitches ?? {}),
    };
    if (offer && Object.keys(pitches).length === 0) {
      pitches[outreachLangFromText(offer)] = offer;
    }
    const profile = emptyProfile({
      id: parsed.id,
      name: String(parsed.name ?? "Profile 1"),
      displayName: String(parsed.displayName ?? ""),
      company: String(parsed.company ?? DEFAULT_COMPANY) || DEFAULT_COMPANY,
      title: String(parsed.title ?? ""),
      website: String(parsed.website ?? ""),
      signature: String(parsed.signature ?? ""),
      subjectTemplate: String(parsed.subjectTemplate ?? ""),
      subjects: parsed.subjects ?? {},
      pitches,
      templateLang: parsed.templateLang,
      aiPersonalize: resolveAiPersonalize(parsed),
      staticBody: parsed.staticBody,
    });
    return { profiles: [profile], activeId: profile.id };
  } catch {
    return { profiles: [emptyProfile()], activeId: null };
  }
}

function resolveAiPersonalize(
  p: Partial<OutreachProfile> & { aiPersonalize?: boolean; staticBody?: boolean },
): boolean {
  if (typeof p.aiPersonalize === "boolean") return p.aiPersonalize;
  // Older "use pitch as full body" checkbox stored staticBody=true for raw text.
  return false;
}

function readStore(): ProfileStore {
  if (typeof window === "undefined") {
    return { profiles: [], activeId: null };
  }
  try {
    const multi = readMigratedKey(KEY, LEGACY_MULTI);
    if (multi) {
      const parsed = JSON.parse(multi) as ProfileStore;
      const profiles = Array.isArray(parsed.profiles)
        ? parsed.profiles.map((p) => normalizeProfile(p))
        : [];
      if (profiles.length === 0) {
        const fresh = emptyProfile();
        return { profiles: [fresh], activeId: fresh.id };
      }
      const activeId =
        parsed.activeId && profiles.some((p) => p.id === parsed.activeId)
          ? parsed.activeId
          : profiles[0]!.id;
      return { profiles, activeId };
    }

    const legacy = readMigratedKey(LEGACY_SINGLE, LEGACY_KEYS);
    if (legacy) {
      const store = migrateLegacySingle(legacy);
      writeStore(store);
      return store;
    }
  } catch {
    /* fall through */
  }
  const fresh = emptyProfile();
  return { profiles: [fresh], activeId: fresh.id };
}

function normalizeProfile(p: Partial<OutreachProfile> & { defaultOffer?: string }): OutreachProfile {
  const pitches: Partial<Record<OutreachLang, string>> = { ...(p.pitches ?? {}) };
  const legacyOffer = String(p.defaultOffer ?? "").trim();
  if (legacyOffer && Object.values(pitches).every((t) => !t?.trim())) {
    pitches[outreachLangFromText(legacyOffer)] = legacyOffer;
  }
  const subjects: Partial<Record<OutreachLang, string>> = { ...(p.subjects ?? {}) };
  const rawName = String(p.name ?? "").trim();
  return emptyProfile({
    id: p.id,
    name: !rawName || rawName === "Default" ? "Profile 1" : rawName,
    displayName: String(p.displayName ?? ""),
    company: String(p.company ?? DEFAULT_COMPANY) || DEFAULT_COMPANY,
    title: String(p.title ?? ""),
    website: String(p.website ?? ""),
    signature: String(p.signature ?? ""),
    subjectTemplate: String(p.subjectTemplate ?? ""),
    subjects,
    pitches,
    templateLang: p.templateLang,
    aiPersonalize: resolveAiPersonalize(p),
    staticBody: p.staticBody,
    langRouting: isLangRouting(p.langRouting) ? p.langRouting : undefined,
    segmentTemplates: p.segmentTemplates,
    followUpSequence: p.followUpSequence,
    segmentSequences: p.segmentSequences,
    sendWindowEnabled: p.sendWindowEnabled,
  });
}

function notifyProfileChange(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(OUTREACH_PROFILE_CHANGE_EVENT));
}

/** Local write + notify; server write-through (fire-and-forget). */
function writeStore(store: ProfileStore): void {
  void persistStore(store).catch((err) => {
    console.error("[outreach-profiles] persist failed", err);
  });
}

/** Local write + await workspace PATCH (needed before linking a new board). */
async function persistStore(store: ProfileStore): Promise<void> {
  const updatedAt = new Date().toISOString();
  const next: ProfileStore = { ...store, updatedAt };
  lastLocalWriteMs = Date.now();
  localStorage.setItem(KEY, JSON.stringify(next));
  notifyProfileChange();
  if (typeof window === "undefined") return;
  const res = await fetch("/api/workspace/settings", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ outreachProfilesJson: JSON.stringify(next) }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    console.error("[outreach-profiles] PATCH failed", res.status, body);
    throw new Error("Could not save outreach profile");
  }
}

/** Server-side empty Easy send shell for a newly created profile. */
export async function ensureProfileSendSettings(
  profileId: string,
): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    const res = await fetch("/api/workspace/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        profileId,
        ensureProfileSendSettings: profileId,
      }),
    });
    if (!res.ok) {
      console.error(
        "[profile-send] ensure failed",
        res.status,
        await res.text().catch(() => ""),
      );
    }
  } catch (err) {
    console.error("[profile-send] ensure network error", err);
  }
}

/** Drop Easy send settings when an outreach profile is deleted. */
export async function removeProfileSendSettings(
  profileId: string,
): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    const res = await fetch("/api/workspace/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ removeProfileSendSettings: profileId }),
    });
    if (!res.ok) {
      console.error(
        "[profile-send] remove failed",
        res.status,
        await res.text().catch(() => ""),
      );
    }
  } catch (err) {
    console.error("[profile-send] remove network error", err);
  }
}

/**
 * Hydrate local cache from the workspace row. One-time migrate: if the server
 * has nothing and localStorage does, push local up.
 * Skips overwrite when a local save happened after this hydrate started.
 */
export async function hydrateOutreachProfilesFromServer(): Promise<void> {
  if (typeof window === "undefined") return;
  const gen = ++hydrateGeneration;
  const startedAt = Date.now();
  try {
    const res = await fetch("/api/workspace/settings", { cache: "no-store" });
    if (!res.ok) return;
    if (gen !== hydrateGeneration || lastLocalWriteMs > startedAt) return;

    const data = (await res.json()) as { outreachProfilesJson?: string | null };
    const raw = data.outreachProfilesJson?.trim();
    if (raw) {
      const parsed = JSON.parse(raw) as ProfileStore;
      if (Array.isArray(parsed.profiles) && parsed.profiles.length > 0) {
        if (gen !== hydrateGeneration || lastLocalWriteMs > startedAt) return;
        const localRaw = localStorage.getItem(KEY);
        if (localRaw) {
          try {
            const local = JSON.parse(localRaw) as ProfileStore;
            if (
              local.updatedAt &&
              parsed.updatedAt &&
              local.updatedAt > parsed.updatedAt
            ) {
              return;
            }
            if (
              local.updatedAt &&
              !parsed.updatedAt &&
              lastLocalWriteMs > startedAt - 15_000
            ) {
              return;
            }
          } catch {
            /* ignore bad local */
          }
        }
        localStorage.setItem(KEY, JSON.stringify(parsed));
        // Settings Sending listens — keep From/keys panel in sync after hydrate.
        notifyProfileChange();
        return;
      }
    }
    // Server empty — migrate local once.
    const local = localStorage.getItem(KEY);
    if (local) {
      await fetch("/api/workspace/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ outreachProfilesJson: local }),
      }).catch(() => {});
    }
  } catch {
    /* ignore */
  }
}

/**
 * Resolve an outreach profile from the workspace JSON blob.
 * Prefers `preferredId` (board-linked), then the store's activeId, then first.
 * Safe to call on the server — no localStorage.
 */
export function profileFromWorkspaceJson(
  json: string | null | undefined,
  preferredId?: string | null,
): OutreachProfile | null {
  if (!json?.trim()) return null;
  try {
    const parsed = JSON.parse(json) as Partial<ProfileStore>;
    const profiles = Array.isArray(parsed.profiles)
      ? parsed.profiles.map((p) => normalizeProfile(p))
      : [];
    if (profiles.length === 0) return null;
    const pref = preferredId?.trim() || "";
    if (pref) {
      const hit = profiles.find((p) => p.id === pref);
      if (hit) return hit;
    }
    return (
      profiles.find((p) => p.id === parsed.activeId) ?? profiles[0] ?? null
    );
  } catch {
    return null;
  }
}

/**
 * Profile linked to a board, else the locally active profile.
 * Use this for drafting so AKADEMO leads cannot pick up LUMIA copy
 * just because the Settings / last-viewed profile is still selected.
 */
export function profileForBoardId(
  boardId: string | null | undefined,
  boards: ReadonlyArray<{ id: string; outreachProfileId?: string | null }>,
): OutreachProfile {
  const linked =
    (boardId &&
      boards.find((b) => b.id === boardId)?.outreachProfileId?.trim()) ||
    null;
  const store = loadOutreachProfiles();
  if (linked) {
    const hit = store.profiles.find((p) => p.id === linked);
    if (hit) return hit;
  }
  return (
    store.profiles.find((p) => p.id === store.activeId) ??
    store.profiles[0] ??
    emptyProfile()
  );
}

/** Active profile (or a fresh empty one). */
export function loadSenderProfile(): OutreachProfile {
  const store = readStore();
  const active =
    store.profiles.find((p) => p.id === store.activeId) ?? store.profiles[0];
  if (active) return active;
  return emptyProfile();
}

export function loadOutreachProfiles(): {
  profiles: OutreachProfile[];
  activeId: string | null;
} {
  return readStore();
}

export function saveOutreachProfiles(
  profiles: OutreachProfile[],
  activeId: string | null,
): void {
  const safe =
    profiles.length > 0 ? profiles : [emptyProfile({ name: "Profile 1" })];
  const id =
    activeId && safe.some((p) => p.id === activeId) ? activeId : safe[0]!.id;
  writeStore({ profiles: safe, activeId: id });
}

/** Persist the active profile (updates matching id in the list). */
export function saveSenderProfile(profile: OutreachProfile): void {
  const store = readStore();
  const idx = store.profiles.findIndex((p) => p.id === profile.id);
  const profiles =
    idx >= 0
      ? store.profiles.map((p, i) => (i === idx ? profile : p))
      : [...store.profiles, profile];
  writeStore({
    profiles,
    activeId: profile.id,
  });
}

export function setActiveOutreachProfile(id: string): void {
  const store = readStore();
  if (!store.profiles.some((p) => p.id === id)) return;
  writeStore({ ...store, activeId: id });
}

export function createOutreachProfile(name?: string): OutreachProfile {
  const store = readStore();
  const profile = emptyProfile({
    name: name?.trim() || `Profile ${store.profiles.length + 1}`,
  });
  writeStore({
    profiles: [...store.profiles, profile],
    activeId: profile.id,
  });
  void ensureProfileSendSettings(profile.id);
  return profile;
}

/**
 * Create an empty outreach profile, sync to the workspace, then ensure Easy
 * send settings. Use when a board must link the new id immediately.
 */
export async function createOutreachProfileAsync(
  name?: string,
): Promise<OutreachProfile> {
  const store = readStore();
  const profile = emptyProfile({
    name: name?.trim() || `Profile ${store.profiles.length + 1}`,
  });
  await persistStore({
    profiles: [...store.profiles, profile],
    activeId: profile.id,
  });
  await ensureProfileSendSettings(profile.id);
  return profile;
}

export function deleteOutreachProfile(id: string): void {
  const store = readStore();
  const profiles = store.profiles.filter((p) => p.id !== id);
  void removeProfileSendSettings(id);
  if (profiles.length === 0) {
    const fresh = emptyProfile();
    writeStore({ profiles: [fresh], activeId: fresh.id });
    void ensureProfileSendSettings(fresh.id);
    return;
  }
  const activeId =
    store.activeId === id ? profiles[0]!.id : store.activeId;
  writeStore({ profiles, activeId });
}

/** Compat getter — primary pitch text (any language). */
export function getDefaultOffer(p: OutreachProfile): string {
  return pitchForLang(p, primaryPitchLang(p) ?? "en");
}

/** Draft flags derived from the active profile. */
export function draftFlagsFromProfile(p: OutreachProfile): {
  aiPersonalize: boolean;
  staticBody: boolean;
} {
  const aiPersonalize = Boolean(p.aiPersonalize);
  return {
    aiPersonalize,
    // Raw template unless AI is on (AI uses raw as base then rewrites).
    staticBody: !aiPersonalize,
  };
}
