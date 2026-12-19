"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  canonicalTemplateSource,
  hydrateOutreachProfilesFromServer,
  loadOutreachProfiles,
  saveSenderProfile,
  setActiveOutreachProfile,
  SIGNATURE_PLACEHOLDER,
  type OutreachProfile,
} from "@/lib/sender-profile";
import { generateDraft } from "@/lib/outreach/draft-preview";
import {
  langLabel,
  outreachLangFromText,
  type OutreachLang,
} from "@/lib/outreach/locale";
import { normalizePitchHtml } from "@/lib/outreach/rich-text";
import type { Lead, Run } from "@/lib/types";
import { Spinner } from "@/components/ui";
import { ChevronDownIcon, HelpIcon, SparkIcon } from "@/components/icons";
import { PitchEditor } from "@/components/studio/PitchEditor";
import { PlaceholderInput } from "@/components/studio/PlaceholderText";

const EXAMPLE_COMPANY = "Bright Dental";
const EXAMPLE_NAME = "Maria";
const EXAMPLE_HOST = "brightdental.com";

/** ISO 3166-1 alpha-2 for flagcdn (Windows-safe — emoji flags render as GB/ES). */
const PREVIEW_LANGS: { id: OutreachLang; cc: string }[] = [
  { id: "en", cc: "gb" },
  { id: "es", cc: "es" },
  { id: "fr", cc: "fr" },
  { id: "it", cc: "it" },
  { id: "pt", cc: "pt" },
  { id: "pl", cc: "pl" },
  { id: "de", cc: "de" },
];

function FlagImg({ cc, className = "h-4 w-5" }: { cc: string; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`https://flagcdn.com/w40/${cc}.png`}
      alt=""
      width={20}
      height={15}
      className={`${className} rounded-[2px] object-cover`}
      loading="lazy"
      decoding="async"
    />
  );
}

const PREVIEW_LEAD: Lead = {
  id: "preview",
  workspaceId: "preview",
  boardId: "preview",
  runId: "preview",
  company: EXAMPLE_COMPANY,
  website: `https://${EXAMPLE_HOST}`,
  contactName: EXAMPLE_NAME,
  emails: [],
  phones: [],
  location: "Austin, TX",
  aboutBlurb: null,
  companyType: null,
  tags: [],
  fitScore: 80,
  fitReasons: [],
  sourceUrl: `https://${EXAMPLE_HOST}`,
  status: "new",
  crmStage: "new",
  contactMethods: [],
  contactedByUserId: null,
  contactedByName: null,
  notes: null,
  followUps: [],
  customFields: {},
  waitingOnUs: false,
  demoDone: false,
  conversationStep: null,
  conversationStepAt: null,
  createdAt: new Date(0).toISOString(),
};

const PREVIEW_RUN: Run = {
  id: "preview",
  workspaceId: "preview",
  boardId: "preview",
  niche: "dental clinics",
  location: "Austin, TX",
  offerNotes: null,
  senderName: null,
  status: "complete",
  mode: "demo",
  provider: "demo",
  leadCount: 1,
  error: null,
  createdAt: new Date(0).toISOString(),
  completedAt: new Date(0).toISOString(),
};

function previewDraft(
  profile: OutreachProfile,
  lang: OutreachLang,
  pitch: string,
  subject: string,
): { subject: string; body: string; missingPitch: boolean } {
  const pitchTrim = pitch.trim();
  if (!pitchTrim) {
    return { subject: "", body: "", missingPitch: true };
  }
  const draft = generateDraft(PREVIEW_LEAD, PREVIEW_RUN, {
    forceLang: lang,
    signOff: profile.signature.trim() || SIGNATURE_PLACEHOLDER,
    offerNotes: pitchTrim,
    subjectTemplate: subject.trim() || null,
    aiPersonalize: false,
    staticBody: true,
  });
  return { ...draft, missingPitch: false };
}

