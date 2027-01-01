# Session Handoff — current state & next steps

**Purpose:** the running "where we are" note so a new chat/session can pick up
without re-deriving context. `AGENTS.md` points every agent here. **Read this
first, and update the top block at the end of any session that changes state.**

> Keep it short. This is a pointer to truth (code + `docs/`), not a second copy
> of it. Durable decisions still live in `docs/decisions/` (ADRs + LEARNINGS).

---

## ⏱️ Status — updated 2027-01-01 (UTC)

**Feature:** MCP agent docs, stacked on PR #17
(`cursor/mobile-redesign-8170`). Branch `cursor/mcp-agent-docs-e8ca`.
Do not merge until Alex reviews. Do not push to master.

- Canonical agent guide: [`docs/mcp.md`](mcp.md) and public `/docs/mcp`.
- Settings → MCP shows the endpoint, Bearer header, User-Agent, and a
  docs link. `email:send` stays opt-in.
- Phone marketing header keeps the logo clear: **Open studio** lives in
  the hamburger menu. `/docs/mcp` section chips scroll in one row.
- MCP `initialize` instructions carry the daily flow and `/docs/mcp`.
- Docs record verified gaps: no send idempotency key, `force` is not a
  verify skip, MCP ignores the studio presence lock, board
  `daily_send_cap` is enforced only while follow-ups are on, and
  `get_board_metrics.sentToday` is mailbox-pool math.

**Previously in flight:** Native phone studio (PR #17), mail tracking
(PR #15), and per-board follow-ups (PR #16). None of those are merged.

## How to update this file
Rewrite the **Status** block at end of any session that changes state.
