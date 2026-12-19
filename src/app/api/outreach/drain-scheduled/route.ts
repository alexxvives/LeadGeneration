import { NextResponse } from "next/server";
import { getD1Binding } from "@/lib/cf";
import { getDb } from "@/lib/db";
import { ensureWave3Schema } from "@/lib/db/ensure-schema";
import { authRequired, env } from "@/lib/config";
import { timingSafeEqualString } from "@/lib/password";
import { getCtx } from "@/lib/request-context";
import { drainScheduledOutreach, type Ctx } from "@/lib/service";
import { isAdminSession } from "@/lib/admin";
import { auth } from "@/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/outreach/drain-scheduled
 * Sends queued first-touch rows whose `scheduled_for` is due.
 * Auth: CRON_DRAIN_TOKEN bearer, or an admin session.
 * Follow-up sequence drafts are skipped — they still need a human Send click.
 */
export async function POST(req: Request) {
  const bearer =
    req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() ?? "";
  const token = env.cronDrainToken();
  const cron = Boolean(bearer && token && timingSafeEqualString(bearer, token));

  try {
    if (cron) {
      const binding = await getD1Binding();
      if (binding) await ensureWave3Schema(binding);
      const root = getDb(binding);
      const workspaces = await root.listWorkspaces();
      const totals = { sent: 0, skipped: 0, errors: 0 };
      for (const ws of workspaces) {
        const db = getDb(binding, ws.id);
        const ctx: Ctx = {
          db,
          workspaceId: ws.id,
          metered: Boolean(binding),
          userId: "cron",
          userEmail: null,
          userName: "cron",
          scopeToWorkspace: (id) => getDb(binding, id),
        };
        const r = await drainScheduledOutreach(ctx, 10);
        totals.sent += r.sent;
        totals.skipped += r.skipped;
        totals.errors += r.errors;
      }
      return NextResponse.json({ ok: true, ...totals });
    }

    if (authRequired()) {
      const session = await auth();
      if (!isAdminSession(session)) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      }
    }
    const ctx = await getCtx();
    const result = await drainScheduledOutreach(ctx, 10);
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Drain failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
