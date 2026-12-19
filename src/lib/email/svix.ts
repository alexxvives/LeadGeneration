/**
 * Svix webhook signature verification (Resend). Uses a constant-time compare
 * so a mismatch cannot be timed byte-by-byte.
 */

import { timingSafeEqualString } from "@/lib/password";

export async function verifySvixSignature(
  raw: string,
  headers: Headers,
  secret: string,
): Promise<boolean> {
  const msgId = headers.get("svix-id");
  const timestamp = headers.get("svix-timestamp");
  const signature = headers.get("svix-signature");
  if (!msgId || !timestamp || !signature) return false;

  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > 300) return false;

  const key = secret.startsWith("whsec_")
    ? Buffer.from(secret.slice(6), "base64")
    : Buffer.from(secret);
  const toSign = `${msgId}.${timestamp}.${raw}`;
  const { createHmac } = await import("crypto");
  const expected = createHmac("sha256", key).update(toSign).digest("base64");
  const parts = signature.split(" ");
  for (const part of parts) {
    const comma = part.indexOf(",");
    if (comma < 0) continue;
    const ver = part.slice(0, comma);
    const sig = part.slice(comma + 1);
    if (ver === "v1" && sig && timingSafeEqualString(sig, expected)) return true;
  }
  return false;
}
