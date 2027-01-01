"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/client-api";
import type { BoardSummary, CrmStage, DashboardStats, WorkspaceSummary } from "@/lib/types";
import {
  clickRateHint,
  formatRate,
  openRateHint,
} from "@/lib/outreach/engagement";
import Link from "next/link";
import { CRM_STAGE_DOT } from "@/components/ui";
import { DashboardSkeleton, DeferredSkeleton } from "./skeletons";
import { useToast } from "@/components/ui/Toaster";

const STAGE_LABELS: Record<CrmStage, string> = {
  new: "New",
  contacted: "Contacted",
  in_conversation: "In conversation",
  closed: "Closed",
  not_interested: "Not interested",
};

const STAGE_COLORS = CRM_STAGE_DOT;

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
            <span className="font-display tabular-nums text-mist-100">{item.value}</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-ink-950/60">
            <div
              className={`h-full rounded-full ${item.color} transition-[width] duration-200 ease-out`}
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
  title,
}: {
  label: string;
  value: string | number;
  hint?: string;
  title?: string;
}) {
  return (
    <div className="studio-surface min-w-0 p-4 sm:p-5" title={title}>
      <p className="kicker">{label}</p>
      <p className="mt-2 font-display text-2xl font-semibold tabular-nums tracking-tight text-mist-100 sm:text-3xl">{value}</p>
      {hint ? (
        <p className="mt-1 hidden text-xs text-mist-500 lg:block">{hint}</p>
      ) : null}
    </div>
  );
}

