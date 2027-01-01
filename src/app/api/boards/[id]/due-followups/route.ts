import { NextResponse } from "next/server";
import { getCtx } from "@/lib/request-context";
import { listDueFollowUps } from "@/lib/service";
import { isNotFoundError } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  try {
    const ctx = await getCtx();
    const followUps = await listDueFollowUps(ctx, id);
    return NextResponse.json({ followUps });
  } catch (err) {
    if (isNotFoundError(err)) {
      return NextResponse.json({ error: err.message }, { status: 404 });
    }
    const message =
      err instanceof Error ? err.message : "Failed to list follow-ups";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
