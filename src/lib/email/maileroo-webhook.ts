/**
 * Maileroo webhook mapping, HMAC verification, and idempotency keys.
 * Docs: https://maileroo.com/docs/api-reference/emails/webhooks
 *
 * Maileroo signs the raw body with HMAC-SHA256 in `x-maileroo-signature`.
 * Hermes also accepts the legacy shared-secret headers (`x-maileroo-secret`
 * or `Authorization: Bearer`) so existing manual tests keep working.
 */

import { timingSafeEqualString } from "@/lib/password";
import type { DeliveryStatus } from "@/lib/types";

export type MailerooMappedEvent =
  | { kind: "delivery"; delivery: DeliveryStatus }
  | { kind: "open" }
  | { kind: "click" }
  | { kind: "complaint" };

export function mapMailerooEvent(type: string): MailerooMappedEvent | null {
  switch (type.trim().toLowerCase()) {
    case "failed":
    case "rejected":
    case "bounced":
    case "bounce":
      return { kind: "delivery", delivery: "bounced" };
    case "complained":
    case "complaint":
      return { kind: "complaint" };
    case "deferred":
    case "delayed":
      return { kind: "delivery", delivery: "deferred" };
    case "delivered":
      return { kind: "delivery", delivery: "delivered" };
    case "accepted":
      return { kind: "delivery", delivery: "sent" };
    case "replied":
    case "reply":
    case "inbound":
      return { kind: "delivery", delivery: "replied" };
    case "opened":
    case "open":
      return { kind: "open" };
    case "clicked":
    case "click":
      return { kind: "click" };
    default:
      return null;
  }
}

export async function hmacSha256Hex(
  secret: string,
  payload: string,
): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(payload));
  return [...new Uint8Array(sig)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function normalizeSignature(header: string): string {
  const trimmed = header.trim();
  const lower = trimmed.toLowerCase();
  if (lower.startsWith("sha256=")) return trimmed.slice(7).trim();
  return trimmed;
}

/**
 * Verify a Maileroo webhook request.
 * Prefer HMAC (`x-maileroo-signature`); fall back to the legacy shared-secret
 * headers that the original Hermes handler already checked.
 */
export async function verifyMailerooWebhookAuth(opts: {
  secret: string;
  rawBody: string;
  headers: Headers;
}): Promise<boolean> {
  const signature = opts.headers.get("x-maileroo-signature")?.trim() ?? "";
  if (signature) {
    const expected = await hmacSha256Hex(opts.secret, opts.rawBody);
    return timingSafeEqualString(normalizeSignature(signature), expected);
  }
  const legacy =
    opts.headers.get("x-maileroo-secret")?.trim() ||
    opts.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() ||
    "";
  if (!legacy) return false;
  return timingSafeEqualString(legacy, opts.secret);
}

export function mailerooEventId(opts: {
  eventId?: string | null;
  deliveryId?: string | null;
  eventType: string;
  messageReferenceId?: string | null;
  messageId?: string | null;
  eventTime?: number | string | null;
}): string {
  const explicit = opts.eventId?.trim();
  if (explicit) return explicit;
  const delivery = opts.deliveryId?.trim();
  if (delivery) return `delivery:${delivery}`;
  const ref =
    opts.messageReferenceId?.trim() || opts.messageId?.trim() || "unknown";
  const time = opts.eventTime == null ? "" : String(opts.eventTime);
  return `fallback:${opts.eventType}:${ref}:${time}`;
}

export function mailerooEventIso(opts: {
  insertedAt?: string | null;
  eventTime?: number | string | null;
}): string {
  if (opts.insertedAt?.trim()) {
    const parsed = Date.parse(opts.insertedAt);
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  }
  const raw = opts.eventTime;
  if (typeof raw === "number" && Number.isFinite(raw)) {
    const ms = raw < 1e12 ? raw * 1000 : raw;
    return new Date(ms).toISOString();
  }
  if (typeof raw === "string" && raw.trim()) {
    const n = Number(raw);
    if (Number.isFinite(n)) {
      const ms = n < 1e12 ? n * 1000 : n;
      return new Date(ms).toISOString();
    }
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  }
  return new Date().toISOString();
}
