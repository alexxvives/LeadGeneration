/**
 * Conservative automatic-open heuristic for Maileroo `opened` events.
 *
 * An open is automatic only with positive evidence:
 * 1. User-agent contains `GoogleImageProxy` (Gmail image proxy).
 * 2. Client IP is in Apple `17.0.0.0/8` (Apple Mail Privacy Protection
 *    prefetch; Apple owns that entire IPv4 block).
 * 3. Open arrives within PREFETCH_WINDOW_MS of deliveredAt, else sentAt
 *    (proxy / prefetch within seconds of delivery).
 *
 * Missing IP and user-agent is NOT automatic unless rule 3 matches.
 * Raw IP / user-agent are stored only when Maileroo includes them.
 */

export const PREFETCH_WINDOW_MS = 10_000;

export type AutomaticOpenReason =
  | "google_image_proxy"
  | "apple_mpp"
  | "prefetch";

export interface OpenClassifyInput {
  ip?: string | null;
  userAgent?: string | null;
  openedAt: string;
  deliveredAt?: string | null;
  sentAt?: string | null;
}

export interface OpenClassifyResult {
  automatic: boolean;
  reason: AutomaticOpenReason | null;
}

function ipv4Octets(ip: string): number[] | null {
  const trimmed = ip.trim();
  const mapped = trimmed.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i);
  const raw = mapped ? mapped[1]! : trimmed;
  const parts = raw.split(".");
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return nums;
}

/** Apple owns 17.0.0.0/8. MPP fetches originate there. */
export function isAppleProxyIp(ip: string | null | undefined): boolean {
  if (!ip?.trim()) return false;
  const octets = ipv4Octets(ip);
  return octets != null && octets[0] === 17;
}

export function isGoogleImageProxyUa(ua: string | null | undefined): boolean {
  if (!ua?.trim()) return false;
  return /GoogleImageProxy/i.test(ua);
}

function ms(iso: string | null | undefined): number | null {
  if (!iso?.trim()) return null;
  const n = Date.parse(iso);
  return Number.isFinite(n) ? n : null;
}

export function classifyOpen(input: OpenClassifyInput): OpenClassifyResult {
  if (isGoogleImageProxyUa(input.userAgent)) {
    return { automatic: true, reason: "google_image_proxy" };
  }
  if (isAppleProxyIp(input.ip)) {
    return { automatic: true, reason: "apple_mpp" };
  }
  const opened = ms(input.openedAt);
  const anchor = ms(input.deliveredAt) ?? ms(input.sentAt);
  if (
    opened != null &&
    anchor != null &&
    opened >= anchor &&
    opened - anchor <= PREFETCH_WINDOW_MS
  ) {
    return { automatic: true, reason: "prefetch" };
  }
  return { automatic: false, reason: null };
}
