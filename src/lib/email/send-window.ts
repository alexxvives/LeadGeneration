/**
 * Madrid business-hours send window + jitter. Used when a human queues a send
 * (`scheduled_for`) so Cron drain can pace delivery without blasting at once.
 */

export const SEND_WINDOW_TZ = "Europe/Madrid";
export const SEND_WINDOW_START_HOUR = 9;
export const SEND_WINDOW_END_HOUR = 18;
/** Inclusive jitter added on top of the window start / now. */
export const SEND_JITTER_MIN_MS = 30_000;
export const SEND_JITTER_MAX_MS = 12 * 60_000;

function madridParts(d: Date): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: number;
} {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: SEND_WINDOW_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(
    fmt.formatToParts(d).map((p) => [p.type, p.value]),
  );
  const weekdayMap: Record<string, number> = {
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
    Sun: 7,
  };
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    weekday: weekdayMap[parts.weekday ?? ""] ?? 1,
  };
}

/** Instant for a Madrid local Y-M-D H:M. */
export function madridLocalToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): Date {
  // Guess UTC, then correct by the zone offset at that instant.
  const guess = new Date(Date.UTC(year, month - 1, day, hour, minute, 0));
  const p = madridParts(guess);
  const wanted = Date.UTC(year, month - 1, day, hour, minute, 0);
  const got = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, 0);
  return new Date(guess.getTime() + (wanted - got));
}

export function isMadridBusinessHours(d: Date = new Date()): boolean {
  const p = madridParts(d);
  if (p.weekday >= 6) return false;
  if (p.hour < SEND_WINDOW_START_HOUR) return false;
  if (p.hour > SEND_WINDOW_END_HOUR) return false;
  if (p.hour === SEND_WINDOW_END_HOUR && p.minute > 0) return false;
  return true;
}

function nextWeekdayMorning(from: Date): Date {
  const p = madridParts(from);
  let y = p.year;
  let m = p.month;
  let d = p.day;
  // If already past today's window or weekend, roll forward.
  const afterWindow =
    p.weekday >= 6 ||
    p.hour > SEND_WINDOW_END_HOUR ||
    (p.hour === SEND_WINDOW_END_HOUR && p.minute > 0);
  if (afterWindow || p.hour >= SEND_WINDOW_END_HOUR) {
    const next = new Date(Date.UTC(y, m - 1, d + 1));
    y = next.getUTCFullYear();
    m = next.getUTCMonth() + 1;
    d = next.getUTCDate();
  }
  for (let i = 0; i < 8; i++) {
    const candidate = madridLocalToUtc(y, m, d, SEND_WINDOW_START_HOUR, 0);
    const wd = madridParts(candidate).weekday;
    if (wd <= 5) return candidate;
    const n = new Date(Date.UTC(y, m - 1, d + 1));
    y = n.getUTCFullYear();
    m = n.getUTCMonth() + 1;
    d = n.getUTCDate();
  }
  return madridLocalToUtc(y, m, d, SEND_WINDOW_START_HOUR, 0);
}

export function jitterMs(
  rng: () => number = Math.random,
  min = SEND_JITTER_MIN_MS,
  max = SEND_JITTER_MAX_MS,
): number {
  const span = Math.max(0, max - min);
  return min + Math.floor(rng() * (span + 1));
}

/**
 * Next send instant: now+jitter when inside the Madrid window, otherwise the
 * next weekday 09:00 Madrid plus jitter.
 */
export function nextScheduledSendAt(
  now: Date = new Date(),
  rng: () => number = Math.random,
): Date {
  const jitter = jitterMs(rng);
  if (isMadridBusinessHours(now)) {
    return new Date(now.getTime() + jitter);
  }
  const open = nextWeekdayMorning(now);
  return new Date(open.getTime() + jitter);
}

export function isDue(scheduledFor: string | null | undefined, now = new Date()): boolean {
  if (!scheduledFor) return false;
  const t = Date.parse(scheduledFor);
  return Number.isFinite(t) && t <= now.getTime();
}
