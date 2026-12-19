/**
 * SMTP mailbox pool service: CRUD (passwords encrypted, never returned),
 * rotation + atomic daily-cap reservation, and test sends.
 */
import { z } from "zod";
import type { Ctx } from "@/lib/service";
import { newId, nowIso } from "@/lib/id";
import { NotFoundError } from "@/lib/errors";
import { parseRecipientEmail } from "@/lib/email/address";
import { checkSendRate } from "@/lib/email/rate-limit";
import { decryptSecret, encryptSecret } from "@/lib/email/token-crypto";
import { sendEmail, sendViaMailbox, type MailboxSendInput } from "@/lib/email/sender";
import {
  ALLOWED_SMTP_PORTS,
  DEFAULT_RESEND_CAP,
  DEFAULT_SMTP_HOST,
  DEFAULT_SMTP_PORT,
  MAX_DAILY_CAP,
  effectiveCap,
  isIsoDay,
  mailboxKind,
  madridDay,
  pickMailboxCandidates,
  poolCapacity,
  toPublicMailbox,
  type PublicMailbox,
  type SmtpMailbox,
} from "@/lib/email/mailbox-pool";
import {
  profileIdsFromJson,
  profileSendSettingsToWorkspaceEmail,
  resolveProfileSendSettings,
} from "@/lib/email/profile-send-settings";

const HOST_RE = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i;
const cap = z.number().int().min(0).max(MAX_DAILY_CAP);

export const MailboxInputSchema = z
  .object({
    profileId: z.string().min(1).max(100),
    fromName: z.string().trim().max(120).nullable().optional(),
    fromEmail: z.string().trim().min(3).max(254).optional(),
    host: z
      .string()
      .trim()
      .toLowerCase()
      .refine((h) => HOST_RE.test(h) && h !== "localhost", "Invalid SMTP host")
      .default(DEFAULT_SMTP_HOST),
    port: z
      .number()
      .int()
      .refine((p) => ALLOWED_SMTP_PORTS.includes(p), "Port must be 465 (SSL) or 587 (STARTTLS)")
      .default(DEFAULT_SMTP_PORT),
    username: z.string().trim().max(254).optional(),
    /** Omit/empty on update to keep the stored password. */
    password: z.string().max(500).optional(),
    enabled: z.boolean().default(true),
    dailyCap: cap.optional(),
    rampStart: z.string().refine(isIsoDay, "Use YYYY-MM-DD").nullable().optional(),
    rampSteps: z.array(cap).min(1).max(8).nullable().optional(),
    capOverride: cap.nullable().optional(),
    kind: z.enum(["smtp", "resend"]).default("smtp"),
  })
  .strict();

export type MailboxInput = z.infer<typeof MailboxInputSchema>;

export class MailboxInputError extends Error {}

/** Zoho (and most SMTP hosts) reject a From that does not match the login. */
function smtpUserMatchingFrom(fromEmail: string, username?: string | null): string {
  const user = username?.trim()
    ? (parseRecipientEmail(username) ?? username.trim().toLowerCase())
    : fromEmail;
  if (user !== fromEmail) {
    throw new MailboxInputError(
      "The SMTP username must be the same as the From address. Zoho rejects sends when they differ.",
    );
  }
  return fromEmail;
}

async function assertProfile(ctx: Ctx, profileId: string) {
  const ws = await ctx.db.getWorkspace(ctx.workspaceId);
  if (!ws) throw new NotFoundError("Workspace not found");
  const ids = profileIdsFromJson(ws.outreachProfilesJson);
  if (!ids.includes(profileId)) throw new NotFoundError("Outreach profile not found");
  return ws;
}

export async function listPool(
  ctx: Ctx,
  profileId: string,
): Promise<{ mailboxes: PublicMailbox[]; capacity: ReturnType<typeof poolCapacity> }> {
  const day = madridDay();
  const rows = await ctx.db.listMailboxes(profileId);
  const counts = await ctx.db.mailboxSendCounts(day, rows.map((m) => m.id));
  const mailboxes = rows.map((m) => toPublicMailbox(m, counts[m.id] ?? 0, day));
  return { mailboxes, capacity: poolCapacity(mailboxes) };
}

