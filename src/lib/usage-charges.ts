/**
 * Monthly usage-charge alerts for variable-plan leads (LUMIA).
 *
 * Derived from the lead tree (`*_plan_var`) plus `__activation_date` — no
 * extra rows. The Hermes calendar shows the 1st of each month after
 * activation, for a rolling 12-month window. Completions live in
 * `customFields.__usage_charge_done` (ISO dates).
 */

import { activationDateOf, addMonthsIso, isIsoDate } from "@/lib/activation-follow-ups";
import type { CalendarEvent } from "@/lib/follow-ups";
import { PURCHASE_TREES } from "@/lib/lead-tree";
import type { Lead } from "@/lib/types";

export type UsageChargeLead = Pick<Lead, "id" | "company" | "customFields" | "leadTree">;

export const USAGE_CHARGE_DONE_FIELD = "__usage_charge_done";

export const PLAN_VAR_IDS: ReadonlySet<string> = new Set(
  PURCHASE_TREES.map((t) => t.planVar.id),
);

export function isVariablePlan(leadTree: readonly string[] | undefined): boolean {
  return (leadTree ?? []).some((id) => PLAN_VAR_IDS.has(id));
}

/** First day-of-month strictly after the software activation date. */
export function firstUsageChargeDate(activation: string): string | null {
  if (!isIsoDate(activation)) return null;
  return addMonthsIso(`${activation.slice(0, 7)}-01`, 1);
}

/**
 * Rolling window of first-of-month charge dates: this month (or the first
 * charge if that's still ahead) plus the next `months - 1` months. Never
 * before the first charge after activation.
 */
export function usageChargeDates(
  activation: string,
  today: string,
  months = 12,
): string[] {
  const first = firstUsageChargeDate(activation);
  if (!first || months < 1) return [];
  const thisMonth = isIsoDate(today) ? `${today.slice(0, 7)}-01` : first;
  let cursor = first > thisMonth ? first : thisMonth;
  const out: string[] = [];
  for (let i = 0; i < months; i++) {
    out.push(cursor);
    cursor = addMonthsIso(cursor, 1);
  }
  return out;
}

export function usageChargeTitle(company: string): string {
  return `Cobrar uso: ${company} (plan variable)`;
}

export function usageChargeEventId(leadId: string, date: string): string {
  return `task_usage_${leadId}_${date}`;
}

export function isUsageChargeEventId(id: string): boolean {
  return /^task_usage_.+_\d{4}-\d{2}-\d{2}$/.test(id);
}

export function usageChargeDoneSet(
  customFields: Record<string, string> | undefined,
): Set<string> {
  const raw = customFields?.[USAGE_CHARGE_DONE_FIELD];
  if (!raw) return new Set();
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((d): d is string => isIsoDate(d)));
  } catch {
    return new Set();
  }
}

export function toggleUsageChargeDone(
  customFields: Record<string, string> | undefined,
  date: string,
  done: boolean,
): Record<string, string> {
  const next = new Set(usageChargeDoneSet(customFields));
  if (done) next.add(date);
  else next.delete(date);
  const out = { ...(customFields ?? {}) };
  if (next.size === 0) delete out[USAGE_CHARGE_DONE_FIELD];
  else out[USAGE_CHARGE_DONE_FIELD] = JSON.stringify([...next].sort());
  return out;
}

export function calendarEventsFromUsageCharges(
  leads: UsageChargeLead[],
  today: string,
): CalendarEvent[] {
  const out: CalendarEvent[] = [];
  for (const lead of leads) {
    if (!isVariablePlan(lead.leadTree)) continue;
    const activation = activationDateOf(lead.customFields);
    if (!activation) continue;
    const done = usageChargeDoneSet(lead.customFields);
    const title = usageChargeTitle(lead.company);
    for (const date of usageChargeDates(activation, today)) {
      const isDone = done.has(date);
      out.push({
        id: usageChargeEventId(lead.id, date),
        source: "lead",
        leadId: lead.id,
        company: lead.company,
        date,
        note: title,
        done: isDone,
        kind: "task",
        taskStatus: isDone ? "completed" : "todo",
        highlight: true,
      });
    }
  }
  return out;
}
