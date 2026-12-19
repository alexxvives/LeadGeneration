import { NextResponse } from "next/server";
import { getCtx } from "@/lib/request-context";
import { revokeWorkspaceApiKey } from "@/lib/service";
import { isAuthError } from "@/lib/errors";

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  try {
    const ctx = await getCtx();
    const ok = await revokeWorkspaceApiKey(ctx, id);
    if (!ok) return NextResponse.json({ error: "Key not found" }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (e) {
    if (isAuthError(e)) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    return NextResponse.json({ error: "Could not revoke API key" }, { status: 500 });
  }
}
