/**
 * Automatic lead email-thread fields.
 *
 * Hermes writes lastEmailAt / lastEmailSummary / emailThreadUrl from sends and
 * provider events. A manual drawer or MCP value stays until the next real
 * event. Backfill only fills empty fields or summaries Hermes wrote earlier.
 */
import type { LeadRepository } from "@/lib/db";
import type { Lead, Outreach } from "@/lib/types";

export const AUTO_EMAIL_SUMMARY_PREFIXES = [
  "Sent:",
  "Replied:",
  "Delivered:",
  "Opened:",
  "Clicked:",
  "Deferred:",
  "Bounced:",
  "Complained:",
] as const;

export type EmailThreadEventKind =
  | "sent"
  | "replied"
  | "delivered"
  | "opened"
  | "clicked"
  | "deferred"
  | "bounced"
  | "complained";

const EVENT_RANK: Record<EmailThreadEventKind, number> = {
  sent: 1,
  delivered: 2,
  deferred: 3,
  opened: 4,
  clicked: 5,
  bounced: 6,
  complained: 7,
  replied: 8,
};

export function isAutomaticEmailSummary(
  summary: string | null | undefined,
): boolean {
  const text = summary?.trim() ?? "";
  if (!text) return false;
  return AUTO_EMAIL_SUMMARY_PREFIXES.some((prefix) => text.startsWith(prefix));
}

export function emailThreadEventRank(
  summary: string | null | undefined,
): number {
  const text = summary?.trim() ?? "";
  if (text.startsWith("Replied:")) return EVENT_RANK.replied;
  if (text.startsWith("Complained:")) return EVENT_RANK.complained;
  if (text.startsWith("Bounced:")) return EVENT_RANK.bounced;
  if (text.startsWith("Clicked:")) return EVENT_RANK.clicked;
  if (text.startsWith("Opened:")) return EVENT_RANK.opened;
  if (text.startsWith("Deferred:")) return EVENT_RANK.deferred;
  if (text.startsWith("Delivered:")) return EVENT_RANK.delivered;
  if (text.startsWith("Sent:")) return EVENT_RANK.sent;
  return 0;
}

function clipSummary(text: string): string {
  const trimmed = text.replace(/\s+/g, " ").trim();
  if (trimmed.length <= 280) return trimmed;
  return `${trimmed.slice(0, 277).trimEnd()}…`;
}

