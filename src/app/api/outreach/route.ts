import { NextResponse } from "next/server";
import { z } from "zod";
import { getCtx } from "@/lib/request-context";
import { draftOutreach } from "@/lib/service";
import { isAuthError } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DraftSchema = z.object({
  leadId: z.string().min(1),
  signOff: z.string().max(2000).optional(),
  offerNotes: z.string().max(12000).optional(),
  subjectTemplate: z.string().max(300).optional(),
  staticBody: z.boolean().optional(),
  aiPersonalize: z.boolean().optional(),
  forceLang: z.enum(["en", "es", "fr", "it", "de", "pt", "pl"]).optional(),
});

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = DraftSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "leadId is required" }, { status: 400 });
  }

  try {
    const ctx = await getCtx();
    // Client pitch is forwarded for boards with no linked profile (fallback).
    // draftOutreach prefers the lead's board-linked profile over these
    // overrides, so a stale "active" profile cannot leak onto the wrong board.
    const outreach = await draftOutreach(ctx, parsed.data.leadId, {
      signOff: parsed.data.signOff,
      ...(typeof parsed.data.offerNotes === "string"
        ? { offerNotes: parsed.data.offerNotes }
        : {}),
      subjectTemplate: parsed.data.subjectTemplate,
      staticBody: parsed.data.staticBody,
      aiPersonalize: parsed.data.aiPersonalize,
      forceLang: parsed.data.forceLang,
    });
    if (!outreach) return NextResponse.json({ error: "Lead not found" }, { status: 404 });
    return NextResponse.json({ outreach }, { status: 201 });
  } catch (err) {
    if (isAuthError(err)) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
}
