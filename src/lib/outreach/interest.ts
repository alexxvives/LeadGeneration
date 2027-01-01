/**
 * Call-list interest: open / click / last-opened filters and sort.
 * Shared by the studio Leads + Outreach views and MCP list_leads.
 */

import type { LeadWithOutreach, Outreach } from "@/lib/types";

export type InterestSort = "opens" | "clicks" | "last_opened";

export interface InterestFilter {
  minOpens?: number;
  minClicks?: number;
  realOpensOnly?: boolean;
  sort?: InterestSort | null;
}

export function outreachOpenCount(o: Outreach | null | undefined): number {
  return o?.openCount ?? 0;
}

export function outreachRealOpenCount(o: Outreach | null | undefined): number {
  return o?.realOpenCount ?? 0;
}

export function outreachClickCount(o: Outreach | null | undefined): number {
  return o?.clickCount ?? 0;
}

export function outreachLastOpenedAt(
  o: Outreach | null | undefined,
): string | null {
  return o?.lastOpenedAt ?? o?.firstOpenedAt ?? null;
}

export function leadMatchesInterest(
  lead: Pick<LeadWithOutreach, "outreach">,
  filter: InterestFilter,
): boolean {
  const o = lead.outreach;
  if (filter.realOpensOnly && outreachRealOpenCount(o) < 1) return false;
  if ((filter.minOpens ?? 0) > 0 && outreachOpenCount(o) < (filter.minOpens ?? 0)) {
    return false;
  }
  if (
    (filter.minClicks ?? 0) > 0 &&
    outreachClickCount(o) < (filter.minClicks ?? 0)
  ) {
    return false;
  }
  return true;
}

export function compareInterest(
  a: Pick<LeadWithOutreach, "outreach" | "company">,
  b: Pick<LeadWithOutreach, "outreach" | "company">,
  sort: InterestSort,
): number {
  if (sort === "opens") {
    const diff = outreachOpenCount(b.outreach) - outreachOpenCount(a.outreach);
    if (diff !== 0) return diff;
  } else if (sort === "clicks") {
    const diff = outreachClickCount(b.outreach) - outreachClickCount(a.outreach);
    if (diff !== 0) return diff;
  } else {
    const aAt = outreachLastOpenedAt(a.outreach) ?? "";
    const bAt = outreachLastOpenedAt(b.outreach) ?? "";
    const diff = bAt.localeCompare(aAt);
    if (diff !== 0) return diff;
  }
  return a.company.localeCompare(b.company, undefined, { sensitivity: "base" });
}

export function applyInterestFilter<T extends LeadWithOutreach>(
  leads: T[],
  filter: InterestFilter,
): T[] {
  const next = leads.filter((l) => leadMatchesInterest(l, filter));
  if (!filter.sort) return next;
  return [...next].sort((a, b) => compareInterest(a, b, filter.sort!));
}
