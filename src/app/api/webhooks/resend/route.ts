import { NextResponse } from "next/server";
import { getDb, LOCAL_WORKSPACE_ID } from "@/lib/db";
import { getD1Binding } from "@/lib/cf";
import {
  applyMailerooOutreachEvent,
  markOutreachComplaint,
  setOutreachDeliveryStatus,
  type Ctx,
} from "@/lib/service";
import { collectResendWebhookSecrets } from "@/lib/email/profile-send-settings";
import { verifySvixSignature } from "@/lib/email/svix";
import { normalizeLookupEmail } from "@/lib/email/address";
import type { DeliveryStatus } from "@/lib/types";
import { authRequired, env } from "@/lib/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Resend → Hermes delivery webhooks.
 *
 * Signing secrets:
 *  - Per-workspace (auto-registered when the user saves a BYO Resend key)
 *  - Platform `RESEND_WEBHOOK_SECRET` (optional fallback for platform sends)
 *
 * Matching: tags `hermes_ws` / `leadify_ws` + outreach id. Email fallback for
 * replies + bounces after a signature verifies.
 *
 * Never return 503 for missing secrets — Resend auto-disables endpoints that
 * keep failing. Drop unverifiable events with 200 instead.
 *
 * Note: send API accepts tags as `{name,value}[]`, but webhook payloads expose
 * them as a flat object `{ [name]: value }` (see Resend bounce docs).
 */
