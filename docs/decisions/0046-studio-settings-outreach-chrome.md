# 0046. Settings tabs and quieter Outreach chrome
- Status: accepted
- Date: 2026-12-21
- Amends: [0043](0043-wave2-responsive-outreach-chrome.md), [0045](0045-settings-follow-sidebar-board.md)

## Context

Settings had grown into one long page with a sticky board header, even though
the sidebar already selects the board. Outreach stacked a context strip,
channel filters, previous/next arrows, and a floating `?` that collided with
**Re-draft all**. The Leads table Fit column crowded company names and emails.

## Decision

1. Settings uses four wrapping tabs: Pitch & Test Send, Sending & Mailboxes,
   Team, Agent API Keys. Plan, resources, and Danger zone stay below.
2. Remove the unused Segment templates & follow-ups editor. Stored
   `segmentTemplates` / `followUpSequence` stay for backend compatibility.
3. Drop the sticky Settings board header. Board scope still follows the sidebar.
4. Outreach drops the desktop context strip and previous/next arrows.
   **All / Email / Phone** take the arrows’ place. `?` sits in the composer
   footer beside **Next**. Queue subtitles show email, or phone if there is
   no email. The queue rail is ~15% wider (`20.125rem`).
5. Leads table drops the Fit column. Fit stays on cards and in the drawer.
6. Search **Find leads** uses `btn-primary`. Search copy no longer names
   scrape engines or provider internals.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Keep one scrolling Settings page | Pitch, sending, team, and keys were hard to scan |
| Keep desktop Outreach arrows | `j`/`k` and the queue already move the lead; arrows crowded the filters |
| Keep Fit on the Leads table | Company and email needed the width more than the score |

## Consequences

- Test Send lives on the Pitch tab and still uses the active board + `TEST`.
- Team invites use the existing board invite API.
- Keyboard shortcuts `j`/`k`/`e`/`a`/`s`/`x`/`?` stay.
