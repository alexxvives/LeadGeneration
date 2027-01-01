/**
 * Board open/click metrics.
 *
 * Open rate = unique opens ÷ delivered when any delivery webhook has landed;
 * otherwise unique opens ÷ sent (non-bounced). Click rate uses the same
 * denominator. Resend / SMTP boards cannot report opens — callers should
 * show "not tracked" instead of 0%.
 */

import type { Outreach } from "@/lib/types";

export type OpenRateBasis = "delivered" | "sent";

export interface EngagementStats {
  trackingAvailable: boolean;
  opened: number | null;
  openRate: number | null;
  clicked: number | null;
  clickRate: number | null;
  delivered: number | null;
  openRateBasis: OpenRateBasis | null;
}

function isSentRow(o: Outreach): boolean {
  return o.status === "sent";
}

function isBounced(o: Outreach): boolean {
  return o.deliveryStatus === "bounced";
}

function isDelivered(o: Outreach): boolean {
  return (
    o.deliveryStatus === "delivered" ||
    o.deliveryStatus === "replied" ||
    Boolean(o.deliveredAt)
  );
}

function uniqueOpened(o: Outreach): boolean {
  return (o.openCount ?? 0) > 0 || Boolean(o.firstOpenedAt);
}

function uniqueClicked(o: Outreach): boolean {
  return (o.clickCount ?? 0) > 0 || Boolean(o.firstClickedAt);
}

export function outreachTracksOpens(
  provider: string | null | undefined,
): boolean {
  return provider === "maileroo";
}

export function computeEngagementStats(
  rows: Outreach[],
  trackingAvailable: boolean,
): EngagementStats {
  if (!trackingAvailable) {
    return {
      trackingAvailable: false,
      opened: null,
      openRate: null,
      clicked: null,
      clickRate: null,
      delivered: null,
      openRateBasis: null,
    };
  }

  const sent = rows.filter((o) => isSentRow(o) && !isBounced(o));
  const deliveredRows = sent.filter(isDelivered);
  const opened = sent.filter(uniqueOpened).length;
  const clicked = sent.filter(uniqueClicked).length;
  const basis: OpenRateBasis = deliveredRows.length > 0 ? "delivered" : "sent";
  const denom = basis === "delivered" ? deliveredRows.length : sent.length;
  const rate = (n: number) => (denom > 0 ? n / denom : 0);

  return {
    trackingAvailable: true,
    opened,
    openRate: rate(opened),
    clicked,
    clickRate: rate(clicked),
    delivered: deliveredRows.length,
    openRateBasis: basis,
  };
}

export function formatRate(rate: number | null): string {
  if (rate == null) return "—";
  return `${Math.round(rate * 100)}%`;
}

export function openRateHint(basis: OpenRateBasis | null): string {
  if (basis === "delivered") return "Opens ÷ delivered";
  if (basis === "sent") return "Opens ÷ sent (no delivery data yet)";
  return "Not tracked";
}

export function clickRateHint(basis: OpenRateBasis | null): string {
  if (basis === "delivered") return "Clicks ÷ delivered";
  if (basis === "sent") return "Clicks ÷ sent (no delivery data yet)";
  return "Not tracked";
}