export async function POST(req: Request) {
  const raw = await req.text();

  let body: {
    type?: string;
    data?: {
      to?: string[] | string;
      email_id?: string;
      from?: string;
      tags?: unknown;
    };
  };
  try {
    body = JSON.parse(raw) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  try {
    return await handleResendEvent(raw, req.headers, body);
  } catch (err) {
    // Never 5xx — Resend auto-disables endpoints that keep failing.
    console.error("[webhooks/resend] handler error", err);
    return NextResponse.json({ ok: true, ignored: "handler_error" });
  }
}

async function handleResendEvent(
  raw: string,
  headers: Headers,
  body: {
    type?: string;
    data?: {
      to?: string[] | string;
      email_id?: string;
      from?: string;
      tags?: unknown;
    };
  },
): Promise<NextResponse> {
  const type = body.type ?? "";
  const engagement =
    type === "email.opened" ? "open" : type === "email.clicked" ? "click" : null;
  const delivery = engagement ? null : mapEvent(type);
  if (!delivery && !engagement) {
    return NextResponse.json({ ok: true, ignored: type });
  }

  const tags = normalizeResendTags(body.data?.tags);
  const tagWs =
    tags.hermes_ws || tags.leadify_ws || tags.lodestar_ws || null;
  const tagOutreach =
    tags.hermes_outreach ||
    tags.leadify_outreach ||
    tags.lodestar_outreach ||
    null;

  const binding = await getD1Binding();
  const probe = getDb(binding, LOCAL_WORKSPACE_ID);

  // Candidate Svix secrets: tagged workspace first, then every BYO workspace
  // (untagged inbound replies), then the platform secret.
  const platformSecret = env.resendWebhookSecret();
  const candidates: { secret: string; workspaceId: string | null }[] = [];
  const seen = new Set<string>();
  const pushSecret = (secret: string, workspaceId: string | null) => {
    if (!secret || seen.has(secret)) return;
    seen.add(secret);
    candidates.push({ secret, workspaceId });
  };

  if (tagWs) {
    const ws = await probe.getWorkspace(tagWs);
    if (ws) {
      for (const s of collectResendWebhookSecrets(ws)) pushSecret(s, tagWs);
    }
  } else {
    const all = await probe.listWorkspaces();
    for (const ws of all) {
      for (const s of collectResendWebhookSecrets(ws)) pushSecret(s, ws.id);
    }
  }
  if (platformSecret) pushSecret(platformSecret, null);

  let verified = !authRequired() && candidates.length === 0;
  let secretWorkspaceId: string | null = tagWs;
  if (candidates.length === 0) {
    if (authRequired()) {
      console.error("[webhooks/resend] no signing secret for event", {
        type,
        tagWs: tagWs ? "set" : null,
      });
      return NextResponse.json({ ok: true, ignored: "no_signing_secret" });
    }
  } else {
    for (const candidate of candidates) {
      if (await verifySvixSignature(raw, headers, candidate.secret)) {
        verified = true;
        if (candidate.workspaceId) secretWorkspaceId = candidate.workspaceId;
        break;
      }
    }
    if (!verified) {
      return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
    }
  }

  if (tagWs && tagOutreach) {
    const ctx: Ctx = {
      db: getDb(binding, tagWs),
      workspaceId: tagWs,
      metered: !!binding,
      userId: null,
      userEmail: null,
      userName: null,
      scopeToWorkspace: (wsId) => getDb(binding, wsId),
    };
    const existing = await ctx.db.getOutreach(tagOutreach);
    if (existing) {
      if (engagement) {
        const eventId =
          headers.get("svix-id")?.trim() ||
          `${tagOutreach}:${type}:${existing.updatedAt}`;
        await applyMailerooOutreachEvent(
          ctx,
          tagOutreach,
          { kind: engagement },
          {
            eventId,
            eventType: type,
            at: new Date().toISOString(),
          },
        );
      } else if (delivery === "complained") {
        await markOutreachComplaint(ctx, tagOutreach);
      } else if (delivery) {
        await setOutreachDeliveryStatus(ctx, tagOutreach, delivery);
      }
      return NextResponse.json({
        ok: true,
        matched: 1,
        via: "tags",
        outreachId: tagOutreach,
        delivery: engagement ?? delivery,
      });
    }
  }

  const allowEmailFallback =
    (delivery === "replied" || delivery === "bounced") &&
    (verified || !authRequired());
  if (!allowEmailFallback) {
    return NextResponse.json({ ok: true, matched: 0 });
  }

  const toRaw = body.data?.to;
  const toList = Array.isArray(toRaw) ? toRaw : toRaw ? [toRaw] : [];
  const matchEmails =
    type === "email.received"
      ? [normalizeLookupEmail(body.data?.from)].filter(Boolean)
      : toList.map((s) => normalizeLookupEmail(s)).filter(Boolean);

  if (matchEmails.length === 0) {
    return NextResponse.json({ ok: true, matched: 0 });
  }

  const target = await probe.findLatestSentByEmail(
    matchEmails[0]!,
    secretWorkspaceId ?? undefined,
  );
  if (!target) {
    return NextResponse.json({ ok: true, matched: 0 });
  }

  const ctx: Ctx = {
    db: getDb(binding, target.workspaceId),
    workspaceId: target.workspaceId,
    metered: !!binding,
    userId: null,
    userEmail: null,
    userName: null,
    scopeToWorkspace: (wsId) => getDb(binding, wsId),
  };
  await setOutreachDeliveryStatus(ctx, target.id, delivery);
  return NextResponse.json({
    ok: true,
    matched: 1,
    via: "email",
    outreachId: target.id,
    delivery,
  });
}

/** Resend webhooks: object map. Legacy / send-shape: `{name,value}[]`. */
function normalizeResendTags(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw) return out;
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!item || typeof item !== "object") continue;
      const name = String((item as { name?: unknown }).name ?? "").trim();
      const value = String((item as { value?: unknown }).value ?? "").trim();
      if (name && value) out[name] = value;
    }
    return out;
  }
  if (typeof raw === "object") {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof v === "string" && v.trim()) out[k] = v.trim();
    }
  }
  return out;
}

function mapEvent(type: string): DeliveryStatus | "complained" | null {
  switch (type) {
    case "email.bounced":
    case "email.failed":
    case "email.suppressed":
      return "bounced";
    case "email.complained":
      return "complained";
    case "email.received":
      return "replied";
    case "email.delivered":
      return "delivered";
    case "email.sent":
      return "sent";
    case "email.delivery_delayed":
      return "deferred";
    default:
      return null;
  }
}
