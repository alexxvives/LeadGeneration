/**
 * MCP `initialize` instructions. Keep this aligned with `docs/mcp.md`
 * and the public `/docs/mcp` page. Agents read this before any tool call.
 */
export const MCP_AGENT_INSTRUCTIONS = [
  "Hermes workspace tools. Run the whole outreach flow over MCP. Do not drive the browser UI.",
  "Daily flow: list_due_followups first (due follow-ups reserve daily cap slots), then list_outreach_queue → get_lead + find_duplicate_leads → save_lead_draft (or draft_lead_outreach) → send_lead_email → get_board_metrics.",
  "Sending requires the opt-in email:send scope. send_lead_email refuses a current outreach row that is already sent unless force is true. There is no client idempotency key.",
  "POST JSON-RPC to /api/mcp with Authorization: Bearer hm_… and a non-default User-Agent. Python urllib's default User-Agent gets Cloudflare 403 (error 1010).",
  "Full agent docs: /docs/mcp.",
].join(" ");
