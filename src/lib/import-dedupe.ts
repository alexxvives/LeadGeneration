/**
 * Import / search dedupe keys. Company names are accent-folded; domains skip
 * free-mail hosts; emails are lowercased primaries.
 */

const FREE_MAIL = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "yahoo.es",
  "hotmail.com",
  "hotmail.es",
  "outlook.com",
  "outlook.es",
  "live.com",
  "icloud.com",
  "me.com",
  "aol.com",
  "proton.me",
  "protonmail.com",
  "gmx.com",
  "gmx.es",
  "mail.com",
  "msn.com",
]);

export function isFreeMailDomain(host: string): boolean {
  return FREE_MAIL.has(host.toLowerCase());
}

/** Normalized company key — empty / "unknown company" → null. */
export function companyKey(name: string | null | undefined): string | null {
  if (!name) return null;
  const trimmed = name.trim();
  if (!trimmed || /^unknown company$/i.test(trimmed)) return null;
  const key = trimmed
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, "");
  return key.length >= 2 ? key : null;
}

const DIRECTORY_HOSTS = [
  "instagram.com",
  "facebook.com",
  "linktr.ee",
  "booksy.com",
  "treatwell.es",
  "treatwell.com",
  "doctoralia.es",
  "topdoctors.es",
  "google.com",
  "goo.gl",
];

function isDirectoryHost(host: string): boolean {
  return DIRECTORY_HOSTS.some((d) => host === d || host.endsWith(`.${d}`));
}

export function domainKey(website: string | null | undefined): string | null {
  if (!website || /\[object\s+Object\]/i.test(website)) return null;
  try {
    const host = new URL(
      website.startsWith("http") ? website : `https://${website}`,
    ).hostname
      .replace(/^www\./, "")
      .toLowerCase();
    if (!host || isFreeMailDomain(host) || isDirectoryHost(host)) return null;
    return host;
  } catch {
    const host =
      website
        .replace(/^https?:\/\//i, "")
        .replace(/^www\./, "")
        .split("/")[0]
        ?.toLowerCase() || null;
    if (!host || isFreeMailDomain(host) || isDirectoryHost(host)) return null;
    return host;
  }
}

export function emailKey(email: string | null | undefined): string | null {
  const t = (email ?? "").trim().toLowerCase();
  if (!t || !t.includes("@")) return null;
  return t;
}

export function primaryEmailKey(emails: string[] | null | undefined): string | null {
  for (const e of emails ?? []) {
    const k = emailKey(e);
    if (k) return k;
  }
  return null;
}

export interface ImportDedupeKeys {
  companyKeys: string[];
  domains: string[];
  emails: string[];
}

export function keysFromImportRow(row: {
  company?: string | null;
  website?: string | null;
  emails?: string[] | null;
}): { company: string | null; domain: string | null; email: string | null } {
  return {
    company: companyKey(row.company),
    domain: domainKey(row.website),
    email: primaryEmailKey(row.emails ?? []),
  };
}
