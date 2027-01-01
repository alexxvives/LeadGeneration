# 0058. Phone title row holds the board chip and search

- Status: accepted
- Date: 2027-01-01
- Amends: phone chrome in [0056](0056-mobile-studio-redesign.md) and [0057](0057-native-phone-studio.md)

## Context

The native phone pass still put the board switcher in its own 56px bar above
every large title. That wasted a row on a 390×844 screen. Stage chips also
clipped at the right edge, and a single Pipeline card sat as a floating island.

## Decision

Below `lg`, the phone header **is** the large-title row: view title on the
left, a compact board chip (`Austin dental clinics ▾`) and the lead-search
icon on the right. There is no separate top bar. Expanding search hides the
title and chip so the field can take the row.

Phone Pipeline keeps one scrolling stage strip, now with an edge fade and
auto-scroll to the active stage. Cards are full-width rows with hairline
separators. The Stages / In conversation control stays compact so it does
not compete with the title.

The lead card name is a 24px title. Type and the stage pill sit directly
under it, then the action row, then Details / Notes. Sheets focus the dialog
panel on open; outlines appear only for `:focus-visible`.

Dashboard hides open/click rows until tracking exists and shows one empty
card instead of a column of dashes. Theme lives on the More sheet, not
beside the Settings tabs.

Desktop sidebar, table, kanban, and drawer chrome stay unchanged.

## Alternatives considered

- **Tappable title subtitle for the board** — fewer controls on the title
  row, but the board name would compete with the view title. Rejected.
- **Keep the 56px bar and shrink it** — still a second chrome row. Rejected.

## Consequences

- `scripts/studio-chrome.mjs` still expects the phone search icon on Pipeline
  and Calendar.
- ADR 0056's top bar is superseded for phone layout. The tab bar stays.