export async function createMailbox(ctx: Ctx, input: MailboxInput): Promise<PublicMailbox> {
  const ws = await assertProfile(ctx, input.profileId);
  const kind = mailboxKind(input.kind);
  if (kind === "resend") {
    const existing = (await ctx.db.listMailboxes(input.profileId)).some(
      (m) => mailboxKind(m.kind) === "resend",
    );
    if (existing) {
      throw new MailboxInputError(
        "This profile already has a Resend member in the pool. Edit its cap instead of adding another.",
      );
    }
    const settings = resolveProfileSendSettings(ws, input.profileId).settings;
    const email =
      parseRecipientEmail(input.fromEmail) ||
      parseRecipientEmail(settings.fromEmail);
    if (!email) {
      throw new MailboxInputError(
        "Set the profile From email in Sending identity before adding Resend to the pool.",
      );
    }
    const now = nowIso();
    const m: SmtpMailbox = {
      id: newId("mbx"),
      workspaceId: ctx.workspaceId,
      profileId: input.profileId,
      kind: "resend",
      fromName: input.fromName?.trim() || settings.fromName || null,
      fromEmail: email,
      host: "resend",
      port: 0,
      username: email,
      passEnc: "",
      enabled: input.enabled,
      dailyCap: input.dailyCap ?? DEFAULT_RESEND_CAP,
      rampStart: input.rampStart ?? null,
      rampSteps: input.rampSteps ?? null,
      capOverride: input.capOverride ?? null,
      lastSentAt: null,
      createdAt: now,
      updatedAt: now,
      consecutiveErrors: 0,
      pausedUntil: null,
      lastError: null,
    };
    await ctx.db.saveMailbox(m);
    return toPublicMailbox(m, 0, madridDay());
  }
  const email = parseRecipientEmail(input.fromEmail);
  if (!email) throw new MailboxInputError("Enter a valid mailbox email");
  if (!input.password?.trim()) throw new MailboxInputError("Password is required");
  const username = smtpUserMatchingFrom(email, input.username);
  const now = nowIso();
  const m: SmtpMailbox = {
    id: newId("mbx"),
    workspaceId: ctx.workspaceId,
    profileId: input.profileId,
    kind: "smtp",
    fromName: input.fromName?.trim() || null,
    fromEmail: email,
    host: input.host,
    port: input.port,
    username,
    passEnc: encryptSecret(input.password),
    enabled: input.enabled,
    dailyCap: input.dailyCap ?? 30,
    rampStart: input.rampStart ?? null,
    rampSteps: input.rampSteps ?? null,
    capOverride: input.capOverride ?? null,
    lastSentAt: null,
    createdAt: now,
    updatedAt: now,
    consecutiveErrors: 0,
    pausedUntil: null,
    lastError: null,
  };
  await ctx.db.saveMailbox(m);
  return toPublicMailbox(m, 0, madridDay());
}

export async function unpauseMailbox(
  ctx: Ctx,
  id: string,
): Promise<PublicMailbox> {
  const m = await ctx.db.getMailbox(id);
  if (!m) throw new NotFoundError("Mailbox not found");
  await ctx.db.updateMailboxCircuit(id, {
    consecutiveErrors: 0,
    pausedUntil: null,
    lastError: null,
  });
  const fresh = (await ctx.db.getMailbox(id))!;
  const day = madridDay();
  const counts = await ctx.db.mailboxSendCounts(day, [id]);
  return toPublicMailbox(fresh, counts[id] ?? 0, day);
}

export async function recordMailboxSendResult(
  ctx: Ctx,
  mailboxId: string,
  ok: boolean,
  error?: string | null,
): Promise<void> {
  const { nextCircuitState } = await import("@/lib/email/circuit-breaker");
  const m = await ctx.db.getMailbox(mailboxId);
  if (!m) return;
  const next = nextCircuitState({
    consecutiveErrors: m.consecutiveErrors ?? 0,
    ok,
    error,
  });
  await ctx.db.updateMailboxCircuit(mailboxId, next);
}

