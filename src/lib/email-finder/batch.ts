/**
 * Board batch for "Buscar emails": picks New leads with a website, no email
 * and no recent finder marker, crawls them (bounded concurrency), stores the
 * best email(s) + marker, and drafts outreach through the existing draft path.
 * Never sends.
 */

import { getD1Binding } from "@/lib/cf";
import type { D1Database } from "@/lib/db/d1-store";
import { nowIso } from "@/lib/id";
import { draftOutreach, type Ctx } from "@/lib/service";
import type { LeadRepository } from "@/lib/db";
import type { FollowUp } from "@/lib/types";
import { crawlForEmails } from "./crawl";
import { isSkippedWebsiteHost } from "./extract";

export const EMAIL_FINDER_FIELD = "__email_finder";
export const RETRY_AFTER_DAYS = 30;
export const DEFAULT_BATCH = 25;
export const MAX_BATCH = 40;
const CONCURRENCY = 5;

export type FinderStatus =
  | "found"
  | "no_email"
  | "skipped_social"
  | "skipped_prior_send"
  | "unreachable"
  | "no_mx";

export interface FinderMarker {
  status: FinderStatus;
  at: string;
  source: string | null;
}

export interface FinderCounts {
  scanned: number;
  found: number;
  drafted: number;
  no_email: number;
  skipped: number;
  errors: number;
  /** Eligible leads left on the board after this batch. */
  remaining: number;
}

interface CandidateRow {
  id: string;
  website: string | null;
  custom_fields: string | null;
  prior_send: number;
}

const ELIGIBLE_WHERE = `
  l.board_id = ?1
  AND l.crm_stage = 'new'
  AND l.website IS NOT NULL AND trim(l.website) <> ''
  AND (l.emails IS NULL OR trim(l.emails) IN ('', '[]', '[""]'))
  AND (
    json_extract(CASE WHEN json_valid(l.custom_fields) THEN l.custom_fields ELSE '{}' END, '$."__email_finder"') IS NULL
    OR COALESCE(
      json_extract(
        json_extract(CASE WHEN json_valid(l.custom_fields) THEN l.custom_fields ELSE '{}' END, '$."__email_finder"'),
        '$.at'
      ), ''
    ) < ?2
  )`;

const PRIOR_SEND_SQL = `(
  EXISTS (SELECT 1 FROM outreach o WHERE o.lead_id = l.id AND o.status IN ('sent', 'sending'))
  OR EXISTS (
    SELECT 1 FROM json_each(CASE WHEN json_valid(l.follow_ups) THEN l.follow_ups ELSE '[]' END) j
    WHERE lower(trim(COALESCE(json_extract(j.value, '$.note'), ''))) LIKE 'email sent%'
  )
)`;

function retryCutoffIso(now = Date.now()): string {
  return new Date(now - RETRY_AFTER_DAYS * 86_400_000).toISOString();
}

export function parseMarker(customFields: Record<string, string>): FinderMarker | null {
  const raw = customFields[EMAIL_FINDER_FIELD];
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<FinderMarker>;
    if (!v || typeof v.at !== "string" || typeof v.status !== "string") return null;
    return { status: v.status as FinderStatus, at: v.at, source: v.source ?? null };
  } catch {
    return null;
  }
}

export function markerIsRecent(m: FinderMarker | null, now = Date.now()): boolean {
  if (!m) return false;
  const t = Date.parse(m.at);
  return Number.isFinite(t) && now - t < RETRY_AFTER_DAYS * 86_400_000;
}

function hasEmailSentNote(followUps: FollowUp[] | undefined): boolean {
  return (followUps ?? []).some((f) => /^email sent\b/i.test((f.note ?? "").trim()));
}

async function loadCandidatesD1(
  db: D1Database,
  boardId: string,
  limit: number,
): Promise<{ rows: CandidateRow[]; remaining: number }> {
  const cutoff = retryCutoffIso();
  const [list, count] = await db.batch<CandidateRow & { n?: number }>([
    db
      .prepare(
        `SELECT l.id, l.website, l.custom_fields, ${PRIOR_SEND_SQL} AS prior_send
         FROM leads l WHERE ${ELIGIBLE_WHERE}
         ORDER BY prior_send ASC, l.created_at ASC, l.id ASC
         LIMIT ?3`,
      )
      .bind(boardId, cutoff, limit),
    db
      .prepare(`SELECT COUNT(*) AS n FROM leads l WHERE ${ELIGIBLE_WHERE}`)
      .bind(boardId, cutoff),
  ]);
  return {
    rows: (list?.results ?? []) as CandidateRow[],
    remaining: Number((count?.results?.[0] as { n?: number } | undefined)?.n ?? 0),
  };
}

