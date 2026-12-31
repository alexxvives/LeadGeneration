import { NextResponse } from "next/server";
import { getCtx } from "@/lib/request-context";
import { findDuplicateLeads } from "@/lib/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function splitList(raw: string | null): string[] {
  if (!raw) return [];
  return raw
    .split(/[,;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const ctx = await getCtx();
  const matches = await findDuplicateLeads(
    ctx,
    {
      company: url.searchParams.get("company"),
      emails: splitList(url.searchParams.get("emails")),
      phones: splitList(url.searchParams.get("phones")),
      website: url.searchParams.get("website"),
    },
    {
      boardId: url.searchParams.get("boardId"),
      excludeId: url.searchParams.get("excludeId"),
    },
  );
  return NextResponse.json({ matches });
}
