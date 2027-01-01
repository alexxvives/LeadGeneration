/**
 * Per-board signature UTM links.
 *
 * HTML bodies: wrap the visible website host in an `<a>` whose href carries
 * utm_source=hermes, utm_medium=email, utm_campaign=<board slug or id>,
 * utm_content=<lead id>. Visible text stays the host (e.g. www.itsrelify.com).
 *
 * Plain-text bodies: leave unchanged. Replacing the host with a long URL
 * would change wrapping and the visible signature.
 *
 * Apply AFTER pitch sanitization — the editor sanitizer strips `<a>`.
 */

import { escapeHtml, looksLikeHtml } from "@/lib/outreach/rich-text";

export interface SignatureUtmOpts {
  websiteUrl: string;
  campaign: string;
  leadId: string;
}

export function boardCampaignSlug(name: string, id: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || id;
}

export function normalizeWebsiteUrl(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return null;
  try {
    const withProto = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;
    const url = new URL(withProto);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (!url.hostname) return null;
    return url.toString().replace(/\/$/, "") || url.origin;
  } catch {
    return null;
  }
}

export function websiteHost(websiteUrl: string): string | null {
  try {
    const url = new URL(
      /^https?:\/\//i.test(websiteUrl) ? websiteUrl : `https://${websiteUrl}`,
    );
    return url.hostname || null;
  } catch {
    return null;
  }
}

export function signatureUtmHref(opts: SignatureUtmOpts): string | null {
  const base = normalizeWebsiteUrl(opts.websiteUrl);
  if (!base) return null;
  const url = new URL(base.endsWith("/") ? base : `${base}/`);
  url.searchParams.set("utm_source", "hermes");
  url.searchParams.set("utm_medium", "email");
  url.searchParams.set("utm_campaign", opts.campaign);
  url.searchParams.set("utm_content", opts.leadId);
  return url.toString();
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Wrap bare host occurrences in HTML. Skips text already inside an anchor
 * and host strings that sit inside a tag.
 */
export function applySignatureUtmToHtml(
  html: string,
  opts: SignatureUtmOpts,
): string {
  const host = websiteHost(opts.websiteUrl);
  const href = signatureUtmHref(opts);
  if (!host || !href || !html) return html;

  const hostRe = new RegExp(escapeRegExp(host), "gi");
  const parts = html.split(/(<[^>]+>)/);
  let inAnchor = 0;
  return parts
    .map((part) => {
      if (part.startsWith("<")) {
        if (/^<a\b/i.test(part)) inAnchor += 1;
        else if (/^<\/a>/i.test(part)) inAnchor = Math.max(0, inAnchor - 1);
        return part;
      }
      if (inAnchor > 0) return part;
      return part.replace(
        hostRe,
        (match) =>
          `<a href="${escapeHtml(href)}">${escapeHtml(match)}</a>`,
      );
    })
    .join("");
}

/**
 * Plain text is left as-is so the signature line does not wrap or change.
 * HTML is rewritten after sanitization by the send path.
 */
export function applySignatureUtmToBody(
  body: string,
  opts: SignatureUtmOpts | null | undefined,
): string {
  if (!opts || !body) return body;
  if (!looksLikeHtml(body)) return body;
  return applySignatureUtmToHtml(body, opts);
}
