/**
 * Lightweight MX lookup via Cloudflare DNS-over-HTTPS. Used to skip crawls of
 * domains that cannot receive mail. Fail-open on network errors so a DoH blip
 * does not hide real leads.
 */

export const DOH_MX_ENDPOINT = "https://cloudflare-dns.com/dns-query";

export type MxLookupResult =
  | { ok: true; hasMx: boolean; records: string[] }
  | { ok: false; error: string };

interface DohAnswer {
  name?: string;
  type?: number;
  data?: string;
}

interface DohResponse {
  Status?: number;
  Answer?: DohAnswer[];
}

const MX_TYPE = 15;

export function domainFromWebsite(website: string): string | null {
  const raw = website.trim();
  if (!raw) return null;
  try {
    const host = new URL(
      /^https?:\/\//i.test(raw) ? raw : `https://${raw}`,
    ).hostname.replace(/^www\./i, "");
    return host.toLowerCase() || null;
  } catch {
    return (
      raw
        .replace(/^https?:\/\//i, "")
        .replace(/^www\./i, "")
        .split("/")[0]
        ?.toLowerCase() || null
    );
  }
}

export async function lookupMx(
  domain: string,
  opts?: { fetchImpl?: typeof fetch; timeoutMs?: number },
): Promise<MxLookupResult> {
  const host = domain.trim().toLowerCase().replace(/\.$/, "");
  if (!host || host.includes("/") || host.includes(" ")) {
    return { ok: false, error: "invalid domain" };
  }
  const timeoutMs = opts?.timeoutMs ?? 4000;
  const doFetch = opts?.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const url = `${DOH_MX_ENDPOINT}?name=${encodeURIComponent(host)}&type=MX`;
    const res = await doFetch(url, {
      method: "GET",
      signal: controller.signal,
      headers: { Accept: "application/dns-json" },
    });
    if (!res.ok) return { ok: false, error: `doh ${res.status}` };
    const body = (await res.json()) as DohResponse;
    // NXDOMAIN (3) or no MX answers → no mail exchanger.
    if (body.Status === 3) return { ok: true, hasMx: false, records: [] };
    const records = (body.Answer ?? [])
      .filter((a) => a.type === MX_TYPE && typeof a.data === "string")
      .map((a) => a.data!.trim())
      .filter(Boolean);
    return { ok: true, hasMx: records.length > 0, records };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "doh failed",
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * True when the domain is known to have no MX. Unknown / DoH failure → false
 * (fail-open: still crawl).
 */
export async function domainHasNoMx(
  website: string,
  opts?: { fetchImpl?: typeof fetch; timeoutMs?: number },
): Promise<boolean> {
  const domain = domainFromWebsite(website);
  if (!domain) return false;
  const result = await lookupMx(domain, opts);
  return result.ok && !result.hasMx;
}
