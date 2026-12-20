# Session Handoff — current state & next steps

**Purpose:** the running "where we are" note so a new chat/session can pick up
without re-deriving context. `AGENTS.md` points every agent here. **Read this
first, and update the top block at the end of any session that changes state.**

> Keep it short. This is a pointer to truth (code + `docs/`), not a second copy
> of it. Durable decisions still live in `docs/decisions/` (ADRs + LEARNINGS).

---

## ⏱️ Status — updated 2026-12-20 (Europe/Madrid)

**Feature:** Settings follows the sidebar board; Test Send uses that board’s
pitch/provider with `TEST`; transient notes use a global toaster. Branch
`cursor/settings-board-sync-toasts-1c7d`. **Do not deploy** until the PR is
reviewed. Verify: `tsc --noEmit`, `npm run lint`, `npm test`, `npm run build`.

- Settings is 1:1 with the selected board. Outreach profiles switcher removed;
  `outreach_profiles` + `board.outreachProfileId` stay. Unlinked boards bind
  or create a profile behind the scenes.
- `POST /api/send/test` requires the board/profile and never falls back to
  another brand. `{company}` / `{lead_name}` → `TEST`.
- Global toaster for Settings/Studio action feedback.

**Previously shipped:** Wave 3 product & architecture (segment templates,
finder paths, bulk actions, follow-up sequences, hashed API keys). Wave 1
security and Wave 2 responsive/WCAG chrome remain in force.

## How to update this file
Rewrite the **Status** block at end of any session that changes state.
