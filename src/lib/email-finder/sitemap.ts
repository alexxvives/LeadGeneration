/**
 * Lightweight sitemap.xml discovery for contact / about / legal URLs.
 * Same-site only. Caps parsed locs so a huge sitemap cannot stall the finder.
 */
import { registrableDomain } from "./extract";
import type { PageKind } from "./extract";

const MAX_LOCS = 80;

const CONTACT_HINT_RE =
  /(contact|contacto|contacta|contacte|contactez|kontakt|escribenos|escríbenos|equipo|equip|sobre[-_]?nosotros|qui[-_]?som|quienes[-_]?somos)/i;
const LEGAL_HINT_RE =
  /(aviso[-_ ]?legal|avis[-_ ]?legal|mentions[-_ ]?l[eé]gales|legal|privacidad|privacitat|privacy|confidentialit[eé]|rgpd|gdpr|cookies?)/i;

export interface SitemapLink {
  url: string;
  kind: PageKind;
}

export function parseSitemapLocs(xml: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const m of xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)) {
    const loc = m[1]!.trim();
    if (!loc || seen.has(loc)) continue;
    seen.add(loc);
    out.push(loc);
    if (out.length >= MAX_LOCS) break;
  }
  return out;
}

export function sitemapContactLinks(
  xml: string,
  baseUrl: string,
): SitemapLink[] {
  let siteDomain: string;
  try {
    siteDomain = registrableDomain(new URL(baseUrl).hostname);
  } catch {
    return [];
  }
  const out: SitemapLink[] = [];
  const seen = new Set<string>();
  for (const loc of parseSitemapLocs(xml)) {
    let u: URL;
    try {
      u = new URL(loc, baseUrl);
    } catch {
      continue;
    }
    if (u.protocol !== "http:" && u.protocol !== "https:") continue;
    if (registrableDomain(u.hostname) !== siteDomain) continue;
    const hay = `${u.pathname} ${u.search}`;
    let kind: PageKind | null = null;
    if (CONTACT_HINT_RE.test(hay)) kind = "contact";
    else if (LEGAL_HINT_RE.test(hay)) kind = "legal";
    if (!kind) continue;
    u.hash = "";
    const key = u.toString();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ url: key, kind });
  }
  return out;
}