function firstWords(text: string, max = 80): string {
  const trimmed = text.replace(/\s+/g, " ").trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, max).trimEnd()}…`;
}

export function emailThreadSummary(
  kind: EmailThreadEventKind,
  detail?: string | null,
): string {
  const extra = detail?.trim() ? firstWords(detail) : "";
  switch (kind) {
    case "sent":
      return clipSummary(extra ? `Sent: ${extra}` : "Sent");
    case "replied":
      return clipSummary(extra ? `Replied: ${extra}` : "Replied");
    case "delivered":
      return "Delivered";
    case "opened":
      return "Opened";
    case "clicked":
      return "Clicked";
    case "deferred":
      return clipSummary(extra ? `Deferred: ${extra}` : "Deferred");
    case "bounced":
      return clipSummary(extra ? `Bounced: ${extra}` : "Bounced");
    case "complained":
      return clipSummary(extra ? `Complained: ${extra}` : "Complained");
  }
}

/** Hermes conversation deep link. Maileroo has no webmail URL to store. */
export function leadConversationUrl(
  appUrl: string,
  leadId: string,
  boardId?: string | null,
): string {
  const base = appUrl.replace(/\/$/, "") || "http://localhost:3000";
  const url = new URL("/app", `${base}/`);
  url.searchParams.set("view", "conversations");
  if (boardId) url.searchParams.set("board", boardId);
  url.searchParams.set("lead", leadId);
  return url.toString();
}

export function isHermesConversationUrl(
  url: string | null | undefined,
): boolean {
  const raw = url?.trim() ?? "";
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return (
      parsed.pathname.replace(/\/$/, "") === "/app" &&
      parsed.searchParams.has("lead")
    );
  } catch {
    return false;
  }
}

export function shouldReplaceEmailSummary(
  current: string | null | undefined,
  nextKind: EmailThreadEventKind,
  opts?: { backfill?: boolean },
): boolean {
  const text = current?.trim() ?? "";
  if (!text) return true;
  if (opts?.backfill) {
    if (!isAutomaticEmailSummary(text)) return false;
  }
  // A reply stays until a later reply. Opens and clicks never replace it.
  if (text.startsWith("Replied:") && nextKind !== "replied") return false;
  return EVENT_RANK[nextKind] >= emailThreadEventRank(text);
}

export function emailThreadPatchForEvent(
  lead: Pick<
    Lead,
    "id" | "boardId" | "emailThreadUrl" | "lastEmailAt" | "lastEmailSummary"
  >,
  event: {
    kind: EmailThreadEventKind;
    at: string;
    detail?: string | null;
    appUrl: string;
  },
  opts?: { backfill?: boolean },
): Partial<Lead> | null {
  const patch: Partial<Lead> = {};
  const day = event.at.slice(0, 10);
  const nextSummary = emailThreadSummary(event.kind, event.detail);
  const replaceSummary = shouldReplaceEmailSummary(
    lead.lastEmailSummary,
    event.kind,
    opts,
  );

  if (opts?.backfill) {
    if (!lead.lastEmailAt && day) patch.lastEmailAt = day;
    if (replaceSummary && lead.lastEmailSummary !== nextSummary) {
      patch.lastEmailSummary = nextSummary;
    }
    if (
      (!lead.emailThreadUrl || isHermesConversationUrl(lead.emailThreadUrl)) &&
      lead.emailThreadUrl !==
        leadConversationUrl(event.appUrl, lead.id, lead.boardId)
    ) {
      if (!lead.emailThreadUrl) {
        patch.emailThreadUrl = leadConversationUrl(
          event.appUrl,
          lead.id,
          lead.boardId,
        );
      }
    }
  } else {
    if (event.kind === "sent" || event.kind === "replied") {
      if (day) patch.lastEmailAt = day;
    } else if (!lead.lastEmailAt && day) {
      patch.lastEmailAt = day;
    }
    if (replaceSummary) patch.lastEmailSummary = nextSummary;
    if (!lead.emailThreadUrl || isHermesConversationUrl(lead.emailThreadUrl)) {
      patch.emailThreadUrl = leadConversationUrl(
        event.appUrl,
        lead.id,
        lead.boardId,
      );
    }
  }

  return Object.keys(patch).length > 0 ? patch : null;
}

function latestSentOutreach(rows: Outreach[]): Outreach | null {
  const sent = rows.filter((row) => row.sentAt || row.status === "sent");
  if (sent.length === 0) return null;
  return [...sent].sort((a, b) =>
    (b.sentAt ?? b.updatedAt).localeCompare(a.sentAt ?? a.updatedAt),
  )[0]!;
}

export function emailThreadEventFromOutreach(
  outreach: Outreach,
): { kind: EmailThreadEventKind; at: string; detail: string | null } | null {
  const at = outreach.sentAt ?? outreach.updatedAt;
  if (!at) return null;
  if (outreach.deliveryStatus === "replied") {
    return {
      kind: "replied",
      at: outreach.updatedAt || at,
      detail: outreach.subject,
    };
  }
  if (outreach.complainedAt) {
    return { kind: "complained", at: outreach.complainedAt, detail: null };
  }
  if (outreach.deliveryStatus === "bounced") {
    return {
      kind: "bounced",
      at: outreach.updatedAt || at,
      detail: outreach.bounceReason ?? null,
    };
  }
  if ((outreach.clickCount ?? 0) > 0) {
    return {
      kind: "clicked",
      at: outreach.firstClickedAt ?? outreach.updatedAt ?? at,
      detail: null,
    };
  }
  if ((outreach.openCount ?? 0) > 0 || (outreach.realOpenCount ?? 0) > 0) {
    return {
      kind: "opened",
      at: outreach.lastOpenedAt ?? outreach.firstOpenedAt ?? at,
      detail: null,
    };
  }
  if (outreach.deliveryStatus === "deferred") {
    return {
      kind: "deferred",
      at: outreach.deferredAt ?? outreach.updatedAt ?? at,
      detail: outreach.deferredReason ?? null,
    };
  }
  if (outreach.deliveryStatus === "delivered") {
    return {
      kind: "delivered",
      at: outreach.deliveredAt ?? at,
      detail: null,
    };
  }
  if (outreach.status === "sent" || outreach.sentAt) {
    return { kind: "sent", at, detail: outreach.subject };
  }
  return null;
}

export function backfillEmailThreadPatch(
  lead: Pick<
    Lead,
    "id" | "boardId" | "emailThreadUrl" | "lastEmailAt" | "lastEmailSummary"
  >,
  outreachRows: Outreach[],
  appUrl: string,
): Partial<Lead> | null {
  const latest = latestSentOutreach(outreachRows);
  if (!latest) return null;
  const event = emailThreadEventFromOutreach(latest);
  if (!event) return null;
  return emailThreadPatchForEvent(
    lead,
    { ...event, appUrl },
    { backfill: true },
  );
}

const backfilledWorkspaces = new Set<string>();

/**
 * Idempotent: fills empty thread fields, or refreshes summaries Hermes wrote.
 * Manual summaries and custom thread URLs stay until the next real event.
 */
export async function backfillLeadEmailThreads(
  db: LeadRepository,
  workspaceId: string,
  appUrl: string,
): Promise<number> {
  const key = `${workspaceId}:${appUrl}`;
  if (backfilledWorkspaces.has(key)) return 0;
  backfilledWorkspaces.add(key);
  const leads = await db.listLeads();
  if (leads.length === 0) return 0;
  const rows = await db.listOutreachByLeadIds(leads.map((lead) => lead.id));
  const byLead = new Map<string, Outreach[]>();
  for (const row of rows) {
    const list = byLead.get(row.leadId) ?? [];
    list.push(row);
    byLead.set(row.leadId, list);
  }
  let updated = 0;
  for (const lead of leads) {
    const patch = backfillEmailThreadPatch(
      lead,
      byLead.get(lead.id) ?? [],
      appUrl,
    );
    if (!patch) continue;
    await db.updateLead(lead.id, patch);
    updated += 1;
  }
  return updated;
}
