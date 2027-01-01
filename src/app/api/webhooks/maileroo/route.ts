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
import {
  confirmMailerooInbound,
  inboundSenderEmail,
  inboundThreadIds,
  isMailerooInboundPayload,
  type MailerooInboundPayload,
} from "@/lib/email/maileroo-inbound";
import { ensureWave3Schema } from "@/lib/db/ensure-schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Maileroo → HERMES mail delivery + inbound webhooks.
 *
 * Event webhooks: HMAC `x-maileroo-signature`. Production requires
 * MAILEROO_WEBHOOK_SECRET.
 *
 * Inbound routing: separate payload (`envelope_sender` + `validation_url`).
 * Hermes confirms the one-time validation URL, then matches In-Reply-To /
 * References to the stored RFC Message-ID, then the sender email.
 */
export async function POST(req: Request) {
  const raw = await req.text();
  let body: MailerooInboundPayload & {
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
    message_id?: string;
  };
  try {
    body = (raw ? JSON.parse(raw) : {}) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const binding = await getD1Binding();
  if (binding) await ensureWave3Schema(binding).catch(() => undefined);

  if (isMailerooInboundPayload(body)) {
    return handleInbound(body, binding);
  }

  const secret = env.mailerooWebhookSecret();
  if (authRequired() && !secret) {
    return NextResponse.json(
      { error: "MAILEROO_WEBHOOK_SECRET is required" },
      { status: 503 },
    );
  }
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

  const inboundFrom = body.envelope_sender?.trim().toLowerCase() || null;
  const isInbound = !body.event_type && !!inboundFrom;
  const mapped = isInbound
    ? ({ kind: "delivery", delivery: "replied" } as const)
    : mapMailerooEvent(body.event_type ?? "");
  if (!mapped) {
    return NextResponse.json({ ok: true, ignored: body.event_type ?? null });
  }

  return applyMatchedEvent({
    binding,
    body,
    mapped,
    isInbound,
    inboundFrom,
    req,
    rfcMessageId: body.message_id ?? null,
  });
}

async function handleInbound(
  body: MailerooInboundPayload,
  binding: Awaited<ReturnType<typeof getD1Binding>>,
) {
  const validationUrl = body.validation_url?.trim() ?? "";
  if (authRequired()) {
    const ok = await confirmMailerooInbound(validationUrl);
    if (!ok) {
      return NextResponse.json(
        { error: "Inbound validation failed" },
        { status: 401 },
      );
    }
  } else if (validationUrl) {
    await confirmMailerooInbound(validationUrl).catch(() => false);
  }

  const probe = getDb(binding, LOCAL_WORKSPACE_ID);
  for (const threadId of inboundThreadIds(body)) {
    const byRef = await probe.findOutreachByMessageId(threadId);
    if (byRef) {
      return applyToOutreach(
        binding,
        byRef.workspaceId,
        byRef.id,
        "thread",
        body._id ?? body.message_id ?? threadId,
      );
    }
  }

  const matchEmail = inboundSenderEmail(body);
  if (!matchEmail) {
    return NextResponse.json({ ok: true, matched: 0 });
  }
  const target = await probe.findLatestSentByEmail(matchEmail);
  if (!target) {
    return NextResponse.json({ ok: true, matched: 0 });
  }
  return applyToOutreach(
    binding,
    target.workspaceId,
    target.id,
    "inbound",
    body._id ?? body.message_id ?? matchEmail,
  );
}

async function applyToOutreach(
  binding: Awaited<ReturnType<typeof getD1Binding>>,
  workspaceId: string,
  outreachId: string,
  via: string,
  eventKey: string,
) {
  const ctx: Ctx = {
    db: getDb(binding, workspaceId),
    workspaceId,
    metered: !!binding,
    userId: null,
    userEmail: null,
    userName: null,
    scopeToWorkspace: (wsId) => getDb(binding, wsId),
  };
  const result = await applyMailerooOutreachEvent(
    ctx,
    outreachId,
    { kind: "delivery", delivery: "replied" },
    {
      eventId: `inbound:${eventKey}`,
      eventType: "inbound",
      at: new Date().toISOString(),
    },
  );
  return NextResponse.json({
    ok: true,
    matched: result.outreach ? 1 : 0,
    duplicate: result.duplicate,
    via,
    outreachId,
    event: "replied",
  });
}

async function applyMatchedEvent(opts: {
  binding: Awaited<ReturnType<typeof getD1Binding>>;
  body: {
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
    message_id?: string;
  };
  mapped: NonNullable<ReturnType<typeof mapMailerooEvent>> | {
    kind: "delivery";
    delivery: "replied";
  };
  isInbound: boolean;
  inboundFrom: string | null;
  req: Request;
  rfcMessageId: string | null;
}) {
  const { binding, body, mapped, isInbound, inboundFrom, req } = opts;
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
      rfcMessageId: opts.rfcMessageId,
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
  const secret = env.mailerooWebhookSecret();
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
