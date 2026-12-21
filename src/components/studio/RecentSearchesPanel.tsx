"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/client-api";
import type { LeadWithOutreach, Run } from "@/lib/types";

function relativeTime(iso: string): string {
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return "";
  const delta = Date.now() - then;
  const mins = Math.round(delta / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 14) return `${days}d ago`;
  return new Date(then).toLocaleDateString();
}

export function RecentSearchesPanel({
  boardId,
  leads,
  onRerun,
}: {
  boardId: string | null;
  leads: LeadWithOutreach[];
  onRerun: (run: Run) => void;
}) {
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .listRuns()
      .then(({ runs: list }) => {
        if (!cancelled) setRuns(list);
      })
      .catch((e) => {
        if (!cancelled) setErr(e instanceof Error ? e.message : "Could not load searches");
      });
    return () => {
      cancelled = true;
    };
  }, [boardId]);

  const scoped = (runs ?? [])
    .filter((r) => !boardId || r.boardId === boardId)
    .slice(0, 8);

  return (
    <section className="studio-surface flex min-h-[22rem] flex-col p-5">
      <h2 className="text-sm font-semibold tracking-tight text-mist-100">
        Recent searches
      </h2>
      <p className="mt-1 text-xs text-mist-500">
        Re-run a previous niche on this board.
      </p>
      {err ? (
        <p className="mt-6 text-sm text-rose-600">{err}</p>
      ) : runs == null ? (
        <p className="mt-6 text-sm text-mist-500">Loading…</p>
      ) : scoped.length === 0 ? (
        <div className="mt-8 rounded-xl border border-dashed border-stroke px-4 py-8 text-center">
          <p className="text-sm font-medium text-mist-100">No searches yet</p>
          <p className="mt-1 text-xs text-mist-500">
            Find leads on the left. Recent runs will land here for one-click re-run.
          </p>
        </div>
      ) : (
        <ul className="mt-4 divide-y divide-stroke">
          {scoped.map((run) => {
            const runLeads = leads.filter((l) => l.runId === run.id);
            const emailsFound = runLeads.filter((l) => l.emails.some((e) => e.trim())).length;
            return (
              <li key={run.id} className="flex items-start justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-mist-100">{run.niche}</p>
                  <p className="mt-0.5 truncate text-xs text-mist-500">
                    {run.location?.trim() || "Any location"}
                    {" · "}
                    <span className="tabular-nums">{run.leadCount}</span> leads
                    {" · "}
                    <span className="tabular-nums">{emailsFound}</span> emails
                  </p>
                  <p className="mt-0.5 text-[11px] tabular-nums text-mist-500">
                    {relativeTime(run.createdAt)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onRerun(run)}
                  className="btn-secondary shrink-0"
                >
                  Re-run
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
