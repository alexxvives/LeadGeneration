/**
 * Non-AI email extraction + ranking from fetched HTML (email finder).
 * Sources: mailto: links, Cloudflare email-protection (data-cfemail /
 * /cdn-cgi/l/email-protection#…), plain-text regex, simple obfuscation
 * ([at], (arroba), " at ", [dot], (punto)…).
 */

export type PageKind = "home" | "contact" | "legal" | "other";

export interface EmailCandidate {
  email: string;
  /** Best (lowest) page kind the address was seen on. */
  page: PageKind;
  sourceUrl: string;
  viaMailto: boolean;
}

const FREE_MAIL = new Set([
  "gmail.com", "googlemail.com", "hotmail.com", "hotmail.es", "hotmail.fr",
  "outlook.com", "outlook.es", "outlook.fr", "live.com", "msn.com",
  "yahoo.com", "yahoo.es", "yahoo.fr", "ymail.com", "icloud.com", "me.com",
  "aol.com", "protonmail.com", "proton.me", "gmx.com", "gmx.es", "gmx.fr",
  "laposte.net", "orange.fr", "wanadoo.fr", "free.fr", "sfr.fr", "telefonica.net",
  "terra.es", "libero.it", "mail.com",
]);

/** Platform / builder / tracking / placeholder domains — never the business. */
const JUNK_DOMAIN_RE =
  /(^|\.)(wix|wixpress|sentry|sentry-next|example|domain|yourdomain|mysite|website|wordpress|squarespace|shopify|godaddy|jimdo|webnode|weebly|ionos|hostinger|site123|strikingly|webflow|hubspot|mailchimp|elementor|cloudflare|google|gstatic|googleapis|facebook|instagram|schema|w3|jquery|bootstrapcdn|fontawesome|gravatar|automattic|wpengine|yoast|cookiebot|iubenda|complianz|booksy|treatwell|topdoctors|doctoralia|latofonts|typemade|micahrich|impallari|eyebytes|astigmatic|pixelspread|indiantypefoundry|hindifonts)\./i;

const JUNK_DOMAIN_EXACT = new Set([
  "email.com", "mailinator.com", "sentry.io", "wixpress.com", "domain.com",
  "yourdomain.com", "example.com", "company.com", "mysite.com", "sitename.com",
  "tudominio.com", "tuempresa.com", "votredomaine.fr", "exemple.fr", "ejemplo.com",
  "doe.com", "address.com", "test.com",
]);

const PLACEHOLDER_LOCAL_RE =
  /^(your|youremail|your-email|your_email|email|e-mail|name|nombre|nom|user|usuario|username|test|example|ejemplo|exemple|sample|me|mail|placeholder|xxx|xxxx|nobody|n\/a|na|firstname|john|jane|john\.doe|johndoe|jane\.doe)$/i;

const NOREPLY_RE = /^(no[-_.]?reply|noreply|do[-_.]?not[-_.]?reply|donotreply|ne[-_.]?pas[-_.]?repondre|bounce|mailer-daemon|postmaster|abuse|hostmaster|webmaster)([-_.+].*)?$/i;

const ASSET_EXT_RE = /\.(png|jpe?g|gif|webp|svg|avif|ico|bmp|css|js|mjs|json|xml|pdf|woff2?|ttf|eot|mp4|webm|zip)$/i;
const RETINA_RE = /@[0-9]x\b/i;

/** Common TLDs seen on SMB sites (plus any 2-letter ccTLD). */
const KNOWN_TLDS = new Set([
  "com", "net", "org", "info", "biz", "edu", "gov", "int", "mil", "pro", "name",
  "eu", "cat", "eus", "gal", "scot", "asia", "mobi", "tel", "coop", "aero",
  "academy", "agency", "art", "barcelona", "beauty", "boutique", "business",
  "care", "center", "clinic", "cloud", "club", "coach", "company", "consulting",
  "dental", "design", "digital", "education", "email", "expert", "fitness",
  "fit", "fun", "gallery", "group", "guru", "hair", "health", "healthcare",
  "institute", "international", "life", "live", "london", "madrid", "makeup",
  "marketing", "media", "miami", "nyc", "online", "paris", "photo",
  "photography", "plus", "salon", "school", "services", "shop", "site", "skin",
  "ski", "solutions", "spa", "store", "studio", "style", "support", "team",
  "tech", "technology", "today", "top", "training", "travel", "university",
  "website", "world", "xyz", "yoga", "zone", "app", "dev", "ai", "io", "me",
  "co", "paris", "dentist", "lawyer", "legal", "doctor", "hospital", "med",
  "rehab", "surgery", "therapy", "courses", "schule", "schule", "college",
  "foundation", "ong", "ngo", "global", "one", "page", "place", "space",
  "bio", "eco", "green", "organic", "earth", "cafe", "restaurant", "bar",
]);

