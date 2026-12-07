import { NextResponse } from "next/server";
import { z } from "zod";
import { getCtx } from "@/lib/request-context";
import { testMailbox } from "@/lib/mailbox-service";
import { mailboxErrorResponse } from "@/lib/mailbox-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Schema = z.object({ to: z.string().min(3).max(254) });

/** POST /api/mailboxes/:id/test — send one test email from this mailbox. */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = Schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "to is required" }, { status: 400 });
  }
  try {
    const ctx = await getCtx();
    const result = await testMailbox(ctx, id, parsed.data.to);
    return NextResponse.json(result, { status: result.ok ? 200 : 400 });
  } catch (err) {
    return mailboxErrorResponse(err);
  }
}
