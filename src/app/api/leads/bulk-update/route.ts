import { NextResponse } from "next/server";
import { z } from "zod";
import { getCtx } from "@/lib/request-context";
import { bulkUpdateLeads } from "@/lib/service";
import { isAuthError } from "@/lib/errors";

const Body = z.object({
  ids: z.array(z.string().min(1)).min(1).max(500),
  crmStage: z
    .enum(["new", "contacted", "in_conversation", "closed", "not_interested"])
    .optional(),
  companyType: z.string().max(120).nullable().optional(),
  addTags: z.array(z.string().min(1).max(40)).max(20).optional(),
  removeTags: z.array(z.string().min(1).max(40)).max(20).optional(),
  redraft: z.boolean().optional(),
});

export async function POST(req: Request) {
  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = Body.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid body", details: parsed.error.flatten() },
      { status: 400 },
    );
  }
  try {
    const ctx = await getCtx();
    const result = await bulkUpdateLeads(ctx, parsed.data);
    return NextResponse.json(result);
  } catch (e) {
    if (isAuthError(e)) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    const message = e instanceof Error ? e.message : "Bulk update failed";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
