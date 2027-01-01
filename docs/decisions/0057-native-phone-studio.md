# 0057. Native phone studio — lists, sheets, and swipe actions

- Status: accepted
- Date: 2027-01-01
- Supersedes: phone patterns in [0056](0056-mobile-studio-redesign.md) that still treated the studio as a squeezed web page

## Context

PR #17 shipped a phone tab bar and a full-screen lead sheet (ADR 0056). Review
found the screens still behaved like a narrow website: inline trash and
contact icons on lead rows, wrapping stage chips, a wall of stage chips on
the lead card, and an Outreach pager. Phone use should follow native list
patterns (Apple Mail / Contacts, Linear, Pipedrive) while keeping the ink /
aurora / amber brand and the desktop studio unchanged.

## Decision

**Leads below `md`:** a native list. Company name is 16px semibold with the
stage pill on the right; the second line is business type · city at 14px
muted, with Fit on the right. Rows are 64–72px with hairline separators.
Swipe left reveals Delete (undo toast for 5 seconds). Swipe right reveals
Call and Email. Select, or a long-press, enters multi-select; checkboxes
appear only in that mode. The screen uses a large title, an iOS-style search
field, one filter icon that opens a bottom sheet (stage, sort, layout,
export), and a floating Add button above the tab bar.

**Lead card below `md`:** Contacts-style header with large name, type, and
stage pill, then round Call / Email / Website / Conversation actions. Stage,
Reached via, and conversation step open bottom sheets. Fields are grouped
rows with the label above the value. Notes is a timeline with a sticky Add
note composer.

**Pipeline below `lg`:** one horizontally scrolling stage row with counts.
The list sits under it. An empty stage shows an icon and one line. Swipe
changes stage. Long-press opens a Move to stage sheet.

**Outreach below `lg`:** the queue is a list. Tapping a row opens a
full-screen composer with To and Subject as list rows, the body, and a
sticky Send bar with Skip. Channel and type filters live in a sheet. The
shortcut `?` control stays desktop-only.

**Global:** large titles, 16px side padding, 44px targets, safe areas,
bottom sheets for pickers, and toasts for errors. The Next.js dev badge is
hidden. More does not show Guest / Sign in when the session is signed in,
or in demo mode.

Desktop (`lg+`) keeps the sidebar, table, kanban, and drawer chrome.

## Alternatives considered

- **Keep the first-pass phone chrome from ADR 0056** — review called it a
  squeezed web page. Rejected.
- **A separate native app** — out of scope. The studio stays one Next.js app.

## Consequences

- `scripts/studio-chrome.mjs` expects the phone Leads search field, filter
  sheet, and floating Add button.
- ADR 0056 still describes the tab bar. Wrapping chips, the Leads toolbar
  row, and the Outreach pager are superseded here.

## Non-goals

- Changing brand colors or desktop layout.
- Auto-sending email.
