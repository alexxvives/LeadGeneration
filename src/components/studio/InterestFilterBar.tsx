"use client";

import { Select } from "@/components/ui/Select";
import type { InterestFilter, InterestSort } from "@/lib/outreach/interest";

export function InterestFilterBar({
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
        className="min-w-0 py-1.5 text-xs sm:min-w-[9rem]"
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
        className="min-w-0 py-1.5 text-xs"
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
        className="min-w-0 py-1.5 text-xs"
        aria-label="Minimum clicks"
      >
        <option value="0">Any clicks</option>
        <option value="1">1+ clicks</option>
        <option value="2">2+ clicks</option>
      </Select>
      <label className="inline-flex min-h-9 items-center gap-2 text-xs text-mist-300">
        <input
          type="checkbox"
          checked={value.realOpensOnly === true}
          onChange={(e) =>
            onChange({ ...value, realOpensOnly: e.target.checked })
          }
          className="h-4 w-4 accent-aurora-400"
        />
        Real opens only
      </label>
    </div>
  );
}
