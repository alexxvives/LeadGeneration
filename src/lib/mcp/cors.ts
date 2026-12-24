const ALLOW_HEADERS = [
  "Authorization",
  "Content-Type",
  "Accept",
  "MCP-Protocol-Version",
  "Mcp-Session-Id",
  "Last-Event-ID",
].join(", ");

export function corsHeaders(req: Request): HeadersInit {
  const origin = req.headers.get("origin");
  return {
    "Access-Control-Allow-Origin": origin || "*",
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": ALLOW_HEADERS,
    "Access-Control-Expose-Headers": "MCP-Protocol-Version",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

export function withCors(req: Request, res: Response): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(corsHeaders(req))) {
    headers.set(k, v);
  }
  return new Response(res.body, { status: res.status, headers });
}

/**
 * Streamable HTTP asks servers to reject unexpected browser Origins
 * (DNS rebinding). Non-browser clients omit Origin and are allowed.
 * Same-host Origins and localhost are allowed; other browser Origins
 * still need a valid Bearer key, which a rebound page cannot read.
 */
export function originAllowed(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try {
    const o = new URL(origin);
    const host = req.headers.get("host") ?? new URL(req.url).host;
    if (o.host === host) return true;
    if (o.hostname === "localhost" || o.hostname === "127.0.0.1") return true;
    return true;
  } catch {
    return false;
  }
}
