"use client";

import { useState } from "react";
import { Select } from "@/components/ui/Select";
import type { InterestFilter, InterestSort } from "@/lib/outreach/interest";

function activeFilterCount(value: InterestFilter): number {
  return (
    (value.sort ? 1 : 0) +
    ((value.minOpens ?? 0) > 0 ? 1 : 0) +
    ((value.minClicks ?? 0) > 0 ? 1 : 0) +
    (value.realOpensOnly ? 1 : 0)
  );
}

function InterestControls({
  value,
  onChange,
}: {
  value: InterestFilter;
  onChange: (next: InterestFilter) => void;
}) {
  const sort = value.sort ?? "";
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <Select
        value={sort}
        onChange={(e) =>
          onChange({
            ...value,
            sort: (e.target.value || null) as InterestSort | null,
          })
        }
        className="min-h-11 min-w-0 py-1.5 text-base sm:min-w-[9rem] sm:text-xs"
        aria-label="Sort by interest"
      >
        <option value="">Default order</option>
        <option value="opens">Opens</option>
        <option value="clicks">Clicks</option>
        <option value="last_opened">Last opened</option>
      </Select>
      <Select
        value={String(value.minOpens ?? 0)}
        onChange={(e) =>
          onChange({ ...value, minOpens: Number(e.target.value) || 0 })
        }
        className="min-h-11 min-w-0 py-1.5 text-base sm:text-xs"
        aria-label="Minimum opens"
      >
        <option value="0">Any opens</option>
        <option value="1">1+ opens</option>
        <option value="2">2+ opens</option>
        <option value="3">3+ opens</option>
      </Select>
      <Select
        value={String(value.minClicks ?? 0)}
        onChange={(e) =>
          onChange({ ...value, minClicks: Number(e.target.value) || 0 })
        }
        className="min-h-11 min-w-0 py-1.5 text-base sm:text-xs"
        aria-label="Minimum clicks"
      >
        <option value="0">Any clicks</option>
        <option value="1">1+ clicks</option>
        <option value="2">2+ clicks</option>
      </Select>
      <label className="inline-flex min-h-11 items-center gap-2 text-sm text-mist-300">
        <input
          type="checkbox"
          checked={value.realOpensOnly === true}
          onChange={(e) =>
            onChange({ ...value, realOpensOnly: e.target.checked })
          }
          className="h-5 w-5 accent-aurora-400"
        />
        Real opens only
      </label>
    </div>
  );
}

export function InterestFilterBar({
  value,
  onChange,
  phone = false,
}: {
  value: InterestFilter;
  onChange: (next: InterestFilter) => void;
  phone?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const active = activeFilterCount(value);

  if (!phone) {
    return <InterestControls value={value} onChange={onChange} />;
  }

  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-label={active > 0 ? `Filters, ${active} active` : "Filters"}
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex min-h-11 items-center gap-1.5 rounded-xl border px-3 text-sm font-medium ${
          active > 0
            ? "border-aurora-400/40 bg-aurora-400/10 text-aurora-200"
            : "border-stroke bg-ink-900/60 text-mist-100"
        }`}
      >
        Filters
        {active > 0 ? (
          <span className="rounded-full bg-aurora-400/20 px-1.5 text-xs tabular-nums text-aurora-200">
            {active}
          </span>
        ) : null}
      </button>
      {open ? (
        <div className="order-last basis-full rounded-xl border border-stroke bg-ink-900 p-3">
          <InterestControls value={value} onChange={onChange} />
        </div>
      ) : null}
    </>
  );
}
