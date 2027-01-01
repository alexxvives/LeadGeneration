"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { SearchIcon, XIcon } from "@/components/icons";
import { api, isAbortError } from "@/lib/client-api";
import { rankLeadSearch, type LeadSearchFields } from "@/lib/lead-search";

export interface LeadSearchPick extends LeadSearchFields {
  crmStage?: string;
}

/**
 * Lead search: icon that expands in place below `lg`; always-visible field at `lg+`.
 * Ranked matches open the lead. Keyboard: arrows, Enter, Escape.
 */
export function CollapsibleLeadSearch({
  value,
  onChange,
  mode = "responsive",
  onExpandedChange,
  leads = [],
  boardId,
  onPickLead,
}: {
  value: string;
  onChange: (next: string) => void;
  mode?: "responsive" | "icon" | "field";
  onExpandedChange?: (open: boolean) => void;
  leads?: LeadSearchPick[];
  boardId?: string | null;
  onPickLead?: (id: string) => void;
}) {
  const inputId = useId();
  const listId = `${inputId}-results`;
  const [open, setOpen] = useState(() => value.trim().length > 0);
  const [active, setActive] = useState(0);
  const [remote, setRemote] = useState<LeadSearchPick[]>([]);
  const [pending, setPending] = useState(false);
  const narrowInputRef = useRef<HTMLInputElement | null>(null);
  const fieldInputRef = useRef<HTMLInputElement | null>(null);
  const toggleRef = useRef<HTMLButtonElement | null>(null);

  const localHits = useMemo(
    () => rankLeadSearch(leads, value, 8).map((hit) => hit.lead),
    [leads, value],
  );
  // While a new query is in flight, never keep the previous remote hits.
  const results = pending ? localHits : remote.length > 0 ? remote : localHits;
  const query = value.trim();
  const showResults = Boolean(
    onPickLead && query && (results.length > 0 || pending),
  );

  useEffect(() => {
    if (value.trim()) setOpen(true);
  }, [value]);

  useEffect(() => {
    onExpandedChange?.(open || value.trim().length > 0);
  }, [open, value, onExpandedChange]);

  useEffect(() => {
    if (open) narrowInputRef.current?.focus();
  }, [open]);

  useEffect(() => {
    setActive(0);
    const q = value.trim();
    setRemote([]);
    if (!q || !onPickLead) {
      setPending(false);
      return;
    }
    setPending(true);
    const controller = new AbortController();
    const handle = window.setTimeout(() => {
      void api
        .searchLeads({ q, boardId, limit: 8, signal: controller.signal })
        .then((data) => {
          if (controller.signal.aborted) return;
          setRemote(data.results);
          setPending(false);
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted || isAbortError(err)) return;
          setRemote([]);
          setPending(false);
        });
    }, 180);
    return () => {
      window.clearTimeout(handle);
      controller.abort();
    };
  }, [value, boardId, onPickLead]);

  const collapse = () => {
    setOpen(false);
    window.setTimeout(() => toggleRef.current?.focus(), 0);
  };

  const pick = (id: string) => {
    onPickLead?.(id);
    onChange("");
    setRemote([]);
    setPending(false);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      if (value) onChange("");
      else collapse();
      return;
    }
    if (!showResults || results.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => (i + 1) % results.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (i - 1 + results.length) % results.length);
    } else if (e.key === "Enter") {
      const hit = results[active] ?? results[0];
      if (hit) {
        e.preventDefault();
        pick(hit.id);
      }
    }
  };

  const resultList = showResults ? (
    <ul
      id={listId}
      role="listbox"
      aria-label="Matching leads"
      aria-busy={pending}
      data-testid="lead-search-results"
      className="absolute left-0 right-0 top-[calc(100%+0.25rem)] z-40 max-h-80 w-auto overflow-y-auto rounded-xl border border-stroke bg-ink-900 py-1 shadow-xl lg:left-auto lg:w-[min(28rem,calc(100vw-1.5rem))]"
    >
      {pending ? (
        <li
          role="presentation"
          className="px-3 py-1.5 text-[11px] text-mist-500"
          data-testid="lead-search-pending"
        >
          Updating results…
        </li>
      ) : null}
      {results.map((lead, index) => (
        <li key={lead.id} role="presentation">
          <button
            type="button"
            role="option"
            aria-selected={index === active}
            data-testid="lead-search-result"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => pick(lead.id)}
            className={`flex w-full flex-col items-start px-3 py-2 text-left text-sm ${
              index === active
                ? "bg-aurora-400/15 text-mist-100"
                : "text-mist-200 hover:bg-white/5"
            }`}
          >
            <span className="whitespace-normal break-words font-medium">
              {lead.company}
            </span>
            <span className="whitespace-normal break-words text-[11px] text-mist-500">
              {[lead.contactName, lead.emails?.[0], lead.phones?.[0]]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </button>
        </li>
      ))}
    </ul>
  ) : null;

  const field = (
    <label
      htmlFor={inputId}
      className="relative inline-flex h-9 min-w-0 flex-1 items-center sm:w-72 sm:flex-none"
    >
      <span className="sr-only">Search leads</span>
      <input
        id={inputId}
        ref={fieldInputRef}
        type="search"
        role="combobox"
        aria-expanded={showResults}
        aria-controls={listId}
        aria-autocomplete="list"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder="Search"
        data-testid="lead-search-input"
        className="h-full w-full rounded-lg border border-stroke bg-ink-900/60 py-0 pl-3 pr-3 text-sm text-mist-100 outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/70 placeholder:text-mist-500 focus:border-aurora-400/50"
      />
      {resultList}
    </label>
  );

  const iconField = (
    <div className="relative flex min-h-11 min-w-0 flex-1 items-center gap-1">
      <label htmlFor={`${inputId}-narrow`} className="relative flex min-h-11 min-w-0 flex-1 items-center">
        <span className="sr-only">Search leads</span>
        <input
          id={`${inputId}-narrow`}
          ref={narrowInputRef}
          type="search"
          role="combobox"
          aria-expanded={showResults}
          aria-controls={listId}
          aria-autocomplete="list"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Search"
          data-testid="lead-search-input"
          className="h-11 w-full min-w-0 rounded-xl border border-white/10 bg-ink-900/60 py-0 pl-3 pr-10 text-base text-mist-100 outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/70 placeholder:text-mist-600 focus:border-aurora-400/50"
        />
        {resultList}
      </label>
      <button
        type="button"
        onClick={() => {
          onChange("");
          collapse();
        }}
        className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-mist-400 transition-colors hover:bg-white/5 hover:text-mist-100"
        aria-label="Close search"
      >
        <XIcon className="h-4 w-4" />
      </button>
    </div>
  );

  const toggle = (
    <button
      ref={toggleRef}
      type="button"
      data-testid="lead-search-toggle"
      aria-label="Search leads"
      aria-expanded={open}
      onClick={() => setOpen(true)}
      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-mist-100 outline-none transition-colors hover:bg-white/5 focus-visible:ring-2 focus-visible:ring-aurora-400/70"
    >
      <SearchIcon className="h-4 w-4" />
    </button>
  );

  const iconBlock = open || value.trim() ? iconField : toggle;

  if (mode === "field") return field;
  if (mode === "icon") return iconBlock;

  return (
    <>
      <div className="lg:hidden">{iconBlock}</div>
      <div className="hidden lg:block">{field}</div>
    </>
  );
}
