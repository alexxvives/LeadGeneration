"use client";

import { useEffect, useId, useRef, useState } from "react";
import { SearchIcon } from "@/components/lucide-animated/search";
import { Spinner } from "@/components/ui";
import type { PlanId, SearchStrategy } from "@/lib/types";
import { getPlan, LEAD_COUNT_OPTIONS } from "@/lib/plans";
import {
  draftFlagsFromProfile,
  getDefaultOffer,
  loadOutreachProfiles,
  loadSenderProfile,
  OUTREACH_PROFILE_CHANGE_EVENT,
  pitchForLang,
  resolveSignature,
  subjectForLang,
  type OutreachProfile,
} from "@/lib/sender-profile";
import { outreachLangFromLocation } from "@/lib/outreach/locale";
import { deleteSavedIcp, loadSavedIcps, saveIcp } from "@/lib/saved-icps";
import type { SavedIcp } from "@/lib/types";
import { api } from "@/lib/client-api";
import type { LocationSuggestion } from "@/app/api/geocode/route";
import { BulkLockable, useBoardLockUi } from "@/components/studio/board-lock";

export interface SearchValues {
  niche: string;
  location: string;
  senderName: string;
  searchStrategy: SearchStrategy;
  offerNotes: string;
  subjectTemplate: string;
  /** False when no active outreach profile — leads go to Review without drafts. */
  autoDraft: boolean;
  /** @deprecated Prefer aiPersonalize. */
  staticBody?: boolean;
  /** AI rewrite each draft from the email body template. */
  aiPersonalize?: boolean;
  maxLeads: number;
}

const STRATEGIES: {
  id: SearchStrategy;
  label: string;
  summary: string;
  detail: string;
}[] = [
  {
    id: "standard",
    label: "Standard",
    summary: "Up to N companies — email optional.",
    detail:
      "Scrapes the landing header/footer first; only if no email, tries /contacto then /contact. Keeps phone, address, and category even without email. Stops at N leads.",
  },
  {
    id: "complete",
    label: "Complete",
    summary: "Keep going until N leads have an email.",
    detail:
      "Same scrape path. Companies without email are still kept, but the run continues until N emails are found — so you may get more than N leads total.",
  },
];

// ─── Location autocomplete combobox ──────────────────────────────────────────