export async function updateMailbox(
  ctx: Ctx,
  id: string,
  patch: Partial<Omit<MailboxInput, "profileId">>,
): Promise<PublicMailbox> {
  const cur = await ctx.db.getMailbox(id);
  if (!cur) throw new NotFoundError("Mailbox not found");
  let fromEmail = cur.fromEmail;
  if (patch.fromEmail !== undefined) {
    const e = parseRecipientEmail(patch.fromEmail);
    if (!e) throw new MailboxInputError("Enter a valid mailbox email");
    fromEmail = e;
  }
  const username = smtpUserMatchingFrom(
    fromEmail,
    patch.username !== undefined ? patch.username : (fromEmail !== cur.fromEmail ? fromEmail : cur.username),
  );
  if (mailboxKind(cur.kind) === "resend") {
    const next: SmtpMailbox = {
      ...cur,
      kind: "resend",
      fromName: patch.fromName !== undefined ? patch.fromName?.trim() || null : cur.fromName,
      fromEmail,
      username: fromEmail,
      enabled: patch.enabled ?? cur.enabled,
      dailyCap: patch.dailyCap ?? cur.dailyCap,
      rampStart: patch.rampStart !== undefined ? patch.rampStart : cur.rampStart,
      rampSteps: patch.rampSteps !== undefined ? patch.rampSteps : cur.rampSteps,
      capOverride: patch.capOverride !== undefined ? patch.capOverride : cur.capOverride,
      updatedAt: nowIso(),
    };
    await ctx.db.saveMailbox(next);
    const day = madridDay();
    const counts = await ctx.db.mailboxSendCounts(day, [id]);
    return toPublicMailbox(next, counts[id] ?? 0, day);
  }
  const next: SmtpMailbox = {
    ...cur,
    kind: "smtp",
    fromName: patch.fromName !== undefined ? patch.fromName?.trim() || null : cur.fromName,
    fromEmail,
    host: patch.host ?? cur.host,
    port: patch.port ?? cur.port,
    username,
    passEnc: patch.password?.trim() ? encryptSecret(patch.password) : cur.passEnc,
    enabled: patch.enabled ?? cur.enabled,
    dailyCap: patch.dailyCap ?? cur.dailyCap,
    rampStart: patch.rampStart !== undefined ? patch.rampStart : cur.rampStart,
    rampSteps: patch.rampSteps !== undefined ? patch.rampSteps : cur.rampSteps,
    capOverride: patch.capOverride !== undefined ? patch.capOverride : cur.capOverride,
    updatedAt: nowIso(),
  };
  await ctx.db.saveMailbox(next);
  const day = madridDay();
  const counts = await ctx.db.mailboxSendCounts(day, [id]);
  return toPublicMailbox(next, counts[id] ?? 0, day);
}

export async function removeMailbox(ctx: Ctx, id: string): Promise<void> {
  if (!(await ctx.db.deleteMailbox(id))) throw new NotFoundError("Mailbox not found");
}

function credsOf(m: SmtpMailbox): MailboxSendInput {
  return {
    fromName: m.fromName,
    fromEmail: m.fromEmail,
    host: m.host,
    port: m.port,
    user: m.username,
    pass: decryptSecret(m.passEnc),
  };
}

/** Profile that sends this lead (board profile, else the workspace's active one). */
export async function sendProfileFor(
  ctx: Ctx,
  boardProfileId: string | null,
): Promise<{ profileId: string | null; replyTo: string | null }> {
  const ws = await ctx.db.getWorkspace(ctx.workspaceId);
  if (!ws) return { profileId: null, replyTo: null };
  const { profileId, settings } = resolveProfileSendSettings(ws, boardProfileId);
  return { profileId, replyTo: settings.replyTo?.trim() || null };
}

export type PoolReservation =
  | { pool: false }
  | { pool: true; ok: false; error: string }
  | {
      pool: true;
      ok: true;
      mailbox: SmtpMailbox;
      creds: MailboxSendInput | null;
      day: string;
    };

/**
 * If the profile has a mailbox pool, pick + reserve one mailbox (atomic, capped).
 * `pool:false` means no pool — caller uses the normal transport.
 * With a pool there is no Resend fallback: failure to reserve is an error.
 */
