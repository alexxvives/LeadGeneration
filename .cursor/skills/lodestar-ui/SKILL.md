---
name: lodestar-ui
description: >-
  HERMES mail brand design system and component patterns. Use whenever building,
  editing, or reviewing any UI component in this project — especially for new
  pages, cards, modals, forms, or anything visual. Encodes the exact tokens,
  CSS utilities, layout conventions, and forbidden patterns for this codebase.
---

# HERMES mail UI — Design System Reference

## Brand story
Near-black ink base + logo cyan/teal primary (aurora tokens) + warm amber
secondary. No purple-on-white. No cream/terracotta. Motion is intentional and
minimal (2–3 cues max per screen).

## Fonts
- **Display / headings**: `font-display` → Fraunces (variable serif)
- **UI / body**: default sans → Space Grotesk
- Use `font-display` on `h1`/`h2` (landing) and key numbers/labels in the app.

## Color tokens (Tailwind classes)

Palettes live in `globals.css` (`:root` / `[data-theme="light"]`). Edit those
vars to retune; classes stay the same. Theme toggle = `ThemeToggle` (Settings
page top-right only) + `data-theme` on `<html>`. Light is the studio default
(`DEFAULT_STUDIO_THEME`); marketing pages always stay dark.

| Role | Class | Dark |
|------|-------|----------------|
| Page background | `bg-ink-950` | `#050505` |
| Card/surface bg | `bg-ink-900` → `bg-ink-800` | `#0a0e14` → `#141c28` |
| Stroke / border | `border-stroke` / `border-stroke-strong` (`--border-subtle` / `--border-strong`) | |
| **Primary accent** | `text-aurora-300` / `bg-aurora-400` | teal |
| **On accent buttons** | `text-on-accent` | near-black (both themes) |
| **Secondary accent** | `text-amber-300` / `bg-amber-400` | amber |
| Body text | `text-mist-100` | `#eaf1fb` |
| Muted text | `text-mist-300` | `#b6c4dc` |
| Placeholder / hint | `text-mist-500` | `#7f92b3` |

Use `text-on-accent` on solid aurora/amber buttons — not `text-ink-950` (that
token becomes the page color in light mode).

## Key utility classes (globals.css)

```css
.glass          /* frosted dark card: gradient bg + backdrop-blur + white/8 border */
.card-hover     /* lift + green shadow on hover */
.aurora-glow    /* multi-radial aurora gradient — hero backgrounds only */
.shimmer        /* loading skeleton animation */
.pulse-ring     /* live-status dot pulse */
.animate-float-up  /* fade-up entrance (hero text) */
.font-display   /* Fraunces font */
```

`rounded-xl2` = `border-radius: 0.75rem` (12px cards/panels). Controls use `rounded-lg` (8px).

## Component patterns

### Cards
```tsx
<div className="glass card-hover rounded-xl2 p-6">
  <Icon className="h-6 w-6 text-aurora-300" />
  <h3 className="mt-4 font-semibold">Title</h3>
  <p className="mt-2 text-sm text-mist-300">Body copy.</p>
</div>
```

### Primary CTA button
```tsx
<button className="btn-primary">
  Label <ArrowIcon className="h-4 w-4" />
</button>
```

### Ghost / secondary button
```tsx
<button className="btn-secondary">
  Label
</button>
```

### Form inputs
```tsx
<input className="w-full rounded-lg border border-stroke bg-ink-900/60 px-4 py-3 text-mist-100 outline-none placeholder:text-mist-500 focus:border-aurora-400/60 focus-visible:ring-2 focus-visible:ring-aurora-400/70 transition-colors" />
```

### Segmented control / toggle
```tsx
<div className="inline-flex rounded-full border border-stroke bg-ink-900/60 p-1">
  <button className="rounded-full px-4 py-1.5 text-sm font-medium bg-aurora-400 text-ink-950">Active</button>
  <button className="rounded-full px-4 py-1.5 text-sm font-medium text-mist-300 hover:text-mist-100">Inactive</button>
</div>
```

### Studio chrome (ADR 0037)
- **`lg+` (1024px):** expandable left sidebar with labels. Studio main is
  capped at `max-w-[1600px]` and centered. Cap forms (`max-w-5xl`), not
  kanban/tables.
- **Below `lg`:** no in-flow rail. Top bar (view name, board pill, search)
  + bottom tab bar (Search, Leads, Pipeline, Outreach, More). More opens a
  labeled sheet with the remaining destinations, board picker, Settings,
  and the account card. Sign out is the logout icon on the profile card
  (same as desktop). Sheet: `role="dialog"`, focus trap, Escape / backdrop
  / link close, focus return. Tab and top-bar targets ≥ 44px. Quota
  pressure (≥80% leads/verifies, or a 402) is a More/Settings badge + toast
  — not a header UsageBar. Demo/unmetered stays quiet.
  Studio page titles have no subtitle under them. Board lock is `BoardLiveChip`: compact
  pill beside the desktop title; below `lg` a pulsating dot next to the
  phone top-bar title (tap for who + Take). Search lives in the phone top
  bar; the active board pill sits in the same top bar and in the collapsed
  desktop rail.
  Add collaborator / Create board / Add lead / Export Excel sit on the title
  row (desktop) or a `self-start` phone action — not a second toolbar that
  justify-betweens against an empty count.