/** Demo / JSON-store fallback (local dev only). */
async function loadCandidatesRepo(
  repo: LeadRepository,
  boardId: string,
  limit: number,
): Promise<{ rows: CandidateRow[]; remaining: number }> {
  const leads = await repo.listLeads({ boardId });
  const eligible = [];
  for (const l of leads) {
    if (l.crmStage !== "new") continue;
    if (!l.website?.trim()) continue;
    if (l.emails.some((e) => e.trim())) continue;
    if (markerIsRecent(parseMarker(l.customFields ?? {}))) continue;
    const outreach = await repo.getOutreachByLead(l.id);
    const prior =
      outreach?.status === "sent" ||
      outreach?.status === "sending" ||
      hasEmailSentNote(l.followUps);
    eligible.push({
      id: l.id,
      website: l.website,
      custom_fields: JSON.stringify(l.customFields ?? {}),
      prior_send: prior ? 1 : 0,
    });
  }
  eligible.sort((a, b) => a.prior_send - b.prior_send);
  return { rows: eligible.slice(0, limit), remaining: eligible.length };
}

async function mapPool<T>(items: T[], n: number, fn: (t: T) => Promise<void>) {
  let i = 0;
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) {
      const item = items[i++]!;
      await fn(item);
    }
  });
  await Promise.all(workers);
}

async function writeMarker(
  repo: LeadRepository,
  leadId: string,
  marker: FinderMarker,
  emails?: string[],
): Promise<boolean> {
  const lead = await repo.getLead(leadId);
  if (!lead) return false;
  // Someone added an email meanwhile — don't overwrite it.
  if (emails && lead.emails.some((e) => e.trim())) return false;
  const expected = lead.version ?? 0;
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = attempt === 0 ? lead : await repo.getLead(leadId);
    if (!current) return false;
    if (emails && current.emails.some((e) => e.trim())) return false;
    const nextFields = {
      ...(current.customFields ?? {}),
      [EMAIL_FINDER_FIELD]: JSON.stringify(marker),
    };
    const nextPatch = emails ? { emails, customFields: nextFields } : { customFields: nextFields };
    const saved = await repo.updateLeadIfVersion(
      leadId,
      nextPatch,
      current.version ?? expected,
    );
    if (saved === false) continue;
    return Boolean(saved);
  }
  return false;
}

export async function runFindEmailsBatch(
  ctx: Ctx,
  boardDb: LeadRepository,
  boardId: string,
  limitRaw: number | undefined,
): Promise<FinderCounts> {
  const limit = Math.max(1, Math.min(MAX_BATCH, Math.floor(limitRaw || DEFAULT_BATCH)));
  const d1 = await getD1Binding();
  // D1 path only when the board lives in the caller's scope or a shared one;
  // the board id itself scopes rows (board → workspace checked by caller).
  const { rows, remaining } = d1
    ? await loadCandidatesD1(d1, boardId, limit)
    : await loadCandidatesRepo(boardDb, boardId, limit);

  const counts: FinderCounts = {
    scanned: 0,
    found: 0,
    drafted: 0,
    no_email: 0,
    skipped: 0,
    errors: 0,
    remaining,
  };

  await mapPool(rows, CONCURRENCY, async (row) => {
    counts.scanned++;
    const at = nowIso();
    try {
      if (row.prior_send) {
        await writeMarker(boardDb, row.id, { status: "skipped_prior_send", at, source: null });
        counts.skipped++;
        return;
      }
      const website = row.website ?? "";
      if (isSkippedWebsiteHost(website)) {
        await writeMarker(boardDb, row.id, { status: "skipped_social", at, source: website });
        counts.skipped++;
        return;
      }
      const crawl = await crawlForEmails(website);
      if (crawl.status !== "found") {
        await writeMarker(boardDb, row.id, {
          status: crawl.status,
          at,
          source: website,
        });
        if (crawl.status === "skipped_social" || crawl.status === "no_mx") {
          counts.skipped++;
        } else counts.no_email++;
        return;
      }
      const best = crawl.ranked[0]!;
      const emails = crawl.ranked.slice(0, 3).map((r) => r.email);
      const wrote = await writeMarker(
        boardDb,
        row.id,
        { status: "found", at, source: best.sourceUrl },
        emails,
      );
      if (!wrote) return;
      counts.found++;
      try {
        const scopedCtx: Ctx = { ...ctx, db: boardDb };
        const outreach = await draftOutreach(scopedCtx, row.id);
        if (outreach && outreach.status !== "sent" && outreach.status !== "sending") {
          if (!outreach.toEmail?.trim()) {
            await boardDb.updateOutreach(outreach.id, { toEmail: emails[0]!, updatedAt: nowIso() });
          }
          counts.drafted++;
        }
      } catch (err) {
        console.error("[find-emails] draft failed", row.id, err);
      }
    } catch (err) {
      console.error("[find-emails] lead failed", row.id, err);
      counts.errors++;
      // Mark so a persistently failing lead doesn't block the loop.
      await writeMarker(boardDb, row.id, { status: "unreachable", at, source: row.website }).catch(
        () => undefined,
      );
    }
  });

  // Every processed lead gets a marker (errors too), so all scanned drop out.
  counts.remaining = Math.max(0, remaining - counts.scanned);
  return counts;
}
