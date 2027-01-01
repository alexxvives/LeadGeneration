/**
 * Contacted substages for boards that record Maileroo opens and clicks.
 * sent → opened on the first real open, then clicked on the first click.
 * Automatic opens (Apple / proxy / prefetch) do not advance the card.
 * A stored step never moves backwards. Backfill only fills an empty step,
 * so a manual drag stays until a later tracking event moves it forward.
 */

import type { ContactedStep, CrmStage, Lead, Outreach } from "@/lib/types";

export const CONTACTED_STEPS: readonly {
  id: ContactedStep;
  label: string;
  hint: string;
  dotClass: string;
}[] = [
  {
    id: "sent",
    label: "Sent",
    hint: "The email went out. No real open yet.",
    dotClass: "bg-mist-400",
  },
  {
    id: "opened",
    label: "Opened",
    hint: "A real open, not an Apple or proxy prefetch.",
    dotClass: "bg-amber-400",
  },
  {
    id: "clicked",
    label: "Clicked",
    hint: "They clicked a tracked link.",
    dotClass: "bg-aurora-400",
  },
];

const STEP_RANK: Record<ContactedStep, number> = {
  sent: 0,
  opened: 1,
  clicked: 2,
};

export function isContactedStep(raw: unknown): raw is ContactedStep {
  return raw === "sent" || raw === "opened" || raw === "clicked";
}

export function normalizeContactedStep(raw: unknown): ContactedStep | null {
  return isContactedStep(raw) ? raw : null;
}

/** Maileroo board with tracking left on. Other boards keep one Contacted column. */
export function boardUsesContactedSubstages(board: {
  openTrackingAvailable?: boolean;
  openTrackingEnabled?: boolean;
}): boolean {
  return board.openTrackingAvailable === true && board.openTrackingEnabled !== false;
}

export function contactedBucket(
  lead: Pick<Lead, "contactedStep">,
): ContactedStep {
  return lead.contactedStep ?? "sent";
}

export function contactedStepFromOutreach(
  rows: Array<
    Pick<Outreach, "realOpenCount" | "clickCount" | "firstClickedAt" | "sentAt" | "status">
  >,
): ContactedStep {
  let step: ContactedStep = "sent";
  for (const row of rows) {
    if ((row.clickCount ?? 0) > 0 || row.firstClickedAt) return "clicked";
    if ((row.realOpenCount ?? 0) > 0) step = "opened";
  }
  return step;
}

/** Forward-only. Returns null when the stored step should stay put. */
export function advanceContactedStep(
  current: ContactedStep | null | undefined,
  next: ContactedStep,
): ContactedStep | null {
  const from = current ?? "sent";
  if (STEP_RANK[next] <= STEP_RANK[from] && current) return null;
  if (STEP_RANK[next] < STEP_RANK[from]) return null;
  if (current === next) return null;
  return next;
}

export function contactedStepForStage(
  stage: CrmStage,
  step: ContactedStep | null | undefined,
): ContactedStep | null {
  if (stage !== "contacted") return null;
  return step ?? "sent";
}