/** Persist subject/body as a single source slot — drop stale per-flag copies. */
function withCanonicalTemplate(
  profile: OutreachProfile,
  opts: {
    subject: string;
    pitch: string;
    previewLang: OutreachLang;
    signature?: string;
    /** Live typing must keep spaces; trim only on blur/save. */
    trim?: boolean;
  },
): OutreachProfile {
  const trim = opts.trim !== false;
  const subject = trim ? opts.subject.trim() : opts.subject;
  const pitch = trim ? opts.pitch.trim() : opts.pitch;
  const prev = canonicalTemplateSource(profile);
  // Keep the existing source slot stable while editing. Only detect language
  // for a brand-new empty template (never from the preview flag).
  const lang = prev.pitch.trim() || prev.subject.trim()
    ? prev.lang
    : pitch.length >= 40
      ? outreachLangFromText(pitch)
      : "en";
  return {
    ...profile,
    templateLang: opts.previewLang,
    signature: opts.signature ?? profile.signature,
    subjectTemplate: subject,
    subjects: subject.trim() ? { [lang]: subject } : {},
    pitches: pitch.trim() ? { [lang]: pitch } : {},
  };
}

async function translateForPreview(
  text: string,
  targetLang: OutreachLang,
  kind: "subject" | "body",
): Promise<string | null> {
  const src = text.trim();
  if (!src) return "";
  try {
    const res = await fetch("/api/ai/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: src, targetLang, kind }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { text?: string };
    return data.text?.trim() || null;
  } catch {
    return null;
  }
}

type SavedField = "subject" | "pitch" | "signOff" | null;

/**
 * List of outreach profiles; each holds pitch versions per language.
 * Saves on blur only when the value actually changed.
 */
export function SenderProfileForm() {
  const [profiles, setProfiles] = useState<OutreachProfile[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [savedField, setSavedField] = useState<SavedField>(null);
  /** Flag on the preview panel only — never selects editor text. */
  const [previewLang, setPreviewLang] = useState<OutreachLang>("en");
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [websitePrompt, setWebsitePrompt] = useState(false);
  const [websiteDraft, setWebsiteDraft] = useState("");
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [genProvider, setGenProvider] = useState<string | null>(null);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [translatedPreview, setTranslatedPreview] = useState<{
    subject: string;
    pitch: string;
    lang: OutreachLang;
    sourceKey: string;
  } | null>(null);
  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autosaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const translateTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const langMenuRef = useRef<HTMLDivElement | null>(null);
  const profileMenuRef = useRef<HTMLDivElement | null>(null);
  const focusSnapshot = useRef<string | null>(null);
  /** Always-current profile for flag-switch / debounce save (avoids stale closures). */
  const profileRef = useRef<OutreachProfile | null>(null);

  const profile = profiles.find((p) => p.id === activeId) ?? profiles[0] ?? null;
  profileRef.current = profile;

  const reload = () => {
    const store = loadOutreachProfiles();
    setProfiles(store.profiles);
    setActiveId(store.activeId);
  };

  useEffect(() => {
    void (async () => {
      await hydrateOutreachProfilesFromServer();
      reload();
    })();
  }, []);

  // Restore preview flag only — never touch editor content on mount/refresh.
  useEffect(() => {
    if (!profile) return;
    const source = canonicalTemplateSource(profile);
    setPreviewLang(profile.templateLang ?? source.lang);
    setTranslatedPreview(null);
    // Only when switching profiles — not on every keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.id]);

  useEffect(() => {
    return () => {
      if (savedTimer.current) clearTimeout(savedTimer.current);
      if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
      if (translateTimer.current) clearTimeout(translateTimer.current);
    };
  }, []);

  useEffect(() => {
    if (!langMenuOpen && !profileMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (langMenuRef.current && !langMenuRef.current.contains(e.target as Node)) {
        setLangMenuOpen(false);
      }
      if (
        profileMenuRef.current &&
        !profileMenuRef.current.contains(e.target as Node)
      ) {
        setProfileMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [langMenuOpen, profileMenuOpen]);

  // Live editor values — always the canonical template the user typed.
  const source = profile ? canonicalTemplateSource(profile) : null;
  const sourcePitch = source?.pitch ?? "";
  const sourceSubject = source?.subject ?? "";
  const sourceLang = source?.lang ?? "en";
  const sourceKey = `${sourceLang}|${sourceSubject.trim()}|${sourcePitch.trim()}`;

  // Preview translate from *live* source only (never stale pitches[flag]).
  useEffect(() => {
    if (!profile) return;
    if (previewLang === sourceLang) {
      setTranslatedPreview(null);
      setPreviewBusy(false);
      return;
    }
    if (!sourcePitch.trim()) {
      setTranslatedPreview(null);
      setPreviewBusy(false);
      return;
    }
    if (
      translatedPreview &&
      translatedPreview.lang === previewLang &&
      translatedPreview.sourceKey === sourceKey
    ) {
      return;
    }

    if (translateTimer.current) clearTimeout(translateTimer.current);
    let cancelled = false;
    setPreviewBusy(true);
    translateTimer.current = setTimeout(() => {
      void (async () => {
        const [subj, body] = await Promise.all([
          translateForPreview(sourceSubject, previewLang, "subject"),
          translateForPreview(sourcePitch, previewLang, "body"),
        ]);
        if (cancelled) return;
        setPreviewBusy(false);
        if (subj === null && body === null) {
          setTranslatedPreview(null);
          return;
        }
        setTranslatedPreview({
          subject: (subj ?? sourceSubject).trim(),
          pitch: (body ?? sourcePitch).trim(),
          lang: previewLang,
          sourceKey,
        });
      })();
    }, 350);

    return () => {
      cancelled = true;
      if (translateTimer.current) clearTimeout(translateTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile, sourceLang, previewLang, sourceKey, sourcePitch, sourceSubject]);

  const preview = useMemo(() => {
    if (!profile) return null;
    if (
      previewLang !== sourceLang &&
      translatedPreview &&
      translatedPreview.lang === previewLang &&
      translatedPreview.sourceKey === sourceKey
    ) {
      return previewDraft(
        profile,
        previewLang,
        translatedPreview.pitch,
        translatedPreview.subject,
      );
    }
    // Same language, or translating / AI unavailable — show live source.
    return previewDraft(profile, previewLang, sourcePitch, sourceSubject);
  }, [
    profile,
    sourceLang,
    previewLang,
    sourcePitch,
    sourceSubject,
    sourceKey,
    translatedPreview,
  ]);

  if (!profile) {
    return (
      <div
        className="space-y-4 rounded-xl2 border border-stroke p-5"
        role="status"
        aria-busy="true"
        aria-label="Loading profiles"
      >
        <div className="h-10 w-56 max-w-full rounded-lg shimmer" />
        <div className="h-3 w-80 max-w-full rounded shimmer" />
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-3">
            <div className="h-10 w-full rounded-lg shimmer" />
            <div className="h-10 w-full rounded-lg shimmer" />
            <div className="h-40 w-full rounded-lg shimmer" />
          </div>
          <div className="h-56 w-full rounded-xl2 shimmer" />
        </div>
      </div>
    );
  }

  const flashSaved = (field: SavedField) => {
    setSavedField(field);
    if (savedTimer.current) clearTimeout(savedTimer.current);
    savedTimer.current = setTimeout(() => setSavedField(null), 2000);
  };

  const persist = (next: OutreachProfile, field: SavedField) => {
    if (autosaveTimer.current) {
      clearTimeout(autosaveTimer.current);
      autosaveTimer.current = null;
    }
    saveSenderProfile(next);
    setProfiles((prev) => prev.map((p) => (p.id === next.id ? next : p)));
    setActiveId(next.id);
    if (field) flashSaved(field);
  };

  const schedulePersist = (next: OutreachProfile, field: SavedField) => {
    setProfiles((prev) =>
      prev.map((p) => (p.id === next.id ? next : p)),
    );
    setActiveId(next.id);
    setSavedField(null);
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    autosaveTimer.current = setTimeout(() => {
      persist(next, field);
    }, 600);
  };

  const patch = (partial: Partial<OutreachProfile>) => {
    if (!profile) return;
    const next = { ...profile, ...partial };
    setProfiles((prev) =>
      prev.map((p) => (p.id === profile.id ? next : p)),
    );
    setSavedField(null);
  };

  const pitchValue = sourcePitch;
  const subjectValue = sourceSubject;

  const fieldSnapshot = () =>
    JSON.stringify({
      subject: subjectValue.trim(),
      signature: profile.signature.trim() || SIGNATURE_PLACEHOLDER,
      pitch: sourcePitch.trim(),
      name: profile.name.trim(),
    });

  const saveOnBlur = (field: SavedField) => {
    const next = withCanonicalTemplate(profile, {
      subject: subjectValue,
      pitch: pitchValue,
      previewLang,
      signature: profile.signature.trim() || SIGNATURE_PLACEHOLDER,
    });
    const serialized = JSON.stringify({
      subject: next.subjectTemplate,
      signature: next.signature,
      pitch: Object.values(next.pitches)[0] ?? "",
      name: next.name.trim(),
    });
    if (focusSnapshot.current !== null && focusSnapshot.current === serialized) {
      return;
    }
    persist(next, field);
  };

  /** Preview flag only — never moves or rewrites the left-hand template. */
  const switchPreviewLang = (lang: OutreachLang) => {
    setLangMenuOpen(false);
    setPreviewLang(lang);
    const current = profileRef.current;
    if (!current) return;
    // Only persist the flag — leave subject/body/sign-off untouched.
    persist({ ...current, templateLang: lang }, null);
    setSavedField(null);
  };

  const captureFocus = () => {
    focusSnapshot.current = fieldSnapshot();
  };

  const providerLabel = (p: string) => {
    if (p === "workers-ai") return "Workers AI";
    if (p === "groq") return "Groq";
    if (p === "gemini") return "Gemini";
    return p;
  };

  const generatePitch = async (site: string) => {
    setGenerating(true);
    setGenError(null);
    setGenProvider(null);
    try {
      const res = await fetch("/api/ai/pitch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          website: site.trim(),
          companyName: profile.company || undefined,
        }),
      });
      const data = (await res.json()) as {
        pitch?: string;
        provider?: string;
        error?: string;
      };
      if (!res.ok) {
        setGenError(data.error ?? "Could not generate pitch");
        return;
      }
      if (data.pitch) {
        if (data.provider) setGenProvider(data.provider);
        const next = withCanonicalTemplate(
          { ...profile, website: site.trim() },
          {
            subject: subjectValue,
            pitch: data.pitch,
            previewLang,
            signature: profile.signature.trim() || SIGNATURE_PLACEHOLDER,
          },
        );
        persist(next, "pitch");
        setWebsitePrompt(false);
        setWebsiteDraft("");
      }
    } catch {
      setGenError("Network error");
    } finally {
      setGenerating(false);
    }
  };

  const activeCc =
    PREVIEW_LANGS.find((l) => l.id === previewLang)?.cc ?? "gb";

  const SavedHint = ({ field }: { field: SavedField }) => (
    <span
      aria-live="polite"
      className={`text-xs font-medium text-aurora-300 transition-opacity ${
        savedField === field ? "opacity-100" : "pointer-events-none opacity-0"
      }`}
    >
      Saved
    </span>
  );

  const PlaceholderHelp = () => (
    <span
      className="group relative inline-flex"
      title="{company}, {lead_name}, {location}, {segment}, {city}, {website_domain}"
    >
      <HelpIcon className="h-3.5 w-3.5 text-mist-500 transition-colors group-hover:text-mist-300" />
      <span
        role="tooltip"
        className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-2 w-56 -translate-x-1/2 rounded-lg border border-white/10 bg-ink-900 px-2.5 py-2 text-[11px] leading-snug text-mist-200 opacity-0 shadow-xl transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
      >
        Placeholders are replaced per lead:{" "}
        <code className="text-aurora-300">{"{company}"}</code>,{" "}
        <code className="text-aurora-300">{"{lead_name}"}</code>,{" "}
        <code className="text-aurora-300">{"{location}"}</code>,{" "}
        <code className="text-aurora-300">{"{segment}"}</code>,{" "}
        <code className="text-aurora-300">{"{city}"}</code>,{" "}
        <code className="text-aurora-300">{"{website_domain}"}</code>.
      </span>
    </span>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div ref={profileMenuRef} className="relative min-w-0 flex-1 sm:min-w-[14rem]">
          <div className="flex overflow-hidden rounded-lg border border-white/10 bg-ink-900/60 focus-within:border-aurora-400/60">
            <input
              value={profile.name}
              onChange={(e) => patch({ name: e.target.value })}
              onFocus={captureFocus}
              onBlur={() => {
                const name = profile.name.trim() || "Untitled";
                const next = { ...profile, name };
                const prev = loadOutreachProfiles().profiles.find(
                  (p) => p.id === profile.id,
                );
                if (prev && prev.name === name) return;
                persist(next, null);
              }}
              aria-label="Outreach profile name"
              className="min-w-0 flex-1 bg-transparent px-3 py-2 text-sm text-mist-100 outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/70"
            />
            {profiles.length > 1 ? (
              <button
                type="button"
                onClick={() => setProfileMenuOpen((o) => !o)}
                aria-label="Switch outreach profile"
                aria-expanded={profileMenuOpen}
                aria-haspopup="listbox"
                className="shrink-0 border-l border-white/10 px-2.5 text-mist-400 transition-colors hover:bg-white/5 hover:text-mist-100"
              >
                <ChevronDownIcon
                  className={`h-3.5 w-3.5 transition-transform ${
                    profileMenuOpen ? "rotate-180" : ""
                  }`}
                />
              </button>
            ) : null}
          </div>
          {profileMenuOpen && profiles.length > 1 ? (
            <ul
              role="listbox"
              className="absolute left-0 right-0 z-30 mt-1 max-h-56 overflow-y-auto rounded-xl border border-white/10 bg-ink-900 py-1 shadow-xl"
            >
              {profiles.map((p) => (
                <li key={p.id} role="option" aria-selected={p.id === profile.id}>
                  <button
                    type="button"
                    className={`flex w-full px-3 py-2 text-left text-sm ${
                      p.id === profile.id
                        ? "bg-aurora-400/10 text-aurora-300"
                        : "text-mist-200 hover:bg-white/5"
                    }`}
                    onClick={() => {
                      setActiveOutreachProfile(p.id);
                      setActiveId(p.id);
                      setSavedField(null);
                      setProfileMenuOpen(false);
                    }}
                  >
                    {p.name}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>
      <p className="text-xs text-mist-500">
        Outreach profiles are created with each board and stay linked — fill the
        pitch and From address here. Delete a board to remove its profile.
      </p>

      <div className="grid gap-5 lg:grid-cols-2">
        <div className="space-y-4 rounded-xl2 border border-white/10 p-5">
          <label className="block">
            <div className="mb-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-xs font-medium text-mist-500">
                Email subject template
              </span>
              <PlaceholderHelp />
              <SavedHint field="subject" />
            </div>
            <PlaceholderInput
              value={subjectValue}
              onFocus={captureFocus}
              onChange={(e) => {
                if (!profile) return;
                schedulePersist(
                  withCanonicalTemplate(profile, {
                    subject: e.target.value,
                    pitch: pitchValue,
                    previewLang,
                    trim: false,
                  }),
                  "subject",
                );
              }}
              onBlur={() => saveOnBlur("subject")}
              placeholder="Quick note for {company}"
              className="w-full rounded-lg border border-white/10 bg-ink-900/60 outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/70 focus-within:border-aurora-400/60"
            />
          </label>

          <div className="block">
            <div className="mb-1.5 flex min-w-0 flex-wrap items-center justify-between gap-2">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-mist-500">
                Email body template
                <PlaceholderHelp />
                <SavedHint field="pitch" />
              </span>
              <button
                type="button"
                disabled={generating}
                onClick={() => {
                  setWebsitePrompt(true);
                  setGenError(null);
                  setWebsiteDraft(profile.website || "");
                }}
                className="inline-flex items-center gap-1 text-[11px] text-aurora-300 hover:underline disabled:opacity-40"
              >
                {generating ? (
                  <Spinner className="h-3 w-3" />
                ) : (
                  <SparkIcon className="h-3.5 w-3.5" />
                )}
                {generating ? "Generating…" : "Generate from website"}
              </button>
            </div>
            {websitePrompt ? (
              <div className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-aurora-400/20 bg-aurora-400/5 p-2.5">
                <input
                  value={websiteDraft}
                  onChange={(e) => setWebsiteDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && websiteDraft.trim().length >= 3) {
                      void generatePitch(websiteDraft);
                    }
                  }}
                  placeholder="https://yourcompany.com"
                  autoFocus
                  className="min-w-0 flex-1 rounded-md border border-white/10 bg-ink-950/60 px-3 py-2 text-sm text-mist-100 outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/70 placeholder:text-mist-500 focus:border-aurora-400/60"
                />
                <button
                  type="button"
                  disabled={generating || websiteDraft.trim().length < 3}
                  onClick={() => void generatePitch(websiteDraft)}
                  className="rounded-full bg-aurora-400 px-3 py-1.5 text-xs font-medium text-on-accent disabled:opacity-50"
                >
                  Generate
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setWebsitePrompt(false);
                    setWebsiteDraft("");
                  }}
                  className="rounded-full border border-white/10 px-3 py-1.5 text-xs text-mist-400 hover:text-mist-200"
                >
                  Cancel
                </button>
              </div>
            ) : null}
            <PitchEditor
              value={pitchValue}
              onFocus={captureFocus}
              onChange={(html) => {
                if (!profile) return;
                schedulePersist(
                  withCanonicalTemplate(profile, {
                    subject: subjectValue,
                    pitch: html,
                    previewLang,
                    trim: false,
                  }),
                  "pitch",
                );
              }}
              onBlur={() => saveOnBlur("pitch")}
              placeholder="Write your email body…"
            />
            {genProvider && !genError && (
              <p className="mt-1.5 text-xs text-mist-500">
                Generated with{" "}
                <span className="text-mist-300">{providerLabel(genProvider)}</span>
              </p>
            )}
            {genError && <p className="mt-1.5 text-xs text-rose-300">{genError}</p>}
          </div>

          <div className="block">
            <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-xs font-medium text-mist-500">
                Email sign-off template
              </span>
              <PlaceholderHelp />
              <SavedHint field="signOff" />
            </div>
            {/* Div, not label: a label click activates Bold (first button), not the caret. */}
            <PitchEditor
              compact
              value={profile.signature}
              onFocus={captureFocus}
              onChange={(html) => patch({ signature: html })}
              onBlur={() => saveOnBlur("signOff")}
              placeholder={SIGNATURE_PLACEHOLDER}
            />
          </div>

          <SegmentAndSequenceFields
            profile={profile}
            onChange={(next) => persist(next, null)}
          />
        </div>

        {preview ? (
          <div className="relative rounded-xl2 border border-white/10 bg-ink-900/40 p-5">
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(profile.aiPersonalize)}
              onClick={() => {
                const on = !profile.aiPersonalize;
                persist(
                  { ...profile, aiPersonalize: on, staticBody: !on },
                  null,
                );
              }}
              className={`mb-4 flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors ${
                profile.aiPersonalize
                  ? "border-aurora-400/35 bg-aurora-400/10"
                  : "border-white/10 bg-ink-950/40 hover:border-white/15 hover:bg-ink-950/60"
              }`}
            >
              <span className="min-w-0">
                <span className="block text-sm font-medium text-mist-100">
                  AI personalize each email
                </span>
                <span className="mt-0.5 block text-[11px] leading-snug text-mist-500">
                  Slightly vary wording per lead from this template
                </span>
              </span>
              <span
                className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                  profile.aiPersonalize ? "bg-aurora-400" : "bg-white/15"
                }`}
              >
                <span
                  className={`absolute top-0.5 h-5 w-5 rounded-full bg-ink-950 shadow transition-transform ${
                    profile.aiPersonalize ? "left-5" : "left-0.5"
                  }`}
                />
              </span>
            </button>
            <div className="flex items-start justify-between gap-3">
              <p className="text-[10px] uppercase tracking-wider text-mist-500">
                Preview · example to {EXAMPLE_COMPANY}
                <span className="ml-1.5 normal-case tracking-normal text-mist-600">
                  · {langLabel(previewLang)}
                  {previewBusy ? " · translating…" : ""}
                </span>
              </p>
              <div ref={langMenuRef} className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => setLangMenuOpen((o) => !o)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-ink-950/50 transition-colors hover:border-aurora-400/40 hover:bg-ink-900"
                  aria-label={`Preview language: ${langLabel(previewLang)}`}
                  aria-expanded={langMenuOpen}
                  aria-haspopup="listbox"
                  title="Preview language — changes the preview only; template stays as written"
                >
                  <FlagImg cc={activeCc} />
                </button>
                {langMenuOpen ? (
                  <ul
                    role="listbox"
                    className="absolute right-0 z-30 mt-1.5 min-w-[10rem] overflow-hidden rounded-xl border border-white/10 bg-ink-900 py-1 shadow-xl"
                  >
                    {PREVIEW_LANGS.map((l) => {
                      const has = Boolean(profile.pitches[l.id]?.trim());
                      return (
                        <li
                          key={l.id}
                          role="option"
                          aria-selected={previewLang === l.id}
                        >
                          <button
                            type="button"
                            className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm ${
                              previewLang === l.id
                                ? "bg-aurora-400/10 text-aurora-300"
                                : "text-mist-200 hover:bg-white/5"
                            }`}
                            onClick={() => switchPreviewLang(l.id)}
                          >
                            <FlagImg cc={l.cc} />
                            <span className="flex-1">{langLabel(l.id)}</span>
                            {has ? (
                              <span className="text-[10px] text-aurora-400/80">●</span>
                            ) : (
                              <span className="text-[10px] text-mist-600">○</span>
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
              </div>
            </div>
            {preview.missingPitch ? (
              <p className="mt-8 text-center text-sm text-mist-500">
                Preview will appear when the email body template is filled in.
              </p>
            ) : (
              <>
                <p className="mt-3 text-xs text-mist-500">Subject</p>
                <p className="mt-0.5 font-medium text-mist-100">{preview.subject}</p>
                <div className="mt-4 border-t border-white/5 pt-4">
                  <div
                    className="pitch-preview font-sans text-sm leading-relaxed text-mist-300 [&_b]:font-semibold [&_strong]:font-semibold [&_em]:italic [&_i]:italic [&_u]:underline [&_ul]:my-1 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-1 [&_ol]:list-decimal [&_ol]:pl-5"
                    dangerouslySetInnerHTML={{
                      __html: normalizePitchHtml(preview.body),
                    }}
                  />
                </div>
              </>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function SegmentAndSequenceFields({
  profile,
  onChange,
}: {
  profile: OutreachProfile;
  onChange: (next: OutreachProfile) => void;
}) {
  const [segment, setSegment] = useState("");
  const segs = Object.keys(profile.segmentTemplates ?? {});
  return (
    <div className="space-y-3 rounded-xl border border-white/10 p-3">
      <p className="text-xs font-medium text-mist-500">
        Segment templates & follow-ups
      </p>
      <label className="flex items-center gap-2 text-sm text-mist-200">
        <input
          type="checkbox"
          checked={Boolean(profile.sendWindowEnabled)}
          onChange={(e) =>
            onChange({ ...profile, sendWindowEnabled: e.target.checked })
          }
        />
        Queue Send into Madrid business hours (09:00–18:00) with jitter
      </label>
      <div className="flex min-w-0 flex-wrap gap-2">
        <input
          value={segment}
          onChange={(e) => setSegment(e.target.value)}
          placeholder="Segment / company type"
          aria-label="Segment name"
          className="min-w-0 flex-1 rounded-lg border border-white/10 bg-ink-950/60 px-3 py-2 text-sm text-mist-100 outline-none"
        />
        <button
          type="button"
          className="rounded-full border border-white/10 px-3 py-1.5 text-xs text-mist-200"
          onClick={() => {
            const key = segment.trim().toLowerCase();
            if (!key) return;
            onChange({
              ...profile,
              segmentTemplates: {
                ...(profile.segmentTemplates ?? {}),
                [key]: profile.segmentTemplates?.[key] ?? {
                  subjectTemplate: profile.subjectTemplate,
                  pitches: { ...profile.pitches },
                },
              },
            });
            setSegment("");
          }}
        >
          Add segment
        </button>
      </div>
      {segs.map((key) => (
        <div key={key} className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-aurora-300">{key}</span>
            <button
              type="button"
              className="text-[11px] text-mist-500 hover:text-mist-200"
              onClick={() => {
                const next = { ...(profile.segmentTemplates ?? {}) };
                delete next[key];
                onChange({ ...profile, segmentTemplates: next });
              }}
            >
              Remove
            </button>
          </div>
          <input
            value={profile.segmentTemplates?.[key]?.subjectTemplate ?? ""}
            onChange={(e) =>
              onChange({
                ...profile,
                segmentTemplates: {
                  ...(profile.segmentTemplates ?? {}),
                  [key]: {
                    ...(profile.segmentTemplates?.[key] ?? {}),
                    subjectTemplate: e.target.value,
                  },
                },
              })
            }
            aria-label={`${key} subject override`}
            placeholder="Segment subject (falls back to default)"
            className="w-full rounded-lg border border-white/10 bg-ink-950/60 px-3 py-2 text-sm text-mist-100 outline-none"
          />
        </div>
      ))}
      <label className="block text-xs text-mist-500">
        Follow-up steps (Day 3 / 7 / 14). Drafts appear after the first human
        send; each follow-up still needs its own Send click.
        <textarea
          value={(profile.followUpSequence ?? [])
            .map((s) => `${s.delayDays}|${s.subject}|${s.body}`)
            .join("\n")}
          onChange={(e) => {
            const steps = e.target.value
              .split("\n")
              .map((line) => {
                const [d, subject, ...rest] = line.split("|");
                return {
                  delayDays: Number(d),
                  subject: subject ?? "",
                  body: rest.join("|"),
                };
              })
              .filter((s) => Number.isFinite(s.delayDays) && s.delayDays >= 1);
            onChange({ ...profile, followUpSequence: steps });
          }}
          rows={3}
          placeholder={"3|Re: {company}|Just checking in…\n7|Re: {company}|Still relevant?"}
          className="mt-1 w-full rounded-lg border border-white/10 bg-ink-950/60 px-3 py-2 text-sm text-mist-100 outline-none"
        />
      </label>
    </div>
  );
}
