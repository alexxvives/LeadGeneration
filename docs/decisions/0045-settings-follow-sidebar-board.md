# 0045. Settings follows the sidebar board
- Status: accepted
- Date: 2026-12-20
- Amends: [0021](0021-per-profile-sending-identity.md), [0022](0022-board-outreach-profile.md)

## Context

ADR 0022 already made the sidebar board the brand switcher. Settings still
kept an **Outreach profiles** list, so the profile being edited could drift
from the board selected in the side menu. Test Send then used the workspace
`activeId` and filled `{company}` from a real board lead.

## Decision

1. `/app/settings` edits **only** the sidebar board’s linked outreach profile.
   The Outreach profiles switcher is removed. The `outreach_profiles` JSON and
   `board.outreachProfileId` links stay.
2. If a board has no linked profile, Settings reuses an unused profile with
   the same name, otherwise creates and links one. Existing LUMIA / AKADEMO /
   Relify data is not rewritten.
3. **Test Send** requires `boardId` (and optional matching `profileId`). It
   uses that board’s pitch, From, and provider. Placeholders use `TEST` for
   `{company}` / `{lead_name}` and sample values for the other tokens. A
   missing pitch still falls back to the generic connectivity message.
4. Transient Settings / Studio action feedback goes through a global toaster.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Keep the Settings profile switcher | Lets the edited profile drift from the sidebar board |
| Keep filling Test Send from a real lead | Leaks a prospect name into a test email |
| Drop `outreach_profiles` and store pitch on the board | Unnecessary data migration; boards already link to profiles |

## Consequences

- `POST /api/send/test` accepts `boardId` / `profileId` and refuses a mismatch.
- Settings follows the sidebar board. The sticky “Settings for [Board Name]”
  bar was removed; the sidebar already shows the active board.
- Unit tests: `scripts/tests/settings-test-send.test.ts`.