const GENERIC_LOCALS = ["info", "contacto", "contact", "hola", "hello", "contacte", "informations", "bonjour"];

export function isValidTld(tld: string): boolean {
  const t = tld.toLowerCase();
  if (!/^[a-z]{2,24}$/.test(t)) return false;
  if (t.length === 2) return true; // ccTLD
  return KNOWN_TLDS.has(t);
}

/** Registrable-ish domain: last two labels, or three for co.uk / com.es style. */
export function registrableDomain(host: string): string {
  const h = host.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
  const labels = h.split(".").filter(Boolean);
  if (labels.length <= 2) return labels.join(".");
  const last = labels[labels.length - 1]!;
  const second = labels[labels.length - 2]!;
  if (last.length === 2 && /^(co|com|org|net|gob|gov|edu|ac|nom)$/.test(second)) {
    return labels.slice(-3).join(".");
  }
  return labels.slice(-2).join(".");
}

export function hostOfWebsite(website: string): string | null {
  const raw = website.trim();
  if (!raw) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    return u.hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** Social / marketplace / directory hosts that are not the business's own site. */
const SKIP_HOST_RE =
  /(^|\.)(instagram\.com|facebook\.com|fb\.com|fb\.me|linktr\.ee|linktree\.com|google\.[a-z.]+|goo\.gl|g\.page|maps\.app\.goo\.gl|booksy\.com|treatwell\.[a-z.]+|topdoctors\.[a-z.]+|doctoralia\.[a-z.]+|tiktok\.com|twitter\.com|x\.com|linkedin\.com|youtube\.com|youtu\.be|wa\.me|whatsapp\.com|tripadvisor\.[a-z.]+|yelp\.[a-z.]+|beacons\.ai|campsite\.bio|business\.site|negocio\.site)$/i;

export function isSkippedWebsiteHost(website: string): boolean {
  const host = hostOfWebsite(website);
  if (!host) return true;
  return SKIP_HOST_RE.test(host);
}

function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);?/gi, (_, h: string) => safeChar(parseInt(h, 16)))
    .replace(/&#(\d+);?/g, (_, d: string) => safeChar(parseInt(d, 10)))
    .replace(/&commat;/gi, "@")
    .replace(/&period;/gi, ".")
    .replace(/&dot;/gi, ".");
}

function safeChar(code: number): string {
  if (!Number.isFinite(code) || code < 32 || code > 0x10ffff) return " ";
  try {
    return String.fromCodePoint(code);
  } catch {
    return " ";
  }
}

/** Cloudflare email obfuscation: first byte is the XOR key. */
export function decodeCfEmail(hex: string): string | null {
  if (!/^[0-9a-f]+$/i.test(hex) || hex.length < 4 || hex.length % 2 !== 0) return null;
  const key = parseInt(hex.slice(0, 2), 16);
  let out = "";
  for (let i = 2; i < hex.length; i += 2) {
    out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key);
  }
  return out;
}

function deobfuscate(text: string): string {
  return text
    .replace(/\s*[\[\(\{]\s*(?:at|arroba|arobase|@)\s*[\]\)\}]\s*/gi, "@")
    .replace(/\s+(?:arroba|arobase)\s+/gi, "@")
    .replace(/\s*[\[\(\{]\s*(?:dot|punto|point)\s*[\]\)\}]\s*/gi, ".")
    .replace(/([a-z0-9._%+-])\s+at\s+([a-z0-9-]+\s*(?:\[dot\]|\(dot\)|\.)\s*[a-z]{2,})/gi, "$1@$2");
}

const EMAIL_RE = /[a-z0-9][a-z0-9._%+-]{0,63}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,24}/gi;