function LocationCombobox({
  value,
  confirmed,
  onChange,
  onConfirmedChange,
}: {
  value: string;
  confirmed: boolean;
  onChange: (v: string) => void;
  onConfirmedChange: (ok: boolean) => void;
}) {
  const [inputValue, setInputValue] = useState(value);
  const [suggestions, setSuggestions] = useState<LocationSuggestion[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const [activeIndex, setActiveIndex] = useState(-1);

  useEffect(() => {
    setInputValue(value);
  }, [value]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
        setActiveIndex(-1);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  const handleInput = (raw: string) => {
    setInputValue(raw);
    // Typing clears the geocode pick — free-text is still a valid optional location.
    onConfirmedChange(false);
    onChange(raw);
    setActiveIndex(-1);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (raw.trim().length < 2) {
      setSuggestions([]);
      setOpen(false);
      return;
    }
    debounceRef.current = setTimeout(async () => {
      setLoading(true);
      try {
        const { suggestions: s } = await api.suggestLocations(raw);
        setSuggestions(s);
        setOpen(s.length > 0);
        setActiveIndex(s.length > 0 ? 0 : -1);
      } catch {
        setSuggestions([]);
      } finally {
        setLoading(false);
      }
    }, 350);
  };

  const pick = (s: LocationSuggestion) => {
    setInputValue(s.value);
    onChange(s.value);
    onConfirmedChange(true);
    setSuggestions([]);
    setOpen(false);
    setActiveIndex(-1);
  };

  const clear = () => {
    setInputValue("");
    onChange("");
    onConfirmedChange(true); // empty location is allowed
    setSuggestions([]);
    setOpen(false);
    setActiveIndex(-1);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open || suggestions.length === 0) {
      if (e.key === "Escape") setOpen(false);
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => (i + 1) % suggestions.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
    } else if (e.key === "Enter" && activeIndex >= 0) {
      e.preventDefault();
      const s = suggestions[activeIndex];
      if (s) pick(s);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      setActiveIndex(-1);
    }
  };

  const needsPick = inputValue.trim().length > 0 && !confirmed;
  const activeId =
    activeIndex >= 0 ? `${listId}-opt-${activeIndex}` : undefined;

  return (
    <div ref={wrapRef} className="relative">
      <div className="relative">
        <input
          value={inputValue}
          onChange={(e) => handleInput(e.target.value)}
          onKeyDown={onKeyDown}
          onFocus={() => suggestions.length > 0 && setOpen(true)}
          placeholder="City or region"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={activeId}
          className={`w-full rounded-lg border bg-ink-900/60 px-4 py-3 pr-8 text-mist-100 outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/70 transition-colors placeholder:text-mist-500 focus:border-aurora-400/60 ${
            needsPick ? "border-amber-400/40" : "border-white/10"
          }`}
          aria-describedby={needsPick ? `${listId}-hint` : undefined}
        />
        {loading && (
          <span className="absolute right-3 top-1/2 -translate-y-1/2">
            <Spinner className="h-3.5 w-3.5 text-mist-500" />
          </span>
        )}
        {!loading && inputValue && (
          <button
            type="button"
            onClick={clear}
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded px-1.5 text-xs text-mist-500 hover:text-mist-200"
            aria-label="Clear location"
          >
            Clear
          </button>
        )}
      </div>

      {needsPick && (
        <p id={`${listId}-hint`} className="mt-1.5 text-xs text-amber-200/80">
          Pick a suggestion, or Find leads with what you typed
        </p>
      )}

      {open && suggestions.length > 0 && (
        <ul
          id={listId}
          role="listbox"
          className="absolute z-40 mt-1 w-full overflow-hidden rounded-xl border border-white/10 bg-ink-900 shadow-xl"
        >
          {suggestions.map((s, i) => (
            <li
              key={`${s.label}-${i}`}
              id={`${listId}-opt-${i}`}
              role="option"
              aria-selected={i === activeIndex}
            >
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(s);
                }}
                className={`flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm transition-colors ${
                  i === activeIndex
                    ? "bg-aurora-400/10 text-aurora-200"
                    : "text-mist-100 hover:bg-white/5"
                }`}
              >
                {s.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ─── Search panel ─────────────────────────────────────────────────────────────

export function SearchPanel({
  onSearch,
  running,
  compact = false,
  planId = "free",
  leadsRemaining = null,
  findLeadsEnabled = true,
  onProfileChange,
}: {
  onSearch: (v: SearchValues) => void;
  running: boolean;
  compact?: boolean;
  /** Current plan — Free locks higher lead-count options. */
  planId?: PlanId;
  /** Remaining monthly lead credits (null = unmetered / unknown). */
  leadsRemaining?: number | null;
  /** Admin can disable Find leads for this account. */
  findLeadsEnabled?: boolean;
  /** Fired when the Search profile picker changes the active profile. */
  onProfileChange?: () => void;
}) {
  const { bulkLocked: editLocked, hint: lockHint } = useBoardLockUi();
  const [niche, setNiche] = useState("");
  const [location, setLocation] = useState("");
  const [locationConfirmed, setLocationConfirmed] = useState(true);
  const [activeProfile, setActiveProfile] = useState<OutreachProfile | null>(null);
  const [searchStrategy, setSearchStrategy] = useState<SearchStrategy>("standard");
  const [senderName, setSenderName] = useState("");
  // Default 25 — Free can use it when monthly remaining allows (no per-run lock).
  const [maxLeads, setMaxLeads] = useState(25);
  const [open, setOpen] = useState(!compact);
  const [icps, setIcps] = useState<SavedIcp[]>([]);
  const [saveName, setSaveName] = useState("");
  const [showSave, setShowSave] = useState(false);

  // Per-run size may be any preset that fits under the plan monthly cap and
  // remaining credits (no Free-only lock at 10).
  const planMonthlyCap = getPlan(planId).leadCreditsPerMonth;
  const planCap = Math.min(Math.max(...LEAD_COUNT_OPTIONS), planMonthlyCap);

  useEffect(() => {
    const syncProfile = () => {
      const store = loadOutreachProfiles();
      const active =
        store.profiles.find((p) => p.id === store.activeId) ??
        store.profiles[0] ??
        null;
      setActiveProfile(active);
      onProfileChange?.();
    };
    syncProfile();
    const profile = loadSenderProfile();
    setSenderName(resolveSignature(profile));
    setIcps(loadSavedIcps());
    window.addEventListener(OUTREACH_PROFILE_CHANGE_EVENT, syncProfile);
    return () => {
      window.removeEventListener(OUTREACH_PROFILE_CHANGE_EVENT, syncProfile);
    };
  }, [onProfileChange]);

  // Clamp selection if plan/remaining credits shrink.
  useEffect(() => {
    // Insider + null remaining = credits API down — don't invent a batch size.
    if (planId === "insider" && leadsRemaining == null) return;
    const creditCap =
      leadsRemaining == null
        ? planCap
        : Math.max(1, Math.min(planCap, leadsRemaining));
    setMaxLeads((prev) => {
      if (prev <= creditCap) return prev;
      const opts = [...LEAD_COUNT_OPTIONS].filter((n) => n <= creditCap);
      return opts.length > 0 ? opts[opts.length - 1]! : creditCap;
    });
  }, [planCap, leadsRemaining, planId]);

  // Profile follows the sidebar board (ADR 0022) — no separate Search picker.
  const selectedProfile = activeProfile;

  // Admin pause is the only feature gate on the client. Credit / quota checks
  // stay on the server (402) so a Firecrawl usage blip can't look like "Search
  // disabled" when the admin toggle is On.
  const canSubmit =
    findLeadsEnabled && niche.trim().length > 0 && !running && !editLocked;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    const lang = outreachLangFromLocation(location);
    const pitch = selectedProfile
      ? pitchForLang(selectedProfile, lang) || getDefaultOffer(selectedProfile)
      : "";
    const flags = selectedProfile
      ? draftFlagsFromProfile(selectedProfile)
      : { aiPersonalize: false, staticBody: true };
    onSearch({
      niche,
      location,
      senderName: selectedProfile
        ? resolveSignature(selectedProfile)
        : senderName,
      searchStrategy,
      offerNotes: pitch,
      subjectTemplate: selectedProfile
        ? subjectForLang(selectedProfile, lang)
        : "",
      autoDraft: Boolean(selectedProfile),
      staticBody: flags.staticBody,
      aiPersonalize: flags.aiPersonalize,
      maxLeads,
    });
  };

  const active = STRATEGIES.find((s) => s.id === searchStrategy) ?? STRATEGIES[0]!;

  const applyIcp = (icp: SavedIcp) => {
    setNiche(icp.niche);
    setLocation(icp.location);
    setLocationConfirmed(true);
  };

  const handleSaveIcp = () => {
    if (!niche.trim()) return;
    saveIcp({
      name: saveName.trim() || niche.trim(),
      niche,
      location,
      offerNotes: selectedProfile ? getDefaultOffer(selectedProfile) : "",
    });
    setIcps(loadSavedIcps());
    setSaveName("");
    setShowSave(false);
  };

  const handleDeleteIcp = (id: string) => {
    deleteSavedIcp(id);
    setIcps(loadSavedIcps());
  };

  if (compact && !open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="glass inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-medium text-mist-100 transition-transform hover:scale-[1.02]"
      >
        <SearchIcon size={16} className="flex text-aurora-300" aria-hidden />
        New search
      </button>
    );
  }

  return (
    <form
      onSubmit={submit}
      className="glass w-full rounded-xl2 p-5 sm:p-6"
      data-tour="search-panel"
    >
      <div className="grid gap-4 sm:grid-cols-[1.4fr_1fr]">
        <Field label="Who do you want to reach?">
          <input
            autoFocus
            value={niche}
            onChange={(e) => setNiche(e.target.value)}
            placeholder="e.g. dentist clinics"
            className="w-full rounded-lg border border-white/10 bg-ink-900/60 px-4 py-3 text-mist-100 outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/70 transition-colors placeholder:text-mist-500 focus:border-aurora-400/60"
          />
        </Field>
        <Field label="Location" hint="Optional">
          <LocationCombobox
            value={location}
            confirmed={locationConfirmed}
            onChange={setLocation}
            onConfirmedChange={setLocationConfirmed}
          />
        </Field>
      </div>

      {icps.length > 0 ? (
        <div className="mt-4 rounded-xl border border-white/10 bg-ink-950/40 px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="kicker">
              Saved searches
            </p>
            {niche.trim() ? (
              <button
                type="button"
                onClick={() => setShowSave((v) => !v)}
                className="text-xs font-medium text-aurora-300 hover:underline"
              >
                {showSave ? "Cancel" : "Save current"}
              </button>
            ) : null}
          </div>
          {showSave ? (
            <div className="mt-2 flex flex-wrap gap-2">
              <input
                value={saveName}
                onChange={(e) => setSaveName(e.target.value)}
                placeholder="Template name"
                className="min-w-[10rem] flex-1 rounded-lg border border-white/10 bg-ink-900/60 px-3 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/70 focus:border-aurora-400/60"
              />
              <button
                type="button"
                onClick={handleSaveIcp}
                className="rounded-full bg-aurora-400 px-3 py-1.5 text-xs font-medium text-on-accent"
              >
                Save
              </button>
            </div>
          ) : null}
          <ul className="mt-2 flex flex-wrap gap-2">
            {icps.map((icp) => (
              <li key={icp.id} className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-ink-900/50 pl-3 pr-1 py-1 text-xs">
                <button
                  type="button"
                  onClick={() => applyIcp(icp)}
                  className="font-medium text-mist-100 hover:text-aurora-300"
                  title={`${icp.niche}${icp.location ? ` · ${icp.location}` : ""}`}
                >
                  {icp.name}
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteIcp(icp.id)}
                  className="rounded-full px-1.5 py-0.5 text-mist-500 hover:bg-white/5 hover:text-mist-200"
                  aria-label={`Delete ${icp.name}`}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : niche.trim() ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {showSave ? (
            <>
              <input
                value={saveName}
                onChange={(e) => setSaveName(e.target.value)}
                placeholder="Name this search"
                className="min-w-[10rem] flex-1 rounded-lg border border-white/10 bg-ink-900/60 px-3 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/70 focus:border-aurora-400/60"
              />
              <button
                type="button"
                onClick={handleSaveIcp}
                className="rounded-full bg-aurora-400 px-3 py-1.5 text-xs font-medium text-on-accent"
              >
                Save
              </button>
              <button
                type="button"
                onClick={() => setShowSave(false)}
                className="text-xs text-mist-500 hover:text-mist-300"
              >
                Cancel
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setShowSave(true)}
              className="text-xs font-medium text-mist-500 hover:text-aurora-300"
            >
              Save this search for later
            </button>
          )}
        </div>
      ) : null}

      <div className="mt-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="radiogroup"
            aria-label="Search mode"
            className="inline-flex rounded-full border border-white/10 bg-ink-900/60 p-1"
          >
            {STRATEGIES.map((s) => {
              const isActive = s.id === searchStrategy;
              return (
                <button
                  key={s.id}
                  type="button"
                  role="radio"
                  aria-checked={isActive}
                  title={s.summary}
                  onClick={() => setSearchStrategy(s.id)}
                  className={`rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
                    isActive
                      ? "bg-aurora-400 text-on-accent"
                      : "text-mist-300 hover:text-mist-100"
                  }`}
                >
                  {s.label}
                </button>
              );
            })}
          </div>
          <div
            role="radiogroup"
            aria-label="Number of leads to find"
            className="inline-flex flex-wrap gap-1 rounded-full border border-white/10 bg-ink-900/60 p-1"
          >
            {LEAD_COUNT_OPTIONS.map((n) => {
              const overPlan = n > planCap;
              // Metered plans: lock sizes above remaining monthly credits.
              // Insider: credits ≠ leads 1:1 — never lock batch sizes here.
              const overCredits =
                planId !== "insider" &&
                leadsRemaining != null &&
                n > leadsRemaining;
              const disabled = !findLeadsEnabled || overPlan || overCredits;
              const isActive = maxLeads === n;
              return (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={isActive}
                  disabled={disabled}
                  title={
                    overPlan
                      ? `Your plan includes ${planMonthlyCap} leads / month — upgrade for larger batches`
                      : overCredits
                        ? `Only ${leadsRemaining} lead credit${leadsRemaining === 1 ? "" : "s"} left this month`
                        : `Find ${n} leads`
                  }
                  onClick={() => !disabled && setMaxLeads(n)}
                  className={`rounded-full px-3 py-1.5 text-sm font-medium transition-colors ${
                    isActive
                      ? "bg-aurora-400 text-on-accent"
                      : disabled
                        ? "cursor-not-allowed text-mist-600 opacity-50"
                        : "text-mist-300 hover:text-mist-100"
                  }`}
                >
                  {n}
                  {overPlan ? (
                    <span className="ml-1 text-[10px] opacity-70">↑</span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
        <div className="mt-3 rounded-xl border border-white/10 bg-ink-950/40 px-4 py-3">
          <p className="text-sm font-medium text-mist-100">{active.summary}</p>
          <p className="mt-1.5 text-xs leading-relaxed text-mist-400">{active.detail}</p>
        </div>
      </div>
      <div className="mt-5 flex items-center justify-center gap-4">
        <BulkLockable>
          <button
            type="submit"
            disabled={!canSubmit}
            title={editLocked ? lockHint : undefined}
            className="btn-aurora-shine inline-flex items-center justify-center rounded-full px-8 py-3 font-semibold text-on-accent shadow-[0_0_24px_-6px_rgba(67,224,168,0.55)] transition-transform hover:scale-[1.03] disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none disabled:[animation:none]"
          >
          {running ? (
            <>
              <Spinner className="mr-2 h-4 w-4" /> Charting…
            </>
          ) : (
            "Find leads"
          )}
        </button>
        </BulkLockable>
      </div>
    </form>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 flex items-center justify-between text-sm font-medium text-mist-100">
        {label}
        {hint && <span className="text-xs font-normal text-mist-500">{hint}</span>}
      </span>
      {children}
    </label>
  );
}
