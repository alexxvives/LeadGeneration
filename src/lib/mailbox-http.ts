import { NextResponse } from "next/server";
import { isAuthError, isNotFoundError } from "@/lib/errors";
import { MailboxInputError } from "@/lib/mailbox-service";

/** Shared error mapping for mailbox routes. Never echoes request bodies. */
export function mailboxErrorResponse(err: unknown): NextResponse {
  if (isAuthError(err)) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  if (isNotFoundError(err)) {
    return NextResponse.json({ error: err.message }, { status: 404 });
  }
  if (err instanceof MailboxInputError) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
  throw err;
}
