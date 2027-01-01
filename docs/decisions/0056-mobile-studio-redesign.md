# 0056. Mobile studio redesign — tab bar, wrapping chips, full-screen lead sheet

- Status: accepted; phone list, chip, and Outreach pager patterns superseded by [0057](0057-native-phone-studio.md)
- Date: 2027-01-01

## Context

Phone studio chrome (ADR 0037 / 0043) used a hamburger overlay and compact
chips. On a 390×844 screen the lead drawer header collided, stage and
“Reached via” chips ran off-screen, tap targets sat near 24px, and Pipeline
tabs clipped. Alex asked for a full mobile redesign without changing brand
colors.

## Decision

**Below `lg`:** replace the hamburger with a bottom tab bar (Search, Leads,
Pipeline, Outreach, More). More opens the remaining destinations, board
picker, Settings, and account. Top bar keeps the view title, board pill, and
search.

**Lead drawer below `md`:** full-screen sheet. Close X sits in a sticky top
bar with delete, conversation, and tree. Company name gets its own row.
Stage, contact-method, and conversation chips wrap. Fields show labels above
the input. Tap targets are at least 44px. Inputs stay 16px so iOS does not
zoom.

**Pipeline below `lg`:** stage tabs wrap. Swipe the list to change stage.
Cards keep flag right of the title, business-type tag below, days since last
response on the right, and the unseen-note dot.

Phone toasts sit under the top bar so they do not cover Outreach Send or
the tab bar. While the lead sheet is open, those toasts move to the bottom
so they do not cover the company name.

Desktop (`lg+`) keeps the sidebar, kanban, and existing drawer chrome.
Brand tokens stay ink + aurora + amber.

## Alternatives considered

- **Keep the hamburger overlay (ADR 0037)** — already shipped, but primary
  destinations stayed two taps away. Rejected for phone use.
- **Five-plus tabs with no More** — 11 destinations cannot fit. Rejected.
- **Rebrand to indigo** — Alex rejected that direction. Rejected.

## Consequences

- ADR 0037 is superseded for phone navigation only. Desktop chrome is unchanged.
- `scripts/studio-chrome.mjs` opens More instead of the hamburger.
- Content panes pad for the tab bar and safe-area inset.

## Non-goals

- A separate native app.
- Changing marketing `SiteNav`.
- Rebranding colors or type families.
