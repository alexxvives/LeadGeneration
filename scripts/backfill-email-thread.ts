/**
 * One-shot email-thread backfill.
 *
 * Fills empty last-email fields, or refreshes summaries Hermes wrote earlier.
 * Does not overwrite a manual summary or a custom thread URL.
 *
 * Local demo:
 *   node --experimental-strip-types scripts/backfill-email-thread.ts
 *
 * After merge, production runs the same idempotent backfill on the first
 * authenticated request (`getCtx`) and on MCP auth. Do not run this against
 * production until that deploy. To run it once by hand after deploy, call the
 * studio or an MCP tool so `backfillLeadEmailThreads` executes.
 */
import { getDb, LOCAL_WORKSPACE_ID } from "../src/lib/db";
import { backfillLeadEmailThreads } from "../src/lib/email-thread";
import { env } from "../src/lib/config";

const updated = await backfillLeadEmailThreads(
  getDb(undefined, LOCAL_WORKSPACE_ID),
  LOCAL_WORKSPACE_ID,
  env.appUrl(),
);
console.log(`Updated ${updated} lead${updated === 1 ? "" : "s"}.`);