- **Phone Leads toolbar:** one row — count, Filters, layout+stage menu, Export, Add.
  Interest sort/opens/clicks open under that row. Search is the top-bar icon
  and takes the header while it is open. Import stays on Search. Do not stack
  those actions as full-width rows. Desktop Leads header holds Add lead and
  Export Excel beside the title; All stages sits immediately left of Search.
- **Kanban / multi-column queues** (Pipeline, Tasks): keep columns at `lg+`.
  Below `lg`, use stage/bucket **tabs** + a single list. Outreach lists
  uncontacted ready leads in a `20.125rem` rail from `lg`. Delete leads from
  the Leads page. The composer keeps
  the remaining width. **All / Email / Phone** sit centered in the top bar at
  `lg+`. Below `lg` a sticky pager and Queue sheet replace the rail so the
  composer stays full height. **?** sits left and **Send and next** is
  centered under the draft.
  Phone Pipeline tabs wrap onto a second row so Closed / Not interested stay
  reachable without horizontal page overflow. Swipe the list to change stage.
  Do not put `@dnd-kit` `useDraggable` on cards that render outside
  `DndContext`. No on-card stage `<select>`.
- **Lead drawer:** edge-to-edge `h-dvh` sheet below `md`; centered modal at `md+`. Phone header is a clean action bar; the name sits on the next row.
- Fill-viewport views live in a `h-dvh` shell; page content is `h-full`, not a
  second `h-dvh`.

### Section layout
```tsx
<section className="mx-auto max-w-6xl px-6 pb-24">
  <h2 className="font-display text-3xl font-semibold sm:text-4xl">…</h2>
  <p className="mt-3 max-w-2xl text-mist-300">…</p>
  <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">…</div>
</section>
```

### Alert / notice strip
```tsx
<div className="rounded-xl border border-amber-400/15 bg-amber-400/5 px-6 py-4">
  <p className="text-sm text-amber-200/80">
    <span className="font-semibold text-amber-300">Note:</span> message here.
  </p>
</div>
```

## Studio standards
Reuse these. Do not invent a second version.

- **Section label:** `.kicker` (uppercase, mist-500). Kanban column titles are sentence case: colored dot, `text-sm font-semibold`, display count in `text-aurora-300`. Pipeline and Tasks share that header. Outreach uses the same header on the **To contact** list. The open lead is facts + draft, not a kanban.
- **Page empty:** `EmptyState` (dashed `rounded-xl2`, spark, display title). Filter empties use the same dashed frame without the spark. Load failures use `ErrorBanner`.
- **Stage color:** `CRM_STAGE_DOT` / `.pill-*` — new mist, contacted amber, in conversation sky, closed aurora, not interested rose. Conversation steps use amber, sky, aurora, and mist. Violet is the follow-up reminder only. Rose clock is unresponsive.
- **Chips:** wrap on phones (`flex-wrap`, `min-h-11`, `text-sm`). Desktop may stay compact. Card titles use `MarqueeText` or `truncate`.
- **Icon buttons:** `rounded-lg`, `min-h-11 min-w-11` on phones, `aria-label`, and `focus-visible:outline-aurora-400/70` (rose outline on delete).
- **Lead drawer (phone):** full-screen sheet, sticky top bar with close X on the left and delete / conversation / tree on the right, company name on its own row, labels above fields.

## Icons
Dense UI (pipeline cards, drawer chips) uses inline SVGs in `src/components/icons.tsx`.
Studio nav, calendar chrome, theme toggle, and the Find-leads compact CTA use
[lucide-animated](https://lucide-animated.com/) in `src/components/lucide-animated/`
(Motion, hover-only). Drive animation from the parent hover target (`useIconMotion`)
so the label, not just the 20px glyph, retriggers the motion. Do not animate every
tiny icon in a list.

## Architecture rules (never break)
- `"use client"` only on components that need browser APIs/hooks.
- UI never imports `service.ts`, DB, or providers directly — use `client-api.ts`.
- Secrets never rendered in UI. Plan/quota gates enforced server-side.
- New pages follow App Router conventions: `src/app/<route>/page.tsx`.

## What NOT to do
- No purple, cream, or terracotta — they clash with the brand.
- No inline `style={}` for colors — use the token classes.
- No magic numbers for spacing/radius — use Tailwind scale + `rounded-xl2`.
- No `any` TypeScript without a comment explaining why.
- No heavy animation libraries (Framer Motion variants etc.) on dense lists —
  lucide-animated is allowed for nav / calendar chrome / theme toggle only.
