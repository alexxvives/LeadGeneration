import { NextResponse } from "next/server";
import { getCtx } from "@/lib/request-context";
import { mailboxErrorResponse } from "@/lib/mailbox-http";
import {
  MailboxInputSchema,
  createMailbox,
  listPool,
} from "@/lib/mailbox-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/mailboxes?profileId= — pool with today's usage (no passwords). */
export async function GET(req: Request) {
  const profileId = new URL(req.url).searchParams.get("profileId")?.trim();
  if (!profileId) {
    return NextResponse.json({ error: "profileId is required" }, { status: 400 });
  }
  try {
    const ctx = await getCtx();
    return NextResponse.json(await listPool(ctx, profileId));
  } catch (err) {
    return mailboxErrorResponse(err);
  }
}

/** POST /api/mailboxes — add a mailbox to a profile's pool. */
export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = MailboxInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid mailbox" },
      { status: 400 },
    );
  }
  try {
    const ctx = await getCtx();
    return NextResponse.json({ mailbox: await createMailbox(ctx, parsed.data) });
  } catch (err) {
    return mailboxErrorResponse(err);
  }
}
