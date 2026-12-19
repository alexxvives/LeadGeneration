/**
 * Versioned encryption for workspace provider secrets at rest.
 * Ciphertext is stored as `enc:v1:` + AES-256-GCM payload from token-crypto.
 * Reads stay backward-compatible with existing plaintext D1/JSON values.
 */

import { decryptSecret, encryptSecret } from "@/lib/email/token-crypto";

export const SECRET_AT_REST_PREFIX = "enc:v1:";

export function isSealedSecret(value: string | null | undefined): boolean {
  return typeof value === "string" && value.startsWith(SECRET_AT_REST_PREFIX);
}

/** Encrypt a secret for storage. Empty values stay empty. Already-sealed values pass through. */
export function sealSecret(plain: string | null | undefined): string | null {
  if (plain == null) return null;
  const t = plain.trim();
  if (!t) return null;
  if (isSealedSecret(t)) return t;
  return SECRET_AT_REST_PREFIX + encryptSecret(t);
}

/**
 * Decrypt a stored secret. Plaintext (legacy) values are returned unchanged
 * so a rolling deploy never locks a workspace out of its own keys.
 */
export function openSecret(stored: string | null | undefined): string | null {
  if (stored == null) return null;
  const t = stored.trim();
  if (!t) return null;
  if (!isSealedSecret(t)) return t;
  try {
    return decryptSecret(t.slice(SECRET_AT_REST_PREFIX.length));
  } catch {
    // Corrupt ciphertext must not crash reads; treat as missing so the user
    // can re-enter the key in Settings.
    return null;
  }
}

export function sealWorkspaceSecrets<T extends {
  resendApiKey?: string | null;
  resendWebhookSecret?: string | null;
  mailerooApiKey?: string | null;
  smtpPass?: string | null;
  profileSendSettingsJson?: string | null;
}>(row: T): T {
  return {
    ...row,
    ...("resendApiKey" in row ? { resendApiKey: sealSecret(row.resendApiKey) } : {}),
    ...("resendWebhookSecret" in row
      ? { resendWebhookSecret: sealSecret(row.resendWebhookSecret) }
      : {}),
    ...("mailerooApiKey" in row ? { mailerooApiKey: sealSecret(row.mailerooApiKey) } : {}),
    ...("smtpPass" in row ? { smtpPass: sealSecret(row.smtpPass) } : {}),
    ...("profileSendSettingsJson" in row
      ? { profileSendSettingsJson: sealSecret(row.profileSendSettingsJson) }
      : {}),
  };
}

export function openWorkspaceSecrets<T extends {
  resendApiKey?: string | null;
  resendWebhookSecret?: string | null;
  mailerooApiKey?: string | null;
  smtpPass?: string | null;
  profileSendSettingsJson?: string | null;
}>(row: T): T {
  return {
    ...row,
    resendApiKey: openSecret(row.resendApiKey ?? null),
    resendWebhookSecret: openSecret(row.resendWebhookSecret ?? null),
    mailerooApiKey: openSecret(row.mailerooApiKey ?? null),
    smtpPass: openSecret(row.smtpPass ?? null),
    profileSendSettingsJson: openSecret(row.profileSendSettingsJson ?? null),
  };
}
