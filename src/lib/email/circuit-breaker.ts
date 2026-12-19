/**
 * SMTP mailbox circuit breaker. Consecutive transport failures pause the
 * mailbox so a broken inbox cannot keep burning reputation.
 */

export const CIRCUIT_FAILURE_THRESHOLD = 3;
/** Default pause after the threshold (24h). Manual unpause is always available. */
export const CIRCUIT_PAUSE_MS = 24 * 60 * 60 * 1000;

export function mailboxIsPaused(
  m: { pausedUntil?: string | null },
  now: Date = new Date(),
): boolean {
  const raw = m.pausedUntil?.trim();
  if (!raw) return false;
  const t = Date.parse(raw);
  return Number.isFinite(t) && t > now.getTime();
}

export function nextCircuitState(opts: {
  consecutiveErrors: number;
  ok: boolean;
  error?: string | null;
  now?: Date;
}): {
  consecutiveErrors: number;
  pausedUntil: string | null;
  lastError: string | null;
} {
  const now = opts.now ?? new Date();
  if (opts.ok) {
    return { consecutiveErrors: 0, pausedUntil: null, lastError: null };
  }
  const consecutiveErrors = Math.max(0, opts.consecutiveErrors) + 1;
  const lastError = (opts.error ?? "send failed").slice(0, 500);
  const pausedUntil =
    consecutiveErrors >= CIRCUIT_FAILURE_THRESHOLD
      ? new Date(now.getTime() + CIRCUIT_PAUSE_MS).toISOString()
      : null;
  return { consecutiveErrors, pausedUntil, lastError };
}
