/**
 * Strip secrets from any MCP tool payload. Defense in depth on top of
 * per-tool public views — never return hashes, passwords, or provider keys.
 */

const SECRET_KEY =
  /^(?:.*(?:password|passwd|secret|token|api[_-]?key|keyhash|key_hash|passenc|pass_enc|smtppass|smtp_pass|resendapikey|resend_api_key|mailerooapikey|maileroo_api_key|webhooksecret|webhook_secret|refreshtoken|refresh_token|accesstoken|access_token|authorization).*)$/i;

const SECRET_KEY_EXACT = new Set([
  "passEnc",
  "smtpPass",
  "resendApiKey",
  "mailerooApiKey",
  "resendWebhookSecret",
  "keyHash",
  "key_hash",
  "EMAIL_FINDER_TOKEN",
  "connectedMailbox",
  "profileSendSettingsJson",
  "outreachProfilesJson",
]);

export function isSecretFieldName(name: string): boolean {
  if (SECRET_KEY_EXACT.has(name)) return true;
  return SECRET_KEY.test(name);
}

export function stripSecrets<T>(value: T): T {
  return stripInner(value) as T;
}

function stripInner(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripInner);
  if (!value || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (isSecretFieldName(k)) continue;
    out[k] = stripInner(v);
  }
  return out;
}

/** Recursively collect object keys (for secret-leak assertions). */
export function collectKeys(value: unknown, into = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, into);
    return into;
  }
  if (!value || typeof value !== "object") return into;
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    into.add(k);
    collectKeys(v, into);
  }
  return into;
}
