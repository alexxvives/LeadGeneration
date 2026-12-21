# 0046. Studio Option A — warm neutral + deep indigo

- Status: accepted
- Date: 2026-12-21
- Amends: constitution Article IV.1

## Context

The studio still read as a marketing page: Fraunces headings, mint CTAs, mixed
pill and 8px controls, a Search form floating in empty space, and an Outreach
`?` button that collided with Re-draft all. A polish pass (PR #6) tightened
tokens without changing the visual system.

## Decision

Adopt **Option A: Warm Neutral + Deep Indigo** for the studio (`/app/*`):

- Light canvas `#FAF9F7`, cards `#FFFFFF`, hairline `#E7E5E4`.
- Dark canvas `#0B0C0E`, cards `#14161B`, hairline `#262932`.
- Single primary accent: indigo `#4F46E5` (light) / `#6366F1` (dark), white label.
- Studio type is Inter. Marketing `/` may keep Fraunces + Space Grotesk.
- 220px sidebar, board switcher at the top with a deterministic color dot.
- 56px view headers, 8px controls, 12px cards, one indigo primary per view.

Existing class names (`aurora-*`, `btn-primary`) stay; the CSS variables now
resolve to indigo so leftover teal utilities cannot wash out a CTA.

## Alternatives considered

- Keep teal aurora and only fix collisions — rejected; mint CTAs stayed low-contrast.
- Option B (cool gray + black primary) — rejected; the brief selected Option A.
- Restyle marketing and studio together with Fraunces — rejected; Linear/Attio
  density needs a UI sans in the studio.

## Consequences

- Constitution Article IV.1 no longer forbids indigo-on-warm-neutral.
- lodestar-ui skill matches the new tokens.
- Segment template editing left Settings; stored templates still apply at draft time.
