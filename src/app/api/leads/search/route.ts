import { NextResponse } from "next/server";
import { getCtx } from "@/lib/request-context";
import { searchLeads } from "@/lib/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const q = (url.searchParams.get("q") ?? "").trim();
  if (!q) return NextResponse.json({ results: [] });
  const limitRaw = Number(url.searchParams.get("limit") ?? "20");
  const limit = Number.isFinite(limitRaw)
    ? Math.min(50, Math.max(1, Math.floor(limitRaw)))
    : 20;
  const ctx = await getCtx();
  const results = await searchLeads(ctx, q, {
    boardId: url.searchParams.get("boardId"),
    limit,
  });
  return NextResponse.json({ results });
}