function MetricRow({
  label,
  value,
  title,
}: {
  label: string;
  value: string | number;
  title?: string;
}) {
  return (
    <div className="flex min-h-11 items-center justify-between gap-3 px-4 py-2" title={title}>
      <span className="text-sm text-mist-400">{label}</span>
      <span className="font-display text-lg font-semibold tabular-nums text-mist-100">{value}</span>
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
  // Sidebar always has one board; fall back to the first board, never "all".
  const filter =
    boardFilterId && boardFilterId !== "all"
      ? boardFilterId
      : (boardsProp?.[0]?.id ?? "all");
  const [data, setData] = useState<(DashboardStats & { workspace: WorkspaceSummary }) | null>(
    null,
  );
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const { toast } = useToast();

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErr(null);
    // Drop stale board stats immediately so the sidebar filter never lies.
    setData(null);
    api
      .dashboard(filter === "all" ? null : filter)
      .then((d) => {
        if (!cancelled) setData(d);
      })
      .catch((e) => {
        if (!cancelled) {
          const message = e instanceof Error ? e.message : "Failed to load";
          setErr(message);
          toast("err", message);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [filter, toast]);

  const boardOptions = boardsProp ?? data?.boards ?? [];

  return (
    <DeferredSkeleton loading={loading || !data} skeleton={<DashboardSkeleton />}>
      {err ? (
        <div className="py-12 text-center">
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
                .catch((e) => {
                  const message = e instanceof Error ? e.message : "Failed to load";
                  setErr(message);
                  toast("err", message);
                })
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

  return (
        <div className="min-w-0 space-y-6">
      <div className="grid min-w-0 grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
        <StatCard label="Total leads" value={data.totalLeads} />
        <StatCard label="Emails sent" value={data.sentCount} />
        <StatCard label="Drafts ready" value={data.draftedCount} />
        <StatCard
          label="Contacted"
          value={
            (data.byCrmStage.contacted ?? 0) +
            (data.byCrmStage.in_conversation ?? 0) +
            (data.byCrmStage.closed ?? 0)
          }
          hint={filter === "all" ? "Past New across boards" : `On ${scopeLabel}`}
        />
      </div>

      <div className="studio-surface divide-y divide-stroke lg:hidden">
        <MetricRow
          label="Opened"
          value={data.trackingAvailable ? (data.opened ?? 0) : "—"}
          title={
            data.trackingAvailable
              ? "Sends with at least one open"
              : "Opens are tracked on Maileroo boards only"
          }
        />
        <MetricRow
          label="Open rate"
          value={data.trackingAvailable ? formatRate(data.openRate) : "—"}
          title={
            data.trackingAvailable
              ? openRateHint(data.openRateBasis)
              : "Opens are tracked on Maileroo boards only"
          }
        />
        <MetricRow
          label="Clicked"
          value={data.trackingAvailable ? (data.clicked ?? 0) : "—"}
          title={
            data.trackingAvailable
              ? "Sends with at least one click"
              : "Clicks are tracked on Maileroo boards only"
          }
        />
        <MetricRow
          label="Click rate"
          value={data.trackingAvailable ? formatRate(data.clickRate) : "—"}
          title={
            data.trackingAvailable
              ? clickRateHint(data.openRateBasis)
              : "Clicks are tracked on Maileroo boards only"
          }
        />
        <MetricRow label="Delivered" value={data.delivered ?? 0} title="Delivery webhooks" />
        <MetricRow
          label="Bounced"
          value={data.bounced ?? 0}
          title="Includes SMTP reason on the lead"
        />
        <MetricRow
          label="Deferred"
          value={data.deferred ?? 0}
          title="Delayed, not yet delivered"
        />
        <MetricRow label="Complaints" value={data.complained ?? 0} title="Spam complaints" />
        <MetricRow
          label="Delivery rate"
          value={formatRate(data.deliveryRate)}
          title="Delivered ÷ sent"
        />
      </div>

      <div className="hidden min-w-0 grid-cols-2 gap-3 lg:grid lg:grid-cols-4 lg:gap-4">
        <StatCard
          label="Opened"
          value={data.trackingAvailable ? (data.opened ?? 0) : "—"}
          hint={data.trackingAvailable ? "Unique opens" : "Not tracked"}
          title={
            data.trackingAvailable
              ? "Sends with at least one open"
              : "Opens are tracked on Maileroo boards only"
          }
        />
        <StatCard
          label="Open rate"
          value={data.trackingAvailable ? formatRate(data.openRate) : "—"}
          hint={
            data.trackingAvailable
              ? openRateHint(data.openRateBasis)
              : "Not tracked"
          }
          title={
            data.trackingAvailable
              ? openRateHint(data.openRateBasis)
              : "Opens are tracked on Maileroo boards only"
          }
        />
        <StatCard
          label="Clicked"
          value={data.trackingAvailable ? (data.clicked ?? 0) : "—"}
          hint={data.trackingAvailable ? "Unique clicks" : "Not tracked"}
          title={
            data.trackingAvailable
              ? "Sends with at least one click"
              : "Clicks are tracked on Maileroo boards only"
          }
        />
        <StatCard
          label="Click rate"
          value={data.trackingAvailable ? formatRate(data.clickRate) : "—"}
          hint={
            data.trackingAvailable
              ? clickRateHint(data.openRateBasis)
              : "Not tracked"
          }
          title={
            data.trackingAvailable
              ? clickRateHint(data.openRateBasis)
              : "Clicks are tracked on Maileroo boards only"
          }
        />
      </div>

      <div className="hidden min-w-0 grid-cols-2 gap-3 lg:grid lg:grid-cols-5 lg:gap-4">
        <StatCard
          label="Delivered"
          value={data.delivered ?? 0}
          hint="Delivery webhooks"
        />
        <StatCard
          label="Bounced"
          value={data.bounced ?? 0}
          hint="Includes SMTP reason on the lead"
        />
        <StatCard
          label="Deferred"
          value={data.deferred ?? 0}
          hint="Delayed, not yet delivered"
        />
        <StatCard
          label="Complaints"
          value={data.complained ?? 0}
          hint="Spam complaints"
        />
        <StatCard
          label="Delivery rate"
          value={formatRate(data.deliveryRate)}
          hint="Delivered ÷ sent"
        />
      </div>

      <div className="studio-surface min-w-0 p-4 max-lg:rounded-xl max-lg:p-0 sm:p-6">
        <h2 className="px-4 pt-3 font-display text-lg font-semibold tracking-tight text-mist-100 lg:px-0 lg:pt-0">
          Conversion funnel
        </h2>
        <ol className="mt-2 divide-y divide-stroke lg:mt-4 lg:grid lg:min-w-0 lg:grid-cols-6 lg:gap-3 lg:divide-y-0">
          {(
            [
              ["Imported", data.funnel?.imported ?? data.totalLeads],
              ["With email", data.funnel?.withEmail ?? 0],
              ["Drafted", data.funnel?.drafted ?? data.draftedCount],
              ["Sent", data.funnel?.sent ?? data.sentCount],
              ["Replied", data.funnel?.replied ?? 0],
              ["Closed", data.funnel?.closed ?? data.byCrmStage.closed ?? 0],
            ] as const
          ).map(([label, value]) => (
            <li key={label} className="flex min-h-11 min-w-0 items-center justify-between px-4 py-2 lg:block lg:rounded-lg lg:border lg:border-stroke lg:bg-ink-950/40 lg:px-3 lg:py-3">
              <p className="kicker truncate">{label}</p>
              <p className="font-display text-lg font-semibold tabular-nums tracking-tight text-mist-100 lg:mt-1 lg:text-2xl">
                {value}
              </p>
            </li>
          ))}
        </ol>
      </div>

      {(data.mailboxHealth?.length ?? 0) > 0 ? (
        <div className="studio-surface min-w-0 overflow-x-auto p-4 sm:p-6">
          <h2 className="font-display text-lg font-semibold tracking-tight text-mist-100">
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
                        <span className="ml-2 text-[11px] text-amber-300">Paused</span>
                      ) : null}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums text-mist-300">
                      {m.sentToday}/{m.effectiveCap}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums text-mist-300">
                      {m.consecutiveErrors}
                      {m.lastError ? (
                        <span className="ml-1 text-[11px] text-rose-300" title={m.lastError}>
                          !
                        </span>
                      ) : null}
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

      <div className="grid min-w-0 gap-6 lg:grid-cols-2">
        <div className="studio-surface p-4 sm:p-6">
          <h2 className="font-display text-lg font-semibold tracking-tight text-mist-100">
            Pipeline stages
          </h2>
          <div className="mt-4">
            <BarChart items={stageItems} />
          </div>
        </div>

        <div className="studio-surface p-4 sm:p-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-lg font-semibold tracking-tight text-mist-100">Boards</h2>
            </div>
            <Link
              href="/app?view=boards"
              className="inline-flex min-h-11 items-center text-sm font-medium text-aurora-300 hover:underline lg:min-h-0 lg:text-xs"
            >
              Manage
            </Link>
          </div>
          <ul className="mt-5 space-y-3">
            {data.boards.map((b) => {
              const pct =
                b.leadCount > 0 ? Math.round((b.closedCount / b.leadCount) * 100) : 0;
              return (
                <li key={b.id}>
                  <div className="flex min-w-0 items-center justify-between gap-3 text-sm">
                    <span className="min-w-0 truncate font-medium text-mist-100">
                      {b.name}
                    </span>
                    <span className="shrink-0 tabular-nums text-mist-400">
                      {b.leadCount} · {b.sentCount} sent
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-ink-950/60">
                    <div
                      className="h-full rounded-full bg-aurora-400/80"
                      style={{ width: `${Math.max(pct, b.leadCount ? 4 : 0)}%` }}
                      title={`${pct}% closed`}
                    />
                  </div>
                </li>
              );
            })}
            {data.boards.length === 0 ? (
              <li className="text-sm text-mist-500">No boards yet</li>
            ) : null}
          </ul>
        </div>
      </div>
    </div>
  );
}
