/**
 * Outreach template placeholders. Shared by draft generation, Settings preview,
 * and Test Send so every surface resolves the same tokens.
 */
import { displayCompanyName } from "@/lib/outreach/display-company";
import { isReservedStageLabel } from "@/lib/outreach/subject-guard";
import type { Lead } from "@/lib/types";

export const PLACEHOLDER_TOKENS = [
  "lead_name",
  "company",
  "location",
  "segment",
  "city",
  "website_domain",
] as const;

export type PlaceholderToken = (typeof PLACEHOLDER_TOKENS)[number];

export const PLACEHOLDER_RE =
  /\{(lead_name|company|location|segment|city|website_domain)\}/gi;

function shortCompany(lead: Lead): string {
  const name = displayCompanyName(lead.company, lead.website);
  return isReservedStageLabel(name) ? "" : name;
}

/** Last comma-separated chunk, else the first token — "Carrer X, Barcelona" → Barcelona. */
export function cityFromLocation(location: string | null | undefined): string {
  const raw = (location ?? "").trim();
  if (!raw) return "";
  const parts = raw.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 2) return parts[parts.length - 1]!;
  return raw;
}

export function websiteDomainOf(website: string | null | undefined): string {
  const raw = (website ?? "").trim();
  if (!raw) return "";
  try {
    const host = new URL(
      /^https?:\/\//i.test(raw) ? raw : `https://${raw}`,
    ).hostname.replace(/^www\./i, "");
    return host.toLowerCase();
  } catch {
    return raw
      .replace(/^https?:\/\//i, "")
      .replace(/^www\./i, "")
      .split("/")[0]
      ?.toLowerCase() ?? "";
  }
}

export function placeholderValues(lead: Lead): Record<PlaceholderToken, string> {
  const company = shortCompany(lead);
  const leadName = (lead.contactName?.trim() || company).trim();
  return {
    lead_name: leadName,
    company,
    location: (lead.location ?? "").trim(),
    segment: (lead.companyType ?? "").trim(),
    city: cityFromLocation(lead.location),
    website_domain: websiteDomainOf(lead.website),
  };
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Resolve placeholders. `html` escapes replacements so names cannot inject tags. */
export function applyPlaceholders(
  template: string,
  lead: Lead,
  opts?: { html?: boolean; collapseWhitespace?: boolean },
): string {
  const values = placeholderValues(lead);
  const html = Boolean(opts?.html);
  const replaced = template.replace(PLACEHOLDER_RE, (_m, token: string) => {
    const key = token.toLowerCase() as PlaceholderToken;
    const value = values[key] ?? "";
    return html ? escapeHtml(value) : value;
  });
  if (opts?.collapseWhitespace === false) return replaced.trim();
  if (opts?.html) return replaced.replace(/[^\S\n]{2,}/g, " ").trim();
  return replaced.replace(/\s{2,}/g, " ").trim();
}
