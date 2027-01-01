/**
 * Maileroo inbound routing payloads. Auth is a one-time validation_url,
 * not the HMAC used by delivery event webhooks.
 */

export interface MailerooInboundPayload {
  _id?: string;
  message_id?: string;
  domain?: string;
  envelope_sender?: string;
  recipients?: string[];
  headers?: Record<string, string[] | string> | null;
  validation_url?: string;
  event_type?: string;
}

export function isMailerooInboundPayload(
  body: MailerooInboundPayload,
): boolean {
  if (body.event_type) return false;
  const sender = body.envelope_sender?.trim();
  const validation = body.validation_url?.trim();
  return Boolean(sender && validation);
}

export function mailerooValidationUrlAllowed(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return host === "maileroo.com" || host.endsWith(".maileroo.com");
  } catch {
    return false;
  }
}

export async function confirmMailerooInbound(
  validationUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  if (!mailerooValidationUrlAllowed(validationUrl)) return false;
  const res = await fetchImpl(validationUrl, { method: "GET" });
  if (!res.ok) return false;
  try {
    const json = (await res.json()) as { success?: boolean };
    return json.success === true;
  } catch {
    return false;
  }
}

export function headerValues(
  headers: MailerooInboundPayload["headers"],
  name: string,
): string[] {
  if (!headers) return [];
  const want = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== want) continue;
    if (Array.isArray(value)) {
      return value.map((v) => String(v).trim()).filter(Boolean);
    }
    if (typeof value === "string" && value.trim()) return [value.trim()];
  }
  return [];
}

export function inboundThreadIds(payload: MailerooInboundPayload): string[] {
  const ids = [
    ...headerValues(payload.headers, "In-Reply-To"),
    ...headerValues(payload.headers, "References"),
  ];
  const out: string[] = [];
  for (const raw of ids) {
    for (const part of raw.split(/\s+/)) {
      const t = part.trim();
      if (t && !out.includes(t)) out.push(t);
    }
  }
  return out;
}

export function inboundSenderEmail(payload: MailerooInboundPayload): string | null {
  const fromHeader = headerValues(payload.headers, "From")[0] ?? "";
  const angled = fromHeader.match(/<([^>]+)>/);
  const candidate = (angled?.[1] || payload.envelope_sender || fromHeader)
    .trim()
    .toLowerCase();
  return candidate.includes("@") ? candidate : null;
}
