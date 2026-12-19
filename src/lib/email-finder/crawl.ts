/**
 * Per-lead crawl: homepage, then contact/legal pages (fixed paths + homepage
 * links that look like contact/legal). Stops at the first page that yields a
 * same-domain address. Bounded: ≤ 1 homepage + 5 sub-pages, 6s per fetch.
 */

import { safeFetchHtml, type SafeFetchOptions } from "./ssrf";
import { sitemapContactLinks } from "./sitemap";
import { domainHasNoMx } from "./mx";
import {
  extractEmailsFromHtml,
  hostOfWebsite,
  isSkippedWebsiteHost,
  rankEmails,
  registrableDomain,
  type EmailCandidate,
  type PageKind,
  type RankedEmail,
} from "./extract";

export const CONTACT_PATHS = [
  "/contacto",
  "/contacte",
  "/contact",
  "/contact-us",
  "/contactez-nous",
  "/nous-contacter",
  "/equipo",
  "/equip",
  "/sobre-nosotros",
  "/qui-som",
  "/quienes-somos",
];
export const LEGAL_PATHS = [
  "/aviso-legal",
  "/avis-legal",
  "/legal",
  "/mentions-legales",
  "/politica-de-privacidad",
  "/privacitat",
  "/privacy",
  "/privacy-policy",
  "/politique-de-confidentialite",
];

const CONTACT_HINT_RE =
  /(contact|contacto|contacta|contacte|contactez|kontakt|escribenos|escríbenos|equipo|equip|sobre[-_]?nosotros|qui[-_]?som|quienes[-_]?somos)/i;
const LEGAL_HINT_RE =
  /(aviso[-_ ]?legal|avis[-_ ]?legal|mentions[-_ ]?l[eé]gales|legal|privacidad|privacitat|privacy|confidentialit[eé]|rgpd|gdpr|cookies?)/i;

const MAX_SUBPAGES = 5;

export interface CrawlResult {
  status: "found" | "no_email" | "skipped_social" | "unreachable" | "no_mx";
  ranked: RankedEmail[];
  pagesFetched: number;
}

export function normalizeWebsite(website: string): string | null {
  const raw = website.trim();
  if (!raw) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    u.hash = "";
    return u.toString();
  } catch {
    return null;
  }
}

interface LinkCandidate {
  url: string;
  kind: PageKind;
}

/** Homepage <a> links whose href or text looks like contact/legal. Same site only. */
export function discoverLinks(html: string, baseUrl: string): LinkCandidate[] {
  const base = new URL(baseUrl);
  const siteDomain = registrableDomain(base.hostname);
  const out: LinkCandidate[] = [];
  const seen = new Set<string>();
  for (const m of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = m[1]!.trim();
    if (/^(mailto:|tel:|javascript:|sms:|whatsapp:)/i.test(href)) continue;
    const text = m[2]!.replace(/<[^>]+>/g, " ");
    let kind: PageKind | null = null;
    if (CONTACT_HINT_RE.test(href) || CONTACT_HINT_RE.test(text)) kind = "contact";
    else if (LEGAL_HINT_RE.test(href) || LEGAL_HINT_RE.test(text)) kind = "legal";
    if (!kind) continue;
    let u: URL;
    try {
      u = new URL(href, base);
    } catch {
      continue;
    }
    if (u.protocol !== "http:" && u.protocol !== "https:") continue;
    if (registrableDomain(u.hostname) !== siteDomain) continue;
    if (/\.(pdf|jpe?g|png|zip|docx?)$/i.test(u.pathname)) continue;
    u.hash = "";
    const key = u.toString();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ url: key, kind });
  }
  return out;
}

function fixedPaths(origin: string): LinkCandidate[] {
  return [
    ...CONTACT_PATHS.map((p) => ({ url: origin + p, kind: "contact" as PageKind })),
    ...LEGAL_PATHS.map((p) => ({ url: origin + p, kind: "legal" as PageKind })),
  ];
}

