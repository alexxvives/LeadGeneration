"use client";

import { useState } from "react";
import type { CrmStage } from "@/lib/types";
import { crmStageLabel } from "@/components/ui";
import { FilterIcon } from "@/components/icons";
import type { InterestFilter } from "@/lib/outreach/interest";
import type { LeadsLayout } from "./studio-ui-prefs";
import { MobileSheet, SheetChoice } from "./MobileSheet";
import { ExportButton } from "./ExportButton";

const STAGES: CrmStage[] = [
  "new",
  "contacted",
  "in_conversation",
  "closed",
  "not_interested",
];

/**
 * Phone-only: one filter icon opens a bottom sheet for layout, stage, sort, and export.
 */
export function LeadsFilterMenu({
  layout,
  onLayout,
  stage,
  onStage,
  interest,
  onInterest,
  boardId,
  canExport,
}: {
  layout: LeadsLayout;
  onLayout: (next: LeadsLayout) => void;
  stage: CrmStage | "all";
  onStage: (next: CrmStage | "all") => void;
  interest: InterestFilter;
  onInterest: (next: InterestFilter) => void;
  boardId?: string | null;
  canExport: boolean;
}) {
  const [open, setOpen] = useState(false);
  const interestActive =
    Boolean(interest.sort) ||
    (interest.minOpens ?? 0) > 0 ||
    (interest.minClicks ?? 0) > 0 ||
    interest.realOpensOnly === true;
  const filtered = stage !== "all" || interestActive;

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        data-testid="leads-filter-menu"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={filtered ? "Filters (active)" : "Filters"}
        onClick={() => setOpen(true)}
        className={`relative inline-flex h-11 w-11 items-center justify-center rounded-full transition-colors ${
          open || filtered
            ? "bg-aurora-400/15 text-aurora-200"
            : "text-mist-100 active:bg-white/5"
        }`}
      >
        <FilterIcon className="h-5 w-5" />
        {filtered ? (
          <span
            className="absolute right-2 top-2 h-1.5 w-1.5 rounded-full bg-aurora-400"
            aria-hidden
          />
        ) : null}
      </button>
      <MobileSheet open={open} title="Filters" onClose={() => setOpen(false)}>
        <p className="px-1 pb-1 text-xs font-medium uppercase tracking-wider text-mist-500">
          Stage
        </p>
        <div className="mb-4 overflow-hidden rounded-xl bg-ink-950/50">
          <SheetChoice
            label="All stages"
            selected={stage === "all"}
            onClick={() => onStage("all")}
          />
          {STAGES.map((s) => (
            <SheetChoice
              key={s}
              label={crmStageLabel(s)}
              selected={stage === s}
              onClick={() => onStage(s)}
            />
          ))}
        </div>
        <p className="px-1 pb-1 text-xs font-medium uppercase tracking-wider text-mist-500">
          Sort
        </p>
        <div className="mb-4 overflow-hidden rounded-xl bg-ink-950/50">
          {(
            [
              [null, "Default order"],
              ["opens", "Opens"],
              ["clicks", "Clicks"],
              ["last_opened", "Last opened"],
            ] as const
          ).map(([value, label]) => (
            <SheetChoice
              key={label}
              label={label}
              selected={(interest.sort ?? null) === value}
              onClick={() => onInterest({ ...interest, sort: value })}
            />
          ))}
        </div>
        <p className="px-1 pb-1 text-xs font-medium uppercase tracking-wider text-mist-500">
          Opens
        </p>
        <div className="mb-4 overflow-hidden rounded-xl bg-ink-950/50">
          {[0, 1, 2, 3].map((n) => (
            <SheetChoice
              key={n}
              label={n === 0 ? "Any opens" : `${n}+ opens`}
              selected={(interest.minOpens ?? 0) === n}
              onClick={() => onInterest({ ...interest, minOpens: n })}
            />
          ))}
        </div>
        <p className="px-1 pb-1 text-xs font-medium uppercase tracking-wider text-mist-500">
          Clicks
        </p>
        <div className="mb-4 overflow-hidden rounded-xl bg-ink-950/50">
          {[0, 1, 2].map((n) => (
            <SheetChoice
              key={n}
              label={n === 0 ? "Any clicks" : `${n}+ clicks`}
              selected={(interest.minClicks ?? 0) === n}
              onClick={() => onInterest({ ...interest, minClicks: n })}
            />
          ))}
          <SheetChoice
            label="Real opens only"
            selected={interest.realOpensOnly === true}
            onClick={() =>
              onInterest({
                ...interest,
                realOpensOnly: interest.realOpensOnly !== true,
              })
            }
          />
        </div>
        <p className="px-1 pb-1 text-xs font-medium uppercase tracking-wider text-mist-500">
          Layout
        </p>
        <div className="mb-4 overflow-hidden rounded-xl bg-ink-950/50">
          <SheetChoice
            label="List"
            selected={layout === "table"}
            onClick={() => onLayout("table")}
          />
          <SheetChoice
            label="Map"
            selected={layout === "map"}
            onClick={() => onLayout("map")}
          />
        </div>
        {canExport ? (
          <div className="flex min-h-11 items-center justify-between rounded-xl bg-ink-950/50 px-3">
            <span className="text-base text-mist-100">Export Excel</span>
            <ExportButton compact boardId={boardId} />
          </div>
        ) : null}
      </MobileSheet>
    </div>
  );
}
