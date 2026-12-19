import { NextResponse } from "next/server";
import { getCtx } from "@/lib/request-context";
import {
  MailboxInputSchema,
  removeMailbox,
  unpauseMailbox,
  updateMailbox,
} from "@/lib/mailbox-service";
import { mailboxErrorResponse } from "@/lib/mailbox-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PatchSchema = MailboxInputSchema.omit({ profileId: true }).partial();

/** POST /api/mailboxes/:id — unpause after the circuit breaker tripped. */
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  try {
    const ctx = await getCtx();
    return NextResponse.json({ mailbox: await unpauseMailbox(ctx, id) });
  } catch (err) {
    return mailboxErrorResponse(err);
  }
}

/** PATCH /api/mailboxes/:id — edit; empty/omitted password keeps the stored one. */
export async function PATCH(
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
  const parsed = PatchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid mailbox" },
      { status: 400 },
    );
  }
  try {
    const ctx = await getCtx();
    return NextResponse.json({ mailbox: await updateMailbox(ctx, id, parsed.data) });
  } catch (err) {
    return mailboxErrorResponse(err);
  }
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  try {
    const ctx = await getCtx();
    await removeMailbox(ctx, id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return mailboxErrorResponse(err);
  }
}
