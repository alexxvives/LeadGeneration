# 0047. Stateless Streamable HTTP MCP server for agent keys

- Status: accepted
- Date: 2026-12-24
- Amends: [0044](0044-wave3-product-architecture.md), constitution Art. I.1

## Context

Wave 3 added hashed workspace API keys (`hm_…`) with no send scope. Agents
still had to speak Hermes REST. Cursor, Claude, and Grok Bot expect MCP.

## Decision

- Serve a **stateless** MCP Streamable HTTP endpoint at `POST /api/mcp`.
- Authenticate every MCP call with the existing SHA-256 API key lookup.
- Expose CRM / draft / enrich / metrics tools, plus opt-in send tools
  `send_lead_email` and `send_test_email`.
- Add scopes `boards:write`, `outreach:write`, `tasks:write`, and
  `email:send`. Existing keys that only have `leads:write` keep working for
  those mutations. `email:send` is never implied by another scope and is
  unchecked when a token is created.
- Send tools reuse `sendApprovedOutreach` / `sendTestEmail`. REST
  `/api/send` stays session-only.
- Stay inside the key workspace. Shared-board hops are disabled for MCP.

## Alternatives considered

- Official MCP SDK with SSE sessions — rejected; Workers isolates cannot keep
  sticky in-memory session state.
- Reuse REST routes from the MCP handler — rejected; MCP needs its own
  JSON-RPC envelope, tool schemas, and secret stripping.
- Keep MCP send-free — rejected; the workspace owner can opt a token into
  `email:send` and still send one lead at a time through the same pipeline.
- Grant send whenever a token has `leads:write` — rejected; send must be an
  explicit scope.

## Consequences

- Settings → MCP shows the production MCP URL, Bearer header, and an
  unchecked `email:send` checkbox.
- GET/DELETE `/api/mcp` return 405 with a hint; OPTIONS handles CORS.
- Production deploy stays a separate review step; this change does not ship
  itself.