export async function reserveMailboxForSend(
  ctx: Ctx,
  profileId: string | null,
  leadId: string,
): Promise<PoolReservation> {
  if (!profileId) return { pool: false };
  const mailboxes = await ctx.db.listMailboxes(profileId);
  if (mailboxes.length === 0) return { pool: false };

  const day = madridDay();
  const sticky = await ctx.db.lastMailboxForLead(leadId);
  const counts = await ctx.db.mailboxSendCounts(day, mailboxes.map((m) => m.id));
  const pick = pickMailboxCandidates({
    mailboxes,
    usedToday: counts,
    today: day,
    stickyId: sticky,
  });
  if (!pick.ok) return { pool: true, ok: false, error: pick.error };

  for (const m of pick.candidates) {
    const limit = effectiveCap(m, day).cap;
    if (await ctx.db.reserveMailboxSend(m.id, day, limit)) {
      if (mailboxKind(m.kind) === "resend") {
        return { pool: true, ok: true, mailbox: m, creds: null, day };
      }
      try {
        const creds = credsOf(m);
        return { pool: true, ok: true, mailbox: m, creds, day };
      } catch {
        await ctx.db.releaseMailboxSend(m.id, day);
        return {
          pool: true,
          ok: false,
          error: `Could not decrypt the password for ${m.fromEmail}. Re-enter it in Settings → Sending → Mailbox pool.`,
        };
      }
    }
  }
  // Lost every race to concurrent sends → effectively at cap.
  return {
    pool: true,
    ok: false,
    error: "All mailboxes have reached today's sending cap. Try again shortly or raise a cap.",
  };
}

export async function testMailbox(
  ctx: Ctx,
  id: string,
  toRaw: string,
): Promise<{ ok: boolean; error?: string; from?: string }> {
  const to = parseRecipientEmail(toRaw);
  if (!to) return { ok: false, error: "Enter a valid email address" };
  const m = await ctx.db.getMailbox(id);
  if (!m) throw new NotFoundError("Mailbox not found");
  const rate = await checkSendRate(ctx.db);
  if (!rate.allowed) {
    return { ok: false, error: `Rate limit reached (${rate.limit}/min). Try again shortly.` };
  }
  const { replyTo } = await sendProfileFor(ctx, m.profileId);
  if (mailboxKind(m.kind) === "resend") {
    const ws = await ctx.db.getWorkspace(ctx.workspaceId);
    const sendIdentity = ws
      ? profileSendSettingsToWorkspaceEmail(
          resolveProfileSendSettings(ws, m.profileId).settings,
        )
      : undefined;
    const res = await sendEmail(
      {
        to,
        subject: `HERMES mail — mailbox test (${m.fromEmail})`,
        body: [
          `This is a test from the HERMES mail mailbox pool, sent via Resend as ${m.fromEmail}.`,
          "",
          "If you received it, this Resend member works. Test sends don't count toward the daily cap.",
          "",
          "— HERMES mail",
        ].join("\n"),
        tags: [
          { name: "hermes_ws", value: ctx.workspaceId.slice(0, 256) },
          { name: "hermes_test", value: "1" },
        ],
      },
      sendIdentity,
    );
    return res.ok ? { ok: true, from: m.fromEmail } : { ok: false, error: res.error };
  }
  let creds: MailboxSendInput;
  try {
    creds = credsOf(m);
  } catch {
    return { ok: false, error: "Could not decrypt the stored password. Re-enter it." };
  }
  const res = await sendViaMailbox(
    {
      to,
      subject: `HERMES mail — mailbox test (${m.fromEmail})`,
      body: [
        `This is a test from the HERMES mail mailbox pool, sent via ${m.host}:${m.port} as ${m.fromEmail}.`,
        "",
        "If you received it, this mailbox works. Test sends don't count toward the daily cap.",
        "",
        "— HERMES mail",
      ].join("\n"),
    },
    creds,
    replyTo,
  );
  return res.ok ? { ok: true, from: m.fromEmail } : { ok: false, error: res.error };
}
