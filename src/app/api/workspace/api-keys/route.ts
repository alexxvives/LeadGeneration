import { NextResponse } from "next/server";
import { z } from "zod";
import { getCtx } from "@/lib/request-context";
import {
  createWorkspaceApiKey,
  listWorkspaceApiKeys,
} from "@/lib/service";
import { isAuthError } from "@/lib/errors";
import { API_KEY_SCOPES } from "@/lib/api-keys";

const CreateBody = z.object({
  name: z.string().trim().min(1).max(80),
  scopes: z.array(z.string()).min(1).max(16),
});

export async function GET() {
  try {
    const ctx = await getCtx();
    return NextResponse.json({
      keys: await listWorkspaceApiKeys(ctx),
      scopes: API_KEY_SCOPES,
    });
  } catch (e) {
    if (isAuthError(e)) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    return NextResponse.json({ error: "Could not list API keys" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = CreateBody.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }
  if (parsed.data.scopes.some((s) => s === "email:send" || s === "send")) {
    return NextResponse.json(
      { error: "email:send is permanently excluded from API keys" },
      { status: 400 },
    );
  }
  try {
    const ctx = await getCtx();
    const created = await createWorkspaceApiKey(ctx, parsed.data);
    return NextResponse.json(created);
  } catch (e) {
    if (isAuthError(e)) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    const message = e instanceof Error ? e.message : "Could not create API key";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
