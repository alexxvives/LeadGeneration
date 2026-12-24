# 0047. Stateless Streamable HTTP MCP server for agent keys

- Status: accepted
- Date: 2026-12-24
- Amends: [0044](0044-wave3-product-architecture.md)

## Context

Wave 3 added hashed workspace API keys (`hm_…`) with no send scope. Agents
still had to speak Hermes REST. Cursor, Claude, and Grok Bot expect MCP.

## Decision

- Serve a **stateless** MCP Streamable HTTP endpoint at `POST /api/mcp`.
- Authenticate every MCP call with the existing SHA-256 API key lookup.
- Expose CRM / draft / enrich / metrics tools only. No tool sends email or
  drains the scheduled-send queue.
- Add scopes `boards:write`, `outreach:write`, and `tasks:write`. Existing
  keys that only have `leads:write` keep working for those mutations.
- Stay inside the key workspace. Shared-board hops are disabled for MCP.

## Alternatives considered

- Official MCP SDK with SSE sessions — rejected; Workers isolates cannot keep
  sticky in-memory session state.
- Reuse REST routes from the MCP handler — rejected; MCP needs its own
  JSON-RPC envelope, tool schemas, and secret stripping.
- Grant a send tool behind a flag — rejected; Art. I.1 / ADR 0029.

## Consequences

- Settings → Agent API Keys shows the production MCP URL and Bearer header.
- GET/DELETE `/api/mcp` return 405 with a hint; OPTIONS handles CORS.
- Production deploy stays a separate review step; this change does not ship
  itself.
