/**
 * Workspace agent API keys. Secrets are shown once; D1 stores SHA-256 hashes.
 * `email:send` is opt-in and never implied by `leads:write` or any other scope.
 */
import { newId, nowIso } from "@/lib/id";

export const API_KEY_SCOPES = [
  "leads:read",
  "leads:write",
  "boards:read",
  "boards:write",
  "enrich:run",
  "metrics:read",
  "outreach:write",
  "tasks:write",
  "email:send",
] as const;

export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

/** Alias scopes that must never be minted. `email:send` itself is allowed. */
export const FORBIDDEN_API_SCOPES = ["send", "outreach:send"] as const;

export interface WorkspaceApiKey {
  id: string;
  workspaceId: string;
  name: string;
  prefix: string;
  keyHash: string;
  scopes: ApiKeyScope[];
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface PublicApiKey {
  id: string;
  name: string;
  prefix: string;
  scopes: ApiKeyScope[];
  createdAt: string;
  lastUsedAt: string | null;
}

const SCOPE_SET = new Set<string>(API_KEY_SCOPES);

export function isApiKeyScope(v: unknown): v is ApiKeyScope {
  return typeof v === "string" && SCOPE_SET.has(v);
}

export function parseScopes(raw: unknown): ApiKeyScope[] {
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === "string"
      ? safeJsonArray(raw)
      : [];
  const out: ApiKeyScope[] = [];
  for (const item of list) {
    if (typeof item !== "string") continue;
    const s = item.trim();
    if ((FORBIDDEN_API_SCOPES as readonly string[]).includes(s)) {
      throw new Error("Unknown send scope alias; use email:send");
    }
    if (isApiKeyScope(s) && !out.includes(s)) out.push(s);
  }
  return out;
}

function safeJsonArray(raw: string): unknown[] {
  try {
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export function assertNoSendScope(scopes: readonly string[]): void {
  for (const s of scopes) {
    if ((FORBIDDEN_API_SCOPES as readonly string[]).includes(s)) {
      throw new Error("Unknown send scope alias; use email:send");
    }
  }
}

function toHex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function hashApiKey(secret: string): Promise<string> {
  const data = new TextEncoder().encode(secret);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return toHex(digest);
}

function randomToken(bytes = 24): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function mintApiKey(opts: {
  workspaceId: string;
  name: string;
  scopes: string[];
}): Promise<{ record: WorkspaceApiKey; secret: string }> {
  assertNoSendScope(opts.scopes);
  const scopes = parseScopes(opts.scopes);
  if (scopes.length === 0) {
    throw new Error("Pick at least one scope");
  }
  const secret = `hm_${randomToken(24)}`;
  const record: WorkspaceApiKey = {
    id: newId("apk"),
    workspaceId: opts.workspaceId,
    name: opts.name.trim() || "Agent key",
    prefix: secret.slice(0, 10),
    keyHash: await hashApiKey(secret),
    scopes,
    createdAt: nowIso(),
    lastUsedAt: null,
    revokedAt: null,
  };
  return { record, secret };
}

export function toPublicApiKey(k: WorkspaceApiKey): PublicApiKey {
  return {
    id: k.id,
    name: k.name,
    prefix: k.prefix,
    scopes: k.scopes,
    createdAt: k.createdAt,
    lastUsedAt: k.lastUsedAt,
  };
}

export function keyHasScope(k: WorkspaceApiKey, scope: ApiKeyScope): boolean {
  return !k.revokedAt && k.scopes.includes(scope);
}

/**
 * True when the key has `scope`, or a legacy stand-in.
 * Existing keys minted before boards:write / outreach:write / tasks:write
 * used `leads:write` for those mutations on REST.
 * `email:send` is never implied by another scope.
 */
export function keyHasScopeOrLegacy(
  k: WorkspaceApiKey,
  scope: ApiKeyScope,
  legacy?: ApiKeyScope,
): boolean {
  if (scope === "email:send") return keyHasScope(k, "email:send");
  if (keyHasScope(k, scope)) return true;
  return Boolean(legacy && keyHasScope(k, legacy));
}

/**
 * Route → required scope. REST send routes stay denied for API keys;
 * MCP send tools check `email:send` inside `/api/mcp`.
 */
export function scopeForApiPath(
  pathname: string,
  method: string,
): ApiKeyScope | "deny-send" | null {
  const m = method.toUpperCase();
  if (
    pathname === "/api/send" ||
    pathname.startsWith("/api/send/") ||
    pathname.startsWith("/api/mailboxes") && pathname.endsWith("/test")
  ) {
    return "deny-send";
  }
  if (pathname === "/api/dashboard" || pathname.startsWith("/api/dashboard")) {
    return "metrics:read";
  }
  if (/^\/api\/boards\/[^/]+\/find-emails$/.test(pathname)) {
    return "enrich:run";
  }
  if (pathname === "/api/boards" || pathname.startsWith("/api/boards/")) {
    return m === "GET" ? "boards:read" : "leads:write";
  }
  if (pathname.startsWith("/api/leads")) {
    return m === "GET" ? "leads:read" : "leads:write";
  }
  if (pathname.startsWith("/api/outreach/drain-scheduled")) {
    return "deny-send";
  }
  if (pathname.startsWith("/api/outreach") && m === "GET") {
    return "leads:read";
  }
  if (pathname.startsWith("/api/workspace/api-keys")) {
    return "deny-send";
  }
  // MCP authenticates inside /api/mcp and checks scopes per tool.
  if (pathname === "/api/mcp") {
    return null;
  }
  return null;
}
