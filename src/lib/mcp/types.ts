import type { ApiKeyScope, WorkspaceApiKey } from "@/lib/api-keys";
import type { LeadRepository } from "@/lib/db";
import type { Ctx } from "@/lib/service";

export const MCP_PROTOCOL_VERSIONS = ["2025-03-26", "2024-11-05"] as const;
export type McpProtocolVersion = (typeof MCP_PROTOCOL_VERSIONS)[number];

export const MCP_SERVER_INFO = {
  name: "hermes-mcp",
  version: "1.0.0",
} as const;

export interface JsonRpcRequest {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: unknown;
}

export interface JsonRpcSuccess {
  jsonrpc: "2.0";
  id: string | number | null;
  result: unknown;
}

export interface JsonRpcError {
  jsonrpc: "2.0";
  id: string | number | null;
  error: { code: number; message: string; data?: unknown };
}

export type JsonRpcResponse = JsonRpcSuccess | JsonRpcError;

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpToolResult {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
}

export interface McpRuntime {
  lookupDb: LeadRepository;
  dbForWorkspace: (workspaceId: string) => LeadRepository;
  metered: boolean;
  ensureSchema?: () => Promise<void>;
}

export interface McpAuthContext {
  key: WorkspaceApiKey;
  ctx: Ctx;
}

export interface McpToolContext extends McpAuthContext {
  requireScope: (scope: ApiKeyScope, legacy?: ApiKeyScope) => void;
}
