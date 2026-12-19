import { NextResponse } from "next/server";
import { getD1Binding } from "@/lib/cf";
import { getDb } from "@/lib/db";
import { AuthError, isAuthError } from "@/lib/errors";
import { timingSafeEqualString } from "@/lib/password";
import { getCtx } from "@/lib/request-context";
import { resolveBoardAccess, type Ctx } from "@/lib/service";
import { MAX_BATCH, runFindEmailsBatch } from "@/lib/email-finder/batch";
import { env } from "@/lib/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/boards/:id/find-emails?limit=N
 * "Buscar emails": one bounded batch (≤ 40 leads) of the non-AI email finder.
 * Auth: signed-in session with access to the board, OR a routine token
 * (`Authorization: Bearer <EMAIL_FINDER_TOKEN>`). Never sends email.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: boardId } = await params;
  const url = new URL(req.url);
  const limitParam = url.searchParams.get("limit");
  const limit = limitParam ? Number.parseInt(limitParam, 10) : undefined;
  if (limit !== undefined && (!Number.isFinite(limit) || limit < 1 || limit > MAX_BATCH)) {
    return NextResponse.json({ error: `limit must be 1–${MAX_BATCH}` }, { status: 400 });
  }

  const bearer = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() ?? "";
  const routineToken = env.emailFinderToken();
  const routine = !!bearer && !!routineToken && timingSafeEqualString(bearer, routineToken);
  if (bearer && !routine) {
    return NextResponse.json({ error: "Invalid token" }, { status: 401 });
  }

  try {
    let ctx: Ctx;
    let boardDb;
    if (routine) {
      const binding = await getD1Binding();
      if (!binding) {
        return NextResponse.json({ error: "Database unavailable" }, { status: 503 });
      }
      const board = await binding
        .prepare(`SELECT workspace_id FROM boards WHERE id = ?`)
        .bind(boardId)
        .first<{ workspace_id: string }>();
      if (!board) return NextResponse.json({ error: "Board not found" }, { status: 404 });
      const scopedWs = env.emailFinderWorkspaceId();
      if (scopedWs && board.workspace_id !== scopedWs) {
        return NextResponse.json({ error: "Board not found" }, { status: 404 });
      }
      const db = getDb(binding, board.workspace_id);
      boardDb = db;
      ctx = {
        db,
        workspaceId: board.workspace_id,
        metered: false,
        userId: null,
        userEmail: null,
        userName: "routine",
        scopeToWorkspace: (ws) => getDb(binding, ws),
      };
    } else {
      ctx = await getCtx();
      const access = await resolveBoardAccess(ctx, boardId);
      if (!access) return NextResponse.json({ error: "Board not found" }, { status: 404 });
      if (access.access !== "owner" && access.access !== "editor") {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      boardDb = access.db;
      ctx = { ...ctx, db: access.db, workspaceId: access.board.workspaceId };
    }

    const counts = await runFindEmailsBatch(ctx, boardDb, boardId, limit);
    return NextResponse.json({
      ok: true,
      boardId,
      mode: routine ? "routine" : "session",
      ...counts,
    });
  } catch (err) {
    if (isAuthError(err)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: (err as AuthError).status });
    }
    console.error("[find-emails] batch failed", err);
    return NextResponse.json({ error: "Email finder failed" }, { status: 500 });
  }
}
