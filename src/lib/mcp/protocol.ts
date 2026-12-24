import { authenticateMcpRequest, McpAuthError } from "./auth";
import { originAllowed, withCors } from "./cors";
import { callMcpTool, listMcpTools } from "./tools";
import {
  MCP_PROTOCOL_VERSIONS,
  MCP_SERVER_INFO,
  type JsonRpcRequest,
  type JsonRpcResponse,
  type McpProtocolVersion,
  type McpRuntime,
} from "./types";

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;

function json(
  body: unknown,
  status = 200,
  extra?: HeadersInit,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "MCP-Protocol-Version": "2025-03-26",
      ...extra,
    },
  });
}

function rpcError(
  id: string | number | null,
  code: number,
  message: string,
): JsonRpcResponse {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

function rpcOk(id: string | number | null, result: unknown): JsonRpcResponse {
  return { jsonrpc: "2.0", id, result };
}

function asId(id: unknown): string | number | null {
  if (typeof id === "string" || typeof id === "number") return id;
  return null;
}

function isNotification(msg: JsonRpcRequest): boolean {
  return msg.id === undefined;
}

function negotiateVersion(requested: unknown): McpProtocolVersion {
  if (
    typeof requested === "string" &&
    (MCP_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
  ) {
    return requested as McpProtocolVersion;
  }
  return "2025-03-26";
}

async function dispatchOne(
  msg: JsonRpcRequest,
  auth: Awaited<ReturnType<typeof authenticateMcpRequest>>,
): Promise<JsonRpcResponse | null> {
  if (msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    return rpcError(asId(msg.id), INVALID_REQUEST, "Invalid JSON-RPC request");
  }
  const method = msg.method;
  const id = asId(msg.id);
  const params =
    msg.params && typeof msg.params === "object" && !Array.isArray(msg.params)
      ? (msg.params as Record<string, unknown>)
      : {};

  if (method === "notifications/initialized" || method.startsWith("notifications/")) {
    return null;
  }

  if (method === "initialize") {
    return rpcOk(id, {
      protocolVersion: negotiateVersion(params.protocolVersion),
      capabilities: { tools: {} },
      serverInfo: MCP_SERVER_INFO,
      instructions:
        "Hermes workspace tools. Drafts and CRM only — sending email stays a human click in the studio.",
    });
  }

  if (method === "ping") {
    return rpcOk(id, {});
  }

  if (method === "tools/list") {
    return rpcOk(id, { tools: listMcpTools() });
  }

  if (method === "tools/call") {
    const name = typeof params.name === "string" ? params.name : "";
    if (!name) {
      return rpcError(id, INVALID_PARAMS, "tools/call requires params.name");
    }
    const result = await callMcpTool(name, params.arguments ?? {}, auth);
    return rpcOk(id, result);
  }

  if (isNotification(msg)) return null;
  return rpcError(id, METHOD_NOT_FOUND, `Method not found: ${method}`);
}

export async function handleMcpPost(
  req: Request,
  runtime: McpRuntime,
): Promise<Response> {
  let auth: Awaited<ReturnType<typeof authenticateMcpRequest>>;
  try {
    auth = await authenticateMcpRequest(req, runtime);
  } catch (err) {
    const status = err instanceof McpAuthError ? err.status : 401;
    return json({ error: "Unauthorized" }, status);
  }

  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return json(rpcError(null, PARSE_ERROR, "Parse error"), 400);
  }

  const messages = Array.isArray(payload) ? payload : [payload];
  if (messages.length === 0) {
    return json(rpcError(null, INVALID_REQUEST, "Empty batch"), 400);
  }

  const responses: JsonRpcResponse[] = [];
  let onlyNotifications = true;
  for (const raw of messages) {
    if (!raw || typeof raw !== "object") {
      onlyNotifications = false;
      responses.push(rpcError(null, INVALID_REQUEST, "Invalid JSON-RPC request"));
      continue;
    }
    const msg = raw as JsonRpcRequest;
    if (!isNotification(msg)) onlyNotifications = false;
    const out = await dispatchOne(msg, auth);
    if (out) responses.push(out);
  }

  if (onlyNotifications) {
    return new Response(null, { status: 202 });
  }
  if (!Array.isArray(payload)) {
    return json(responses[0] ?? rpcError(null, INVALID_REQUEST, "No response"));
  }
  return json(responses);
}

export async function handleMcpHttp(
  req: Request,
  runtime: McpRuntime,
): Promise<Response> {
  if (!originAllowed(req)) {
    return withCors(req, json({ error: "Origin not allowed" }, 403));
  }

  if (req.method === "OPTIONS") {
    return withCors(req, new Response(null, { status: 204 }));
  }

  if (req.method === "GET") {
    try {
      await authenticateMcpRequest(req, runtime);
    } catch {
      return withCors(req, json({ error: "Unauthorized" }, 401));
    }
    return withCors(
      req,
      json(
        {
          error: "SSE streams are not offered",
          hint: "This Hermes MCP server is stateless. POST JSON-RPC to /api/mcp.",
        },
        405,
      ),
    );
  }

  if (req.method === "DELETE") {
    try {
      await authenticateMcpRequest(req, runtime);
    } catch {
      return withCors(req, json({ error: "Unauthorized" }, 401));
    }
    return withCors(
      req,
      json(
        {
          error: "No session to terminate",
          hint: "This Hermes MCP server is stateless and does not issue Mcp-Session-Id.",
        },
        405,
      ),
    );
  }

  if (req.method !== "POST") {
    return withCors(req, json({ error: "Method not allowed" }, 405));
  }

  return withCors(req, await handleMcpPost(req, runtime));
}
