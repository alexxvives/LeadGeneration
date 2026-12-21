"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/client-api";
import type { BoardSummary, CrmStage, DashboardStats, WorkspaceSummary } from "@/lib/types";
import Link from "next/link";
import { CRM_STAGE_DOT } from "@/components/ui";
import { DashboardSkeleton, DeferredSkeleton } from "./skeletons";

const STAGE_LABELS: Record<CrmStage, string> = {
  new: "New",
  contacted: "Contacted",
  in_conversation: "In conversation",
  closed: "Closed",
  not_interested: "Not interested",
};

const STAGE_COLORS = CRM_STAGE_DOT;

function pct(part: number, whole: number): string {
  if (whole <= 0) return "0%";
  return `${Math.round((part / whole) * 100)}%`;
}

function BarChart({
  items,
}: {
  items: { label: string; value: number; color: string }[];
}) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <div className="space-y-2.5">
      {items.map((item) => (
        <div key={item.label}>
          <div className="mb-1 flex justify-between text-xs">
            <span className="text-mist-300">{item.label}</span>
            <span className="tabular-nums text-mist-100">{item.value}</span>
          </div>
          <div className="h-2 overflow-hidden rounded-lg bg-ink-950">
            <div
              className={`h-full rounded-lg ${item.color} transition-[width] duration-200 ease-out`}
              style={{ width: `${(item.value / max) * 100}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

function StatCard({
  label,
  value,
  hint,
}: {
  label: string;
  value: string | number;
  hint?: string;
}) {
  return (
    <div className="studio-surface min-w-0 p-4">
      <p className="text-xs font-medium text-mist-500">{label}</p>
      <p className="mt-2 text-2xl font-semibold tabular-nums tracking-tight text-mist-100 sm:text-3xl">
        {value}
      </p>
      {hint ? <p className="mt-1 text-xs tabular-nums text-mist-500">{hint}</p> : null}
    </div>
  );
}

export function DashboardView({
  boardFilterId,
  boards: boardsProp,
}: {
  /** Sidebar board id. Dashboard follows this 1:1. */
  boardFilterId?: string | null;
  boards?: BoardSummary[];
}) {
  const filter =
    boardFilterId && boardFilterId !== "all"
      ? boardFilterId
      : (boardsProp?.[0]?.id ?? "all");
  const [data, setData] = useState<(DashboardStats & { workspace: WorkspaceSummary }) | null>(
    null,
  );
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErr(null);
    setData(null);
    api
      .dashboard(filter === "all" ? null : filter)
      .then((d) => {
        if (!cancelled) setData(d);
      })
      .catch((e) => {
        if (!cancelled) setErr(e instanceof Error ? e.message : "Failed to load");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [filter]);

  const boardOptions = boardsProp ?? data?.boards ?? [];

  return (
    <DeferredSkeleton loading={loading || !data} skeleton={<DashboardSkeleton />}>
      {err ? (
        <div className="py-12 text-center">
          <p className="text-sm text-rose-600">{err}</p>
          <button
            type="button"
            className="mt-3 text-sm text-aurora-300 underline-offset-2 hover:underline"
            onClick={() => {
              setErr(null);
              setLoading(true);
              setData(null);
              void api
                .dashboard(filter === "all" ? null : filter)
                .then(setData)
                .catch((e) =>
                  setErr(e instanceof Error ? e.message : "Failed to load"),
                )
                .finally(() => setLoading(false));
            }}
          >
            Retry
          </button>
        </div>
      ) : !data ? (
        <p className="py-12 text-center text-sm text-mist-500">No data</p>
      ) : (
        <DashboardLoaded
          data={data}
          filter={filter}
          boardOptions={boardOptions}
        />
      )}
    </DeferredSkeleton>
  );
}

function DashboardLoaded({
  data,
  filter,
  boardOptions,
}: {
  data: DashboardStats & { workspace: WorkspaceSummary };
  filter: string;
  boardOptions: BoardSummary[];
}) {
  const stageItems = (Object.keys(STAGE_LABELS) as CrmStage[]).map((k) => ({
    label: STAGE_LABELS[k],
    value: data.byCrmStage[k] ?? 0,
    color: STAGE_COLORS[k],
  }));

  const scopeLabel =
    filter === "all"
      ? "All boards"
      : (boardOptions.find((b) => b.id === filter)?.name ?? "Board");

  const sentToday = data.mailboxHealth.reduce((n, m) => n + m.sentToday, 0);
  const capToday = data.mailboxHealth.reduce((n, m) => n + m.effectiveCap, 0);
  const sent = data.funnel?.sent ?? data.sentCount;
  const replied = data.funnel?.replied ?? 0;
  const bounced = data.funnel?.bounced ?? 0;
  const ready = data.draftedCount;
  const conversations = data.byCrmStage.in_conversation ?? 0;
  const boardQ = filter && filter !== "all" ? `&board=${encodeURIComponent(filter)}` : "";

  return (
    <div className="min-w-0 space-y-5">
      <div className="grid min-w-0 grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
        <StatCard
          label="Sent today / cap"
          value={capToday > 0 ? `${sentToday} / ${capToday}` : String(sentToday)}
          hint={scopeLabel}
        />
        <StatCard label="Ready to send" value={ready} hint="Drafts waiting in Outreach" />
        <StatCard label="Reply rate" value={pct(replied, sent)} hint={`${replied} replied`} />
        <StatCard label="Bounce rate" value={pct(bounced, sent)} hint={`${bounced} bounced`} />
      </div>

      <div className="studio-surface min-w-0 p-4 sm:p-5">
        <h2 className="text-base font-semibold tracking-tight text-mist-100">
          Pipeline funnel
        </h2>
        <p className="mt-1 text-xs text-mist-500">
          Imported → With email → Drafted → Sent → Replied → Closed · {scopeLabel}
        </p>
        <ol className="mt-4 grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {(
            [
              ["Imported", data.funnel?.imported ?? data.totalLeads],
              ["With email", data.funnel?.withEmail ?? 0],
              ["Drafted", data.funnel?.drafted ?? data.draftedCount],
              ["Sent", sent],
              ["Replied", replied],
              ["Closed", data.funnel?.closed ?? data.byCrmStage.closed ?? 0],
            ] as const
          ).map(([label, value]) => (
            <li key={label} className="min-w-0 rounded-lg border border-stroke bg-ink-950 px-3 py-3">
              <p className="truncate text-xs font-medium text-mist-500">{label}</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums tracking-tight text-mist-100">
                {value}
              </p>
            </li>
          ))}
        </ol>
      </div>

      <div className="grid min-w-0 gap-3 lg:grid-cols-3">
        <Link
          href={`/app?view=outreach${boardQ}`}
          className="studio-surface card-hover block p-4"
        >
          <p className="text-xs font-medium text-mist-500">Next step</p>
          <p className="mt-2 text-sm font-semibold text-mist-100">
            <span className="tabular-nums">{ready}</span> leads ready in Outreach
          </p>
          <p className="mt-1 text-xs text-mist-500">Review drafts and send one lead at a time.</p>
        </Link>
        <Link
          href={`/app?view=conversations${boardQ}`}
          className="studio-surface card-hover block p-4"
        >
          <p className="text-xs font-medium text-mist-500">Next step</p>
          <p className="mt-2 text-sm font-semibold text-mist-100">
            <span className="tabular-nums">{conversations}</span> replies in Conversations
          </p>
          <p className="mt-1 text-xs text-mist-500">Open active dialogues on this board.</p>
        </Link>
        <Link
          href="/app/settings"
          className="studio-surface card-hover block p-4"
        >
          <p className="text-xs font-medium text-mist-500">Mailbox health</p>
          <p className="mt-2 text-sm font-semibold tabular-nums text-mist-100">
            {data.mailboxHealth.length === 0
              ? "No mailboxes yet"
              : `${sentToday} / ${capToday || "—"} sent today`}
          </p>
          <p className="mt-1 text-xs text-mist-500">Caps, pause state, and last send.</p>
        </Link>
      </div>

      {(data.mailboxHealth?.length ?? 0) > 0 ? (
        <div className="studio-surface min-w-0 overflow-x-auto p-4 sm:p-5">
          <h2 className="text-base font-semibold tracking-tight text-mist-100">
            Mailbox health
          </h2>
          <table className="mt-4 w-full min-w-0 text-left text-sm">
            <thead className="text-xs text-mist-500">
              <tr>
                <th className="pb-2 pr-3 font-medium">Mailbox</th>
                <th className="pb-2 pr-3 text-right font-medium">Today</th>
                <th className="pb-2 pr-3 text-right font-medium">Errors</th>
                <th className="pb-2 text-right font-medium">Last send</th>
              </tr>
            </thead>
            <tbody>
              {data.mailboxHealth.map((m) => {
                const paused =
                  Boolean(m.pausedUntil) &&
                  Date.parse(m.pausedUntil ?? "") > Date.now();
                return (
                  <tr key={m.id} className="border-t border-stroke">
                    <td className="max-w-[12rem] truncate py-2 pr-3 text-mist-100">
                      {m.fromEmail}
                      {paused ? (
                        <span className="ml-2 text-[11px] text-amber-600">Paused</span>
                      ) : null}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums text-mist-300">
                      {m.sentToday}/{m.effectiveCap}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums text-mist-300">
                      {m.consecutiveErrors}
                    </td>
                    <td className="py-2 text-right tabular-nums text-mist-400">
                      {m.lastSentAt
                        ? new Date(m.lastSentAt).toLocaleString()
                        : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}

      <div className="studio-surface p-4 sm:p-5">
        <h2 className="text-base font-semibold tracking-tight text-mist-100">
          Pipeline stages
        </h2>
        <p className="mt-1 text-xs text-mist-500">CRM stage · {scopeLabel}</p>
        <div className="mt-4">
          <BarChart items={stageItems} />
        </div>
      </div>
    </div>
  );
}