export async function crawlForEmails(
  website: string,
  opts: SafeFetchOptions = {},
): Promise<CrawlResult> {
  if (isSkippedWebsiteHost(website)) {
    return { status: "skipped_social", ranked: [], pagesFetched: 0 };
  }
  const start = normalizeWebsite(website);
  if (!start || !hostOfWebsite(start)) {
    return { status: "unreachable", ranked: [], pagesFetched: 0 };
  }
  // Skip domains that cannot receive mail. DoH failures fail open.
  if (await domainHasNoMx(start, { fetchImpl: opts.fetchImpl })) {
    return { status: "no_mx", ranked: [], pagesFetched: 0 };
  }
  let pagesFetched = 0;
  const candidates: EmailCandidate[] = [];

  const home = await safeFetchHtml(start, opts);
  pagesFetched++;
  // The lead's website may itself redirect to a social/marketplace page.
  if (home && isSkippedWebsiteHost(home.url)) {
    return { status: "skipped_social", ranked: [], pagesFetched };
  }
  const homeOk = !!home?.ok;
  const homeUrl = home?.url ?? start;
  if (homeOk) candidates.push(...extractEmailsFromHtml(home!.body, homeUrl, "home"));

  const sameDomainHit = () => rankForSite(candidates, start, homeUrl).some((r) => r.tier <= 1);

  const queue: LinkCandidate[] = [];
  const queued = new Set<string>([homeUrl, start]);
  const push = (c: LinkCandidate) => {
    if (queued.has(c.url)) return;
    queued.add(c.url);
    queue.push(c);
  };
  // Links found on the homepage first (they exist), then fixed paths.
  if (homeOk) for (const l of discoverLinks(home!.body, homeUrl)) push(l);
  // Contact/legal pages live at the site root; a lead's website may be a deep
  // page on a directory (barcelona.cool/…) whose root is not the business.
  const origin = new URL(homeUrl).origin;
  for (const f of fixedPaths(origin)) push(f);
  if (!sameDomainHit()) {
    const sitemap = await safeFetchHtml(`${origin}/sitemap.xml`, {
      ...opts,
      maxBytes: 200_000,
      acceptXml: true,
    });
    pagesFetched++;
    if (sitemap?.ok && sitemap.body) {
      for (const l of sitemapContactLinks(sitemap.body, origin)) push(l);
    }
  }

  let subFetched = 0;
  let anyOk = homeOk;
  if (!sameDomainHit()) {
    while (queue.length > 0 && subFetched < MAX_SUBPAGES) {
      const next = queue.shift()!;
      subFetched++;
      pagesFetched++;
      const res = await safeFetchHtml(next.url, opts);
      if (!res?.ok) continue;
      anyOk = true;
      candidates.push(...extractEmailsFromHtml(res.body, res.url, next.kind));
      if (sameDomainHit()) break;
    }
  }

  const ranked = rankForSite(candidates, start, homeUrl);
  if (ranked.length > 0) return { status: "found", ranked, pagesFetched };
  return { status: anyOk ? "no_email" : "unreachable", ranked: [], pagesFetched };
}

/**
 * Same-domain means the lead's own website domain, or the domain the homepage
 * redirected to (brand moved domains). Directory hosts are skipped earlier.
 */
function rankForSite(cands: EmailCandidate[], start: string, homeUrl: string): RankedEmail[] {
  const a = rankEmails(cands, start);
  const b = registrableDomain(new URL(homeUrl).hostname) === registrableDomain(new URL(start).hostname)
    ? []
    : rankEmails(cands, homeUrl);
  return dedupeRanked([...a, ...b]);
}

function dedupeRanked(list: RankedEmail[]): RankedEmail[] {
  const seen = new Set<string>();
  const out: RankedEmail[] = [];
  for (const r of list.sort((a, b) => a.tier - b.tier)) {
    if (seen.has(r.email)) continue;
    seen.add(r.email);
    out.push(r);
  }
  return out;
}
