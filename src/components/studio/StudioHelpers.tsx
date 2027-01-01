"use client";

import { useEffect, useState } from "react";
import { useToast } from "@/components/ui/Toaster";
import Link from "next/link";
import { Spinner } from "@/components/ui";
import { SparkIcon } from "@/components/icons";

export function LayoutToggle({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`rounded-md px-3 py-1.5 font-medium transition-colors ${
        active ? "bg-ink-800 text-mist-100" : "text-mist-500 hover:text-mist-300"
      }`}
    >
      {children}
    </button>
  );
}

/** Compact empty — dashed frame, display title, optional body and aurora CTA. */
export function EmptyState({
  title = "Your board is clear",
  body = "Search a niche, import a list, or add a lead by hand — then send one at a time.",
  actionHref = "/app",
  actionLabel = "Find leads",
  showAction = true,
}: {
  title?: string;
  body?: string;
  actionHref?: string;
  actionLabel?: string;
  showAction?: boolean;
}) {
  return (
    <div className="rounded-xl border border-dashed border-stroke px-6 py-10 text-center sm:px-8">
      <SparkIcon className="mx-auto h-7 w-7 text-aurora-300" />
      <h2 className="mt-3 font-display text-xl font-semibold tracking-tight text-mist-100">{title}</h2>
      {body ? (
        <p className="mx-auto mt-2 max-w-md text-sm text-mist-300">{body}</p>
      ) : null}
      {showAction ? (
        <Link
          href={actionHref}
          className="btn-primary mt-5"
        >
          {actionLabel}
        </Link>
      ) : null}
    </div>
  );
}

/** Page-level load failure. The message is also toasted by the caller when needed. */
export function ErrorBanner({
  children,
  onRetry,
}: {
  children: React.ReactNode;
  onRetry?: () => void;
}) {
  return (
    <div
      className="rounded-xl2 border border-rose-400/20 bg-rose-400/5 px-5 py-4 text-sm text-rose-200"
      role="alert"
    >
      {children}
      {onRetry ? (
        <button
          type="button"
          className="ml-3 text-aurora-300 underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-aurora-400/70"
          onClick={onRetry}
        >
          Retry
        </button>
      ) : null}
    </div>
  );
}

/** One scrolling row of note actions in the lead and collaborator drawers. */
export const noteActionRowClass =
  "grid min-w-0 grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center sm:justify-end";

export function noteActionClass(tone: "amber" | "violet" | "aurora" | "mist") {
  const color = {
    amber: "text-amber-300",
    violet: "text-violet-300",
    aurora: "text-aurora-300",
    mist: "text-mist-400",
  }[tone];
  return `inline-flex min-h-11 shrink-0 items-center justify-center whitespace-nowrap rounded-lg border border-white/10 bg-white/[0.03] px-3 text-sm font-medium underline-offset-2 hover:bg-white/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-aurora-400/60 disabled:opacity-50 sm:justify-start sm:border-0 sm:bg-transparent sm:px-2 md:min-h-0 md:px-0 md:text-[11px] md:font-normal md:hover:underline ${color}`;
}

const SEARCH_PHASES = [
  "Querying the web…",
  "Opening company pages…",
  "Pulling emails & phones…",
  "Scoring fit…",
] as const;

/** Indeterminate progress while a run is in flight (one blocking request). */
export function SearchProgress({ running }: { running: boolean }) {
  const [phase, setPhase] = useState(0);

  useEffect(() => {
    if (!running) {
      setPhase(0);
      return;
    }
    setPhase(0);
    const id = window.setInterval(() => {
      setPhase((p) => (p + 1) % SEARCH_PHASES.length);
    }, 2800);
    return () => window.clearInterval(id);
  }, [running]);

  if (!running) return null;

  return (
    <div className="mt-4 overflow-hidden rounded-xl2 border border-aurora-400/20 bg-aurora-400/5 px-5 py-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium text-aurora-200">{SEARCH_PHASES[phase]}</p>
        <Spinner className="h-4 w-4 text-aurora-300" />
      </div>
      <div className="meter-track mt-3 h-1.5 overflow-hidden rounded-full">
        <div className="h-full w-1/3 animate-pulse rounded-full bg-aurora-400" />
      </div>
      <div className="mt-4 grid gap-2 sm:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="h-14 rounded-lg border border-white/5 bg-ink-950/40 shimmer"
            style={{ animationDelay: `${i * 0.15}s` }}
          />
        ))}
      </div>
      <p className="mt-3 text-xs text-mist-500">
        Working… leads appear when the run finishes — then we open Pipeline.
      </p>
    </div>
  );
}

/** Shown when a resource failed to load — never render failures as "empty". */
export function LoadError({
  message,
  onRetry,
  what = "data",
}: {
  message?: string | null;
  onRetry: () => void;
  what?: string;
}) {
  const { toast } = useToast();
  useEffect(() => {
    if (message) toast("err", message);
  }, [message, toast]);
  return (
    <div
      role="alert"
      className="rounded-xl2 border border-dashed border-red-400/30 px-6 py-10 text-center sm:px-8"
    >
      <h2 className="font-display text-lg font-semibold text-mist-100">
        Couldn&apos;t load {what}
      </h2>
      <button
        type="button"
        onClick={onRetry}
        className="btn-primary mt-5"
      >
        Retry
      </button>
    </div>
  );
}
