import { NextResponse } from "next/server";
import { getCtx } from "@/lib/request-context";
import { markLeadNotesSeen } from "@/lib/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Mark this lead's notes seen for the current user. */
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const ctx = await getCtx();
  const lead = await markLeadNotesSeen(ctx, id);
  if (!lead) return NextResponse.json({ error: "Lead not found" }, { status: 404 });
  return NextResponse.json({ lead });
}
