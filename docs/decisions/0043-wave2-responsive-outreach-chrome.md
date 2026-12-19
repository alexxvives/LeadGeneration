# 0043. Wave 2 responsive studio chrome

- Status: accepted
- Date: 2026-12-19
- Amends: [0037](0037-studio-overlay-nav.md)

## Context

Wave 1 left the studio usable, but Outreach still used a three-pane desk that
clipped between 1024px and 1280px, the phone composer collapsed to a short
strip, the active board disappeared on small screens, and the From identity
was easy to miss before Send. ADR 0037 put the board picker in the overlay
only.

## Decision

- **Outreach below `lg`:** one full-height composer, sticky `< 1 / N >` pager,
  Queue sheet, and a one-line expandable lead header.
- **Outreach at `lg+`:** two panes — a 17.5rem queue rail and a focused
  composer. A context strip shows board, From identity, company, fit, and
  Lead history. The old facts column moves into that history drawer.
- **From pill:** read-only sender + pool remaining, linking to `/app/settings`,
  sits above To in Outreach and on the lead drawer.
- **Board chrome:** `MobileBoardButton` stays in the phone/tablet top bar and
  in the collapsed desktop rail. The expanded rail keeps `BoardPicker`.
- **Leads:** cards below `md`; table from `md`; primary email/phone from `lg`.
  Fit scores stay on the slim board list so cards and the table can show them.
- Studio chrome copy is English. Outreach email templates stay locale-aware.

## Alternatives considered

- Keep three Outreach columns at `lg` — rejected; 1024–1280 clipped.
- Bottom tabs — already rejected in 0037.
- Hide Fit again — rejected; Wave 2 cards and the context strip need the number.

## Consequences

- `attachOutreach(..., { slim: true })` keeps `fitScore` and still drops
  `fitReasons`.
- Settings shows a sticky “Editing profile … linked to board …” header.
- ADR 0037’s “board picker lives in the overlay, not the top bar” no longer
  holds below `lg`.

## Non-goals

- Changing send invariants (human Send per lead).
- Translating outreach templates into studio chrome language.
