/**
 * Per-board deliverability counts from stored outreach rows.
 * Delivery rate = delivered ÷ sent. Complaints are counted separately
 * from bounces. Deferred is the current status, not a historical flag.
 */

import type { Outreach } from "@/lib/types";

export interface DeliverabilityStats {
  sent: number;
  delivered: number;
  bounced: number;
  deferred: number;
  complained: number;
  deliveryRate: number | null;
}

function isSent(o: Outreach): boolean {
  return o.status === "sent";
}

export function computeDeliverabilityStats(
  rows: Outreach[],
): DeliverabilityStats {
  const sentRows = rows.filter(isSent);
  const sent = sentRows.length;
  let delivered = 0;
  let bounced = 0;
  let deferred = 0;
  let complained = 0;
  for (const o of sentRows) {
    if (o.deliveryStatus === "delivered" || o.deliveryStatus === "replied") {
      delivered++;
    }
    if (o.deliveryStatus === "bounced") bounced++;
    if (o.deliveryStatus === "deferred") deferred++;
    if (o.complainedAt) complained++;
  }
  return {
    sent,
    delivered,
    bounced,
    deferred,
    complained,
    deliveryRate: sent > 0 ? delivered / sent : null,
  };
}
