import {
  hashApiKey,
  type WorkspaceApiKey,
} from "@/lib/api-keys";
import type { Ctx } from "@/lib/service";
import type { McpAuthContext, McpRuntime } from "./types";

export class McpAuthError extends Error {
  readonly status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.name = "McpAuthError";
    this.status = status;
  }
}

export function readBearer(authorization: string | null): string {
  const raw = authorization?.trim() ?? "";
  const m = raw.match(/^Bearer\s+(\S+)/i);
  return m?.[1]?.trim() ?? "";
}

export async function authenticateMcpRequest(
  req: Request,
  runtime: McpRuntime,
): Promise<McpAuthContext> {
  const secret = readBearer(req.headers.get("authorization"));
  if (!secret.startsWith("hm_")) {
    throw new McpAuthError("Missing or invalid API key");
  }
  if (runtime.ensureSchema) {
    await runtime.ensureSchema().catch(() => undefined);
  }
  const found = await runtime.lookupDb.findApiKeyByHash(await hashApiKey(secret));
  if (!found || found.revokedAt) {
    throw new McpAuthError("Missing or invalid API key");
  }
  await runtime.lookupDb
    .touchApiKey(found.id, new Date().toISOString())
    .catch(() => undefined);
  const ctx = ctxForKey(found, runtime);
  const { backfillLeadEmailThreads } = await import("@/lib/email-thread");
  const { env } = await import("@/lib/config");
  await backfillLeadEmailThreads(ctx.db, ctx.workspaceId, env.appUrl()).catch(
    () => undefined,
  );
  const { backfillContactedSteps } = await import("@/lib/service");
  await backfillContactedSteps(ctx.db, ctx.workspaceId).catch(() => undefined);
  return { key: found, ctx };
}

function ctxForKey(key: WorkspaceApiKey, runtime: McpRuntime): Ctx {
  const db = runtime.dbForWorkspace(key.workspaceId);
  return {
    db,
    workspaceId: key.workspaceId,
    metered: runtime.metered,
    userId: `apikey_${key.id}`,
    userEmail: null,
    userName: key.name,
    allowApiKeySend: key.scopes.includes("email:send"),
    // MCP stays inside the key workspace — never hop to a shared board tenant.
    scopeToWorkspace: (workspaceId: string) =>
      workspaceId === key.workspaceId
        ? db
        : runtime.dbForWorkspace(key.workspaceId),
  };
}