/** Normalize + validate one raw address; null when rejected. */
export function cleanFoundEmail(raw: string): string | null {
  let e = raw.trim().toLowerCase();
  try {
    e = decodeURIComponent(e);
  } catch {
    // keep as is
  }
  e = e
    .replace(/^mailto:/i, "")
    .split("?")[0]!
    .replace(/^[\s"'<(]+|[\s"'>)\].,;:]+$/g, "");
  // Percent-encoded @ left after decode failures
  e = e.replace(/%40/gi, "@");
  if (RETINA_RE.test(e) || ASSET_EXT_RE.test(e)) return null;
  if (e.length > 254) return null;
  const at = e.indexOf("@");
  if (at <= 0 || e.indexOf("@", at + 1) !== -1) return null;
  const local = e.slice(0, at);
  const domain = e.slice(at + 1).replace(/^www\./, "");
  if (!/^[a-z0-9][a-z0-9._%+-]*$/.test(local)) return null;
  if (local.endsWith(".") || local.includes("..")) return null;
  if (!/^[a-z0-9.-]+\.[a-z]{2,24}$/.test(domain) || domain.includes("..")) return null;
  const tld = domain.slice(domain.lastIndexOf(".") + 1);
  if (!isValidTld(tld)) return null;
  if (ASSET_EXT_RE.test("." + tld)) return null;
  if (PLACEHOLDER_LOCAL_RE.test(local) || NOREPLY_RE.test(local)) return null;
  if (JUNK_DOMAIN_RE.test(domain + ".") || JUNK_DOMAIN_EXACT.has(domain)) return null;
  // Hex-hash locals (sentry DSNs, cache-busted assets)
  if (/^[0-9a-f]{16,}$/.test(local)) return null;
  return `${local}@${domain}`;
}

function stripNonContent(html: string): string {
  return html
    .replace(/<script\b(?![^>]*application\/ld\+json)[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");
}

/** Extract candidate emails from one page. */
export function extractEmailsFromHtml(
  html: string,
  pageUrl: string,
  kind: PageKind,
): EmailCandidate[] {
  const out = new Map<string, EmailCandidate>();
  const add = (raw: string, viaMailto: boolean) => {
    const email = cleanFoundEmail(decodeHtmlEntities(raw));
    if (!email) return;
    const prev = out.get(email);
    if (!prev) out.set(email, { email, page: kind, sourceUrl: pageUrl, viaMailto });
    else if (viaMailto) prev.viaMailto = true;
  };

  // Cloudflare email protection
  for (const m of html.matchAll(/data-cfemail=["']([0-9a-f]+)["']/gi)) {
    const d = decodeCfEmail(m[1]!);
    if (d) add(d, false);
  }
  for (const m of html.matchAll(/\/cdn-cgi\/l\/email-protection#([0-9a-f]+)/gi)) {
    const d = decodeCfEmail(m[1]!);
    if (d) add(d, false);
  }
  // mailto:
  for (const m of html.matchAll(/mailto:([^"'?>\s]+)/gi)) add(m[1]!, true);

  const text = deobfuscate(
    decodeHtmlEntities(
      stripNonContent(html)
        // Keep attribute boundaries apart so "…png" + "alt" never fuses.
        .replace(/<[^>]+>/g, " ")
        .replace(/%40/gi, "@"),
    ),
  );
  for (const m of text.matchAll(EMAIL_RE)) add(m[0], false);
  // Attributes (e.g. JSON-LD "email": "…") survive stripNonContent for ld+json.
  return [...out.values()];
}

const PAGE_RANK: Record<PageKind, number> = { contact: 0, legal: 1, home: 2, other: 3 };

export interface RankedEmail {
  email: string;
  sourceUrl: string;
  page: PageKind;
  tier: number;
}

/**
 * Rank: 0 = generic same-domain inbox, 1 = other same-domain address,
 * 2 = free-mail / other plausible address found on the site's own contact or
 * legal page. Anything else is dropped.
 */
export function rankEmails(cands: EmailCandidate[], website: string): RankedEmail[] {
  const siteHost = hostOfWebsite(website);
  const siteDomain = siteHost ? registrableDomain(siteHost) : null;
  const ranked: RankedEmail[] = [];
  const seen = new Set<string>();
  for (const c of cands) {
    if (seen.has(c.email)) continue;
    seen.add(c.email);
    const domain = c.email.slice(c.email.indexOf("@") + 1);
    const emailDomain = registrableDomain(domain);
    const local = c.email.slice(0, c.email.indexOf("@"));
    const sameDomain = !!siteDomain && emailDomain === siteDomain;
    let tier: number;
    if (sameDomain) {
      tier = GENERIC_LOCALS.includes(local) ? 0 : 1;
    } else if (c.page === "contact" || c.page === "legal") {
      // Off-domain: only on the business's own contact/legal pages, and only
      // consumer inboxes (other companies' domains are usually agencies).
      if (!FREE_MAIL.has(domain)) continue;
      tier = 2;
    } else {
      continue;
    }
    ranked.push({ email: c.email, sourceUrl: c.sourceUrl, page: c.page, tier });
  }
  ranked.sort(
    (a, b) =>
      a.tier - b.tier ||
      PAGE_RANK[a.page] - PAGE_RANK[b.page] ||
      a.email.localeCompare(b.email),
  );
  return ranked;
}
