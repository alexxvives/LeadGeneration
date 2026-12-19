import type { LeadRepository } from "@/lib/db";
import type { Workspace } from "@/lib/types";
import { newId, nowIso } from "@/lib/id";
import { madridDay } from "@/lib/email/mailbox-pool";

/**
 * Workspace provisioning + usage-window helpers. Kept separate from service.ts
 * because the Auth.js sign-in callback also needs to provision a workspace, and
 * both paths should share one implementation.
 */

/** ISO timestamp for 00:00 UTC on the first of next month (usage reset point). */
export function firstOfNextMonthIso(from: Date = new Date()): string {
  return new Date(
    Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1),
  ).toISOString();
}

/** ISO timestamp for next 00:00 UTC (legacy alias — prefer Madrid). */
export function nextUtcMidnightIso(from: Date = new Date()): string {
  return nextMadridMidnightIso(from);
}

/**
 * ISO timestamp of the next Europe/Madrid midnight after `from`.
 * Daily caps (mailbox pool, verify window) share this boundary.
 */
export function nextMadridMidnightIso(from: Date = new Date()): string {
  const today = madridDay(from);
  // Walk forward hour-by-hour until the Madrid calendar day changes, then
  // snap to that instant. DST-safe because we key off madridDay(), not UTC.
  let t = from.getTime() + 60 * 60 * 1000;
  for (let i = 0; i < 48; i++) {
    if (madridDay(new Date(t)) !== today) {
      // Binary-search the exact midnight instant within this hour.
      let lo = t - 60 * 60 * 1000;
      let hi = t;
      while (hi - lo > 1000) {
        const mid = Math.floor((lo + hi) / 2);
        if (madridDay(new Date(mid)) === today) lo = mid;
        else hi = mid;
      }
      return new Date(hi).toISOString();
    }
    t += 60 * 60 * 1000;
  }
  return new Date(from.getTime() + 24 * 60 * 60 * 1000).toISOString();
}

export function newWorkspace(args: {
  name: string;
  ownerUserId: string | null;
  id?: string;
}): Workspace {
  const now = nowIso();
  return {
    id: args.id ?? newId("ws"),
    name: args.name,
    ownerUserId: args.ownerUserId,
    planId: "free",
    stripeCustomerId: null,
    stripeSubscriptionId: null,
    stripePriceId: null,
    leadsUsedThisMonth: 0,
    sendsUsedThisMonth: 0,
    resetsAt: firstOfNextMonthIso(),
    verifiesUsedToday: 0,
    verifiesResetsAt: nextMadridMidnightIso(),
    createdAt: now,
    updatedAt: now,
    fromName: null,
    fromEmail: null,
    replyTo: null,
    physicalAddress: null,
    resendApiKey: null,
    resendWebhookId: null,
    resendWebhookSecret: null,
    mailerooApiKey: null,
    smtpHost: null,
    smtpPort: null,
    smtpUser: null,
    smtpPass: null,
    easyEmailProvider: "resend",
    preferredSendPath: null,
    emailVerifyEnabled: true,
    findLeadsEnabled: true,
    connectedMailbox: null,
    outreachProfilesJson: null,
    profileSendSettingsJson: null,
  };
}

/**
 * Find (or create on first login) the default workspace for an Auth.js user.
 * Called from the sign-in callback so a workspace always exists before the
 * studio loads.
 */
export async function getOrCreateWorkspaceForUser(
  db: LeadRepository,
  userId: string,
  email: string | null | undefined,
): Promise<Workspace> {
  const existing = await db.getWorkspaceByOwner(userId);
  if (existing) return existing;
  const name = email ? `${email.split("@")[0]}'s workspace` : "My workspace";
  try {
    return await db.createWorkspace(newWorkspace({ name, ownerUserId: userId }));
  } catch {
    // Unique owner index / concurrent create — re-read the winner.
    const again = await db.getWorkspaceByOwner(userId);
    if (again) return again;
    throw new Error("Could not create workspace for user");
  }
}

/**
 * Ensure the local JSON workspace row exists so Settings can save sending
 * identity during `npm run dev` (no D1 / not metered).
 */
export async function ensureLocalWorkspace(db: LeadRepository): Promise<Workspace> {
  const { LOCAL_WORKSPACE_ID } = await import("@/lib/db");
  const existing = await db.getWorkspace(LOCAL_WORKSPACE_ID);
  if (existing) return existing;
  return db.createWorkspace(
    newWorkspace({
      id: LOCAL_WORKSPACE_ID,
      name: "Local workspace",
      ownerUserId: "local",
    }),
  );
}

/**
 * Lazily reset the monthly usage window: if we've passed `resetsAt`, zero the
 * counters and roll `resetsAt` forward. Returns the (possibly updated) row.
 */
export async function ensureUsageWindow(
  db: LeadRepository,
  ws: Workspace,
): Promise<Workspace> {
  if (!ws.resetsAt) {
    const updated = await db.updateWorkspace(ws.id, {
      resetsAt: firstOfNextMonthIso(),
      updatedAt: nowIso(),
    });
    return updated ?? ws;
  }
  if (Date.now() >= Date.parse(ws.resetsAt)) {
    const updated = await db.updateWorkspace(ws.id, {
      leadsUsedThisMonth: 0,
      sendsUsedThisMonth: 0,
      resetsAt: firstOfNextMonthIso(),
      updatedAt: nowIso(),
    });
    return updated ?? ws;
  }
  return ws;
}

/**
 * Lazily reset the daily verify window at Europe/Madrid midnight.
 */
export async function ensureVerifyWindow(
  db: LeadRepository,
  ws: Workspace,
): Promise<Workspace> {
  if (!ws.verifiesResetsAt) {
    const updated = await db.updateWorkspace(ws.id, {
      verifiesUsedToday: ws.verifiesUsedToday ?? 0,
      verifiesResetsAt: nextMadridMidnightIso(),
      updatedAt: nowIso(),
    });
    return updated ?? ws;
  }
  if (Date.now() >= Date.parse(ws.verifiesResetsAt)) {
    const updated = await db.updateWorkspace(ws.id, {
      verifiesUsedToday: 0,
      verifiesResetsAt: nextMadridMidnightIso(),
      updatedAt: nowIso(),
    });
    return updated ?? ws;
  }
  return ws;
}
