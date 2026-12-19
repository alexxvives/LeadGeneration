/**
 * Redirect-safe SSRF guard for the email finder. Every hop (including each
 * redirect target) is re-checked: http(s) only, no credentials, default ports
 * only, no localhost / private / link-local / reserved IPv4 or IPv6 literals.
 * DNS names are resolved by Cloudflare's fetch, which cannot reach private
 * networks from the Workers edge.
 */

const MAX_REDIRECTS = 3;

const BLOCKED_HOST_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".localdomain",
  ".home.arpa",
  ".lan",
];

export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeUrlError";
  }
}

function ipv4Parts(host: string): number[] | null {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  return parts.every((p) => p <= 255) ? parts : null;
}

function isPrivateIpv4(p: number[]): boolean {
  const [a, b, c] = p as [number, number, number, number];
  return (
    a === 0 || // "this" network
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // CGNAT
    (a === 169 && b === 254) || // link-local / cloud metadata
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224 // multicast + reserved
  );
}

/** Expand an IPv6 literal (no brackets) into 8 hextets, or null. */
function ipv6Hextets(host: string): number[] | null {
  if (!host.includes(":")) return null;
  let h = host;
  // Trailing dotted IPv4 (::ffff:127.0.0.1)
  const v4 = h.match(/(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
  if (v4) {
    const p = ipv4Parts(v4[1]!);
    if (!p) return null;
    h =
      h.slice(0, -v4[1]!.length) +
      ((p[0]! << 8) | p[1]!).toString(16) +
      ":" +
      ((p[2]! << 8) | p[3]!).toString(16);
  }
  const halves = h.split("::");
  if (halves.length > 2) return null;
  const parse = (s: string) =>
    s === "" ? [] : s.split(":").map((x) => (/^[0-9a-f]{1,4}$/.test(x) ? parseInt(x, 16) : NaN));
  const left = parse(halves[0]!);
  const right = halves.length === 2 ? parse(halves[1]!) : [];
  if ([...left, ...right].some((n) => Number.isNaN(n))) return null;
  if (halves.length === 1) return left.length === 8 ? left : null;
  const fill = 8 - left.length - right.length;
  if (fill < 1) return null;
  return [...left, ...Array<number>(fill).fill(0), ...right];
}

function isPrivateIpv6(h: number[]): boolean {
  const [a, b] = h as number[];
  const allZeroPrefix = h.slice(0, 5).every((x) => x === 0);
  if (h.every((x) => x === 0)) return true; // ::
  if (allZeroPrefix && h[5] === 0 && h[6] === 0 && h[7] === 1) return true; // ::1
  // IPv4-mapped (::ffff:a.b.c.d) and IPv4-compatible
  if (allZeroPrefix && (h[5] === 0xffff || h[5] === 0)) {
    return isPrivateIpv4([h[6]! >> 8, h[6]! & 0xff, h[7]! >> 8, h[7]! & 0xff]);
  }
  if ((a! & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((a! & 0xffc0) === 0xfe80) return true; // fe80::/10 link local
  if ((a! & 0xff00) === 0xff00) return true; // multicast
  if (a === 0x2001 && b === 0xdb8) return true; // documentation
  if (a === 0x64 && b === 0xff9b) {
    // NAT64 well-known prefix 64:ff9b::/96
    return isPrivateIpv4([h[6]! >> 8, h[6]! & 0xff, h[7]! >> 8, h[7]! & 0xff]);
  }
  return false;
}

/** Parse + validate a URL for outbound fetching. Throws UnsafeUrlError. */
export function assertSafeFetchUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UnsafeUrlError("Invalid URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new UnsafeUrlError("Only http(s) URLs are allowed");
  }
  if (url.username || url.password) {
    throw new UnsafeUrlError("URLs with credentials are not allowed");
  }
  if (url.port && url.port !== "80" && url.port !== "443") {
    throw new UnsafeUrlError("Non-standard ports are not allowed");
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  const bare = host.replace(/^\[|\]$/g, "");
  if (!bare || bare === "localhost") throw new UnsafeUrlError("Localhost is not allowed");
  if (BLOCKED_HOST_SUFFIXES.some((s) => bare.endsWith(s))) {
    throw new UnsafeUrlError("Local hostnames are not allowed");
  }
  const v4 = ipv4Parts(bare);
  if (v4) {
    if (isPrivateIpv4(v4)) throw new UnsafeUrlError("Private network URLs are not allowed");
    return url;
  }
  // Decimal / hex / octal IPv4 tricks (http://2130706433, http://0x7f000001)
  if (/^(0x[0-9a-f]+|\d+)$/.test(bare)) {
    throw new UnsafeUrlError("Numeric host literals are not allowed");
  }
  const v6 = ipv6Hextets(bare);
  if (v6) {
    if (isPrivateIpv6(v6)) throw new UnsafeUrlError("Private network URLs are not allowed");
    return url;
  }
  if (!bare.includes(".")) throw new UnsafeUrlError("Single-label hostnames are not allowed");
  return url;
}

export interface SafeFetchResult {
  ok: boolean;
  status: number;
  /** Final URL after redirects. */
  url: string;
  body: string;
  contentType: string;
}

export interface SafeFetchOptions {
  timeoutMs?: number;
  maxBytes?: number;
  userAgent?: string;
  fetchImpl?: typeof fetch;
  /** Allow sitemap XML in addition to HTML. */
  acceptXml?: boolean;
}

export const FINDER_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

async function readCapped(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        total += value.byteLength;
      }
    }
  } finally {
    reader.cancel().catch(() => undefined);
  }
  const buf = new Uint8Array(Math.min(total, maxBytes));
  let off = 0;
  for (const c of chunks) {
    const take = Math.min(c.byteLength, buf.length - off);
    buf.set(c.subarray(0, take), off);
    off += take;
    if (off >= buf.length) break;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(buf);
}

/**
 * GET a public page, following up to 3 redirects manually and validating each
 * hop. Returns null when the URL is unsafe or the request fails/times out.
 */
export async function safeFetchHtml(
  raw: string,
  opts: SafeFetchOptions = {},
): Promise<SafeFetchResult | null> {
  const timeoutMs = opts.timeoutMs ?? 6000;
  const maxBytes = opts.maxBytes ?? 700_000;
  const doFetch = opts.fetchImpl ?? fetch;
  let current: URL;
  try {
    current = assertSafeFetchUrl(raw);
  } catch {
    return null;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const res = await doFetch(current.toString(), {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          "User-Agent": opts.userAgent ?? FINDER_USER_AGENT,
          Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5",
          "Accept-Language": "es-ES,es;q=0.9,en;q=0.8,fr;q=0.7",
        },
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        res.body?.cancel().catch(() => undefined);
        if (!loc || hop === MAX_REDIRECTS) return null;
        try {
          current = assertSafeFetchUrl(new URL(loc, current).toString());
        } catch {
          return null;
        }
        continue;
      }
      const contentType = res.headers.get("content-type") ?? "";
      if (!res.ok) {
        res.body?.cancel().catch(() => undefined);
        return { ok: false, status: res.status, url: current.toString(), body: "", contentType };
      }
      const allowedType = opts.acceptXml
        ? /text\/html|application\/xhtml|text\/plain|xml|text\/xml/i
        : /text\/html|application\/xhtml|text\/plain/i;
      if (contentType && !allowedType.test(contentType)) {
        res.body?.cancel().catch(() => undefined);
        return { ok: false, status: res.status, url: current.toString(), body: "", contentType };
      }
      const body = await readCapped(res, maxBytes);
      return { ok: true, status: res.status, url: current.toString(), body, contentType };
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
