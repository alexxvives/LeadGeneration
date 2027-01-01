import { NextResponse } from "next/server";
import { getDb, LOCAL_WORKSPACE_ID } from "@/lib/db";
import { getD1Binding } from "@/lib/cf";
import { applyMailerooOutreachEvent, type Ctx } from "@/lib/service";
import { authRequired, env } from "@/lib/config";
import {
  mailerooEventId,
  mailerooEventIso,
  mapMailerooEvent,
  verifyMailerooWebhookAuth,
} from "@/lib/email/maileroo-webhook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Maileroo → HERMES mail delivery + inbound webhooks.
 *
 * Matching: tags first (`hermes_*`, then `leadify_*` / `lodestar_*`);
 * then Maileroo `message_reference_id` against `outreach.message_id`;
 * email fallback only for inbound replies when the request is authenticated
 * (secret) or local demo. Production requires MAILEROO_WEBHOOK_SECRET.
 *
 * Auth: HMAC-SHA256 `x-maileroo-signature` (current Maileroo docs), plus the
 * legacy shared-secret headers the original handler already accepted.
 */
export async function POST(req: Request) {
  const secret = env.mailerooWebhookSecret();

  if (authRequired() && !secret) {
    return NextResponse.json(
      { error: "MAILEROO_WEBHOOK_SECRET is required" },
      { status: 503 },
    );
  }

  const raw = await req.text();
  if (secret) {
    const ok = await verifyMailerooWebhookAuth({
      secret,
      rawBody: raw,
      headers: req.headers,
    });
    if (!ok) {
      return NextResponse.json({ error: "Invalid secret" }, { status: 401 });
    }
  }

  let body: {
    event_type?: string;
    event_id?: string;
    event_time?: number | string;
    inserted_at?: string;
    event_data?: {
      to?: string | string[];
      reason?: string;
      ip?: string;
      user_agent?: string;
    };
    tags?: Record<string, string> | null;
    message_reference_id?: string;
    envelope_sender?: string;
    message_id?: string;
    recipients?: string[];
  };
  try {
    body = (raw ? JSON.parse(raw) : {}) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const inboundFrom = body.envelope_sender?.trim().toLowerCase() || null;
  const isInbound = !body.event_type && !!inboundFrom;
  const mapped = isInbound
    ? ({ kind: "delivery", delivery: "replied" } as const)
    : mapMailerooEvent(body.event_type ?? "");
  if (!mapped) {
    return NextResponse.json({ ok: true, ignored: body.event_type ?? null });
  }

  const eventType = isInbound ? "inbound" : (body.event_type ?? "");
  const eventId = mailerooEventId({
    eventId: body.event_id,
    deliveryId: req.headers.get("x-maileroo-delivery-id"),
    eventType,
    messageReferenceId: body.message_reference_id,
    messageId: body.message_id,
    eventTime: body.event_time,
  });
  const at = mailerooEventIso({
    insertedAt: body.inserted_at,
    eventTime: body.event_time,
  });

  const tags = body.tags ?? {};
  const tagWs =
    (tags.hermes_ws ?? tags.leadify_ws ?? tags.lodestar_ws ?? "").trim() ||
    null;
  const tagOutreach =
    (
      tags.hermes_outreach ??
      tags.leadify_outreach ??
      tags.lodestar_outreach ??
      ""
    ).trim() || null;

  const binding = await getD1Binding();

  const applyTo = async (
    workspaceId: string,
    outreachId: string,
    via: string,
  ) => {
    const ctx: Ctx = {
      db: getDb(binding, workspaceId),
      workspaceId,
      metered: !!binding,
      userId: null,
      userEmail: null,
      userName: null,
      scopeToWorkspace: (wsId) => getDb(binding, wsId),
    };
    const result = await applyMailerooOutreachEvent(ctx, outreachId, mapped, {
      eventId,
      eventType,
      at,
      ip: body.event_data?.ip ?? null,
      userAgent: body.event_data?.user_agent ?? null,
      reason: body.event_data?.reason ?? null,
    });
    return NextResponse.json({
      ok: true,
      matched: result.outreach ? 1 : 0,
      duplicate: result.duplicate,
      via,
      outreachId,
      event: mapped.kind === "delivery" ? mapped.delivery : mapped.kind,
    });
  };

  if (tagWs && tagOutreach) {
    const db = getDb(binding, tagWs);
    const existing = await db.getOutreach(tagOutreach);
    if (existing) {
      return applyTo(tagWs, tagOutreach, "tags");
    }
  }

  const ref =
    body.message_reference_id?.trim() || body.message_id?.trim() || "";
  if (ref) {
    const probe = getDb(binding, LOCAL_WORKSPACE_ID);
    const byRef = await probe.findOutreachByMessageId(ref);
    if (byRef) {
      return applyTo(byRef.workspaceId, byRef.id, "reference");
    }
  }

  const deliveryStatus =
    mapped.kind === "delivery" ? mapped.delivery : null;
  const allowEmailFallback =
    (deliveryStatus === "replied" || isInbound) &&
    (!!secret || !authRequired());
  if (!allowEmailFallback) {
    return NextResponse.json({ ok: true, matched: 0 });
  }

  const toRaw = body.event_data?.to;
  const toEmail = Array.isArray(toRaw)
    ? toRaw[0]?.trim().toLowerCase() || null
    : toRaw?.trim().toLowerCase() || null;
  const matchEmail = isInbound ? inboundFrom : toEmail;
  if (!matchEmail) {
    return NextResponse.json({ ok: true, matched: 0 });
  }

  const probe = getDb(binding, LOCAL_WORKSPACE_ID);
  const target = await probe.findLatestSentByEmail(matchEmail);
  if (!target) {
    return NextResponse.json({ ok: true, matched: 0 });
  }

  return applyTo(
    target.workspaceId,
    target.id,
    isInbound ? "inbound" : "email",
  );
}
