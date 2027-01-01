# How HERMES mail Works

A plain-English tour of the product and the code behind it. For run/setup
instructions see [`../README.md`](../README.md); for principles see
[`constitution.md`](constitution.md).

---

## 1. The product in one sentence

You describe an ideal customer; Hermes Mail finds matching businesses on the web,
enriches each with contact info, writes a personalized first email
for each, and lets you review and send — one lead at a time.

## 2. The four-step flow

```
Search  →  Enrich  →  Draft  →  Send
```

1. **Search** — On the studio **Search** view you enter a **niche/ICP** (e.g.
   "dentist clinics") and an optional **location**. Submitting creates a `Run`.
   After a successful search (or demo load), the app navigates to **Pipeline**.
2. **Enrich** — Each web result is turned into a `Lead`: company name, website,
   emails, phones, an "about" blurb. Fit score is shown on lead cards and in
   the lead drawer. (See
   [`search-and-enrichment.md`](search-and-enrichment.md).)
3. **Draft** — An `Outreach` email is **auto-generated for every lead** as part
   of the run (lead email-status becomes `queued`). CRM stage stays **New** until
   you move the card or a send auto-advances it to **Contacted**. Edit any draft
   in the drawer, or **Regenerate**. Sign-off uses your **sender-profile display
   name** (Settings), passed via the API — the server never reads browser storage.
   Sign-off / from-identity come from Settings (and env defaults). Bodies stay
   natural — no STOP / mailing-address auto-footer (ADR 0012).
4. **Send** — From Outreach or the drawer, **Send** on that lead.
   Soft verify blocks show a confirm modal; hard junk removes the address.
   Status flows `draft → sending → sent` (or `failed`; retry Send). Successful
   send advances CRM stage to **Contacted** and that lead leaves Outreach.
   Nothing sends without that click, or an MCP `send_lead_email` call on a
   token with opt-in `email:send`. Search still writes a draft as each lead
   arrives. Imports do not. Those emails stay in the Outreach queue, and
   **Draft all** writes the missing drafts. **Re-draft all** rewrites queued
   drafts and drafts anything still remaining. **Send stays per-lead**
   (Art. I.1 / ADR 0029) — Send and next still sends only the lead on screen.

## 3. Screens

- **`/` Landing** — full-bleed aurora hero, the four steps, and the ethics/
  compliance section. Brand-first marketing view. Public.
- **`/pricing`** — the four plans (Free / Starter / Pro / Agency) with Stripe
  Checkout CTAs. Public.
- **Sign in** — marketing overlay (`AuthModal` via `/?signin=1`). **Password
  is primary** (hashed on the Auth.js `users` table). Platform admin is a
  normal account with `users.is_admin = 1` (first-boot:
  `admin@tryhermesmail.com` from `BOOTSTRAP_ADMIN_PASSWORD` or a one-time
  logged UUID). Magic link (SMTP/Resend) is **forgot password** (+ Turnstile
  when set). `/login` only redirects here (Auth.js `pages.signIn`). Unauth
  `/app` → `/?signin=1&callbackUrl=/app`.
- **`/app` Studio** — the core app (behind login when auth is enforced). Nav
  destinations: **Dashboard · Search · Leads · Pipeline · Conversations · Outreach · Tasks · Calendar · Collaborators · Boards · Runs**.
  At **`lg+`** these live in the left sidebar; the board filter sits above the
  account card. **Below `lg`** the sidebar is hidden — the large-title row
  shows the view name, a compact board chip, and search, and a bottom tab
  bar holds Search, Leads, Pipeline, Outreach, and More (ADR 0056 / 0057 / 0058).
  More opens the remaining
  destinations plus Settings and the account card (logout icon on that
  card, same as `lg+`). Settings follows the board
  selected in the sidebar (pitch, From/keys, mailbox pool, Test Send).
  Settings uses four tabs: **Pitch**, **Sending**, **Team**, and **MCP**
  on phones, with the longer labels from `sm`. Plan, resources, and
  Danger zone stay below the tabs.
  **Platform admins** get a slim
  ops nav (**Dashboard · Users**) in the sidebar.
  Studio chrome uses 8px controls and 12px cards. Each view keeps one
  primary action (`btn-primary`); secondary actions stay outline or ghost.
  Views use `?view=`:

  - **Dashboard** (`?view=dashboard`) — conversion funnel (Imported → With
    email → Drafted → Sent → Replied → Closed), Maileroo open/click rates
    (Resend/SMTP show not tracked), delivered / bounced / deferred /
    complaints / delivery rate, mailbox health, and pipeline stats for
    the board selected in the sidebar (same 1:1 scope as Settings). There is
    no second board dropdown on this view. Admins see the **platform**
    dashboard (`?view=admin`) instead.

  - **Search** (default / no `?view=`) — always-expanded search form + CSV/Excel
    import, both spanning the studio content width. Niche is required; location is optional (type free-text or pick a
    suggestion). If the sidebar already has a board, Find leads / Import skip
    the board picker and land there; the picker still opens when the workspace
    has no boards yet (create one). Import dedupes by **company
    name**, website domain, and primary email (directory hosts such as
    Booksy/Instagram are not used as domain keys). Live search
    when Firecrawl is configured; otherwise load demo data. After a run, the
    app redirects to Pipeline. Integration status lives in Settings (no mode
    banner). **Find leads** can be paused per account by an admin — the Find
    leads button stays disabled (no pause banner); **Import stays available**.

  - **Admin Users** (`?view=admin-users`) — tenant table: plan override, Find
    leads toggle, typed `DELETE` account wipe (cancels Stripe when configured).

  - **Pipeline** (`?view=pipeline`) — CRM for the active board filter
    (**All** = every board) across four active stages (*New · Contacted · In
    Conversation · Closed*) plus *Not Interested*. At `lg+` this is a kanban
    (drag cards between columns). Click a stage or conversation-step header
    to widen that column by about 25%; click it again to restore. Other
    columns keep a readable minimum width, and the board scrolls sideways
    instead of clipping headers. Below `lg` it is one stage at a time
    (one scrolling stage row, swipe to change stage — no on-card stage select).
    Long-press a card to move it from a sheet.
    A **Stages / In conversation** toggle beside the title switches the board
    to in-conversation steps only. On a Maileroo board with tracking on, the
    same toggle also offers **Contacted**, which splits that stage into
    *Sent · Opened · Clicked*. Other boards keep one Contacted column.
    Column headers read *Pre-demo · Waiting on
    demo · Post-demo · Onboarding*; the drawer still uses the longer step names.
    Dragging to a step sets `conversationStep` and refreshes that clock.
    **Unresponsive** is not a column. Any lead except New with no open task
    and no touch (journal, send, or step placement) in 14 days shows a small
    rose clock at the card’s top right and stays in its stage. The card
    surface does not turn rose, and the drawer does not repeat the rule.
    Bulk draft lives on **Outreach** (Send stays per-lead).
    CRM **New** = needs human review (there is no separate “In review” tag).
    A **Missed call** stays in New but still shows the phone method icon
    (it does not count as Contacted). Contact channels: email, phone, contact
    form, Instagram, WhatsApp, Organic. Cards show an hourglass when an
    open **Task** (`Task.status !== completed` or legacy undone journal task —
    **Waiting on us**). Mark a task or follow-up done from the lead drawer,
    Tasks, or Calendar. The country flag sits inline, directly after the
    card title. Under the title, a small business-type chip sits on the left
    and a days-since-last-note counter sits on the right. The counter uses
    the newest journal entry whose kind is `note`. Calls, sends, tasks, and
    follow-up reminders do not count. If the lead has no note, the counter
    falls back to the lead created date. Empty values are omitted. Bounce is
    silent (address stripped; no Bounced chip).
    The studio search bar matches company, contact, email, phone, and
    website, ignores accents and case, and tolerates small typos. Ranked
    results open that lead (arrows + Enter). A new query clears the previous
    hits immediately and cancels the in-flight search. Creating or editing a
    lead shows a non-blocking duplicate warning for the same email, normalized
    phone, website/domain, or a similar company name, with a link to the
    existing lead. Saving anyway is allowed; nothing is merged or deleted.
    **Add lead** opens a draft form. The lead is created only on Save;
    Cancel discards the draft. `/app?view=pipeline&board=<id>` opens that
    board’s pipeline, including while the first-visit tour is open.

  - **Conversations** (`?view=conversations`) — in-conversation leads only,
    sorted with open **Task** rows first, then **last contact** (newest on
    top). Last contact is the latest journal touch or email send time and
    shows bottom-left on the card (date, or date + time when a send
    timestamp exists). Cards show name, city + country (not the street),
    and recent **notes** / **tasks** (follow-up
    reminders are omitted from the preview).
    An hourglass on the title row means **Waiting on us** (an open task).
    A colored mark beside it is the conversation step. A rose clock in the
    same round badge means **Unresponsive** (same 14-day rule as Pipeline;
    the pipeline card keeps a bare clock).
    Those bubbles sit beside the title **column**
    (name + company + city), so they do not push location down.
    The **Task** tag sits bottom-right when one is open. Follow-up chips
    stay on Pipeline cards, not here.
    Overflowing name / company / city ping-pong like a
    now-playing title. Location on the card is city + country only
    (`shortLocation` drops street, floor, and venue names). Click opens
    the lead drawer (**Add Task** in Notes; **Where they are** on the
    info pane). Phone cards stay
    within the pane so they do not force a sideways scroll.

  - **Leads** (`?view=leads`) — full list for the active board filter (table /
    map) with a shared **Pipeline** stage filter; Notes + Type columns
    always on. Below `md` the list is native rows with swipe actions; Add is
    a floating button and Export sits in the filter sheet (ADR 0057).
    **Add lead** opens a draft form (Save creates, Cancel
    discards) and **Export Excel** sit beside the page title on desktop.
    **All stages** sits immediately left of Search. Import stays on Search.
    The table has no Fit column so company names and primary emails have
    more room. Table shows a short city label; the drawer keeps the full
    scraped address when available (or a Google search plan-B when no
    website). Map pins accumulate as the board hydrates; zoom/pan stay put
    until you change board.

  - **Tasks** (`?view=tasks`) — workspace to-do list. Four columns at `lg+`
    (TO DO · IN PROGRESS · ONGOING · COMPLETED); **drag** cards between columns
    to change status. Status tabs + one list below `lg`. **Add task** sits
    top-right of the studio header. Assign **multiple people** per task (default
    Unassigned). Completing from the card, journal, Pipeline chip, or Calendar
    stays in sync. Filters (All / Mine / Open / Overdue) sit above the board.
    Studio search filters by title or assignee (clears when you leave the view,
    like Calendar). **Add Task** in a lead or collaborator drawer still writes
    the green journal line and creates the matching `Task` row.

  - **Outreach** (`?view=outreach`) — uncontacted ready leads in a compact
    queue rail from `lg`. Each queue row shows the company and the email
    (or phone if there is no email). Delete leads from the Leads page. The
    composer is the draft itself. Below `lg` the queue is a list; tapping a
    row opens the composer full screen, with Skip and Send on a sticky bar.
    **All / Email / Phone** sit centered on desktop and in a filter sheet on
    phones. `j`/`k` still move the queue on desktop. **?** sits
    left and **Send and next** is centered under the draft on desktop. **Send and next**
    sends that email and opens the following lead, unless another lead was
    opened while the send was in flight — then the queue stays on that lead.
    Keyboard: `j`/`k` next/prev, `e` editor, `a` focus Send, `s` send, `x`
    skip, `?` shortcut hint (ignored while typing).
    Phone-only leads show the number and a call button instead of a draft.
    **Save** or **Skip details** marks the call connected and the lead leaves;
    **Missed call** journals the miss and the lead stays. The same miss path
    exists from the lead’s **Notes**. **All / Email / Phone** filters who is
    in the queue. **All types** merges spellings that differ only by case.
    Undrafted email leads stay in the queue, ahead of drafted ones. Opening
    one asks to **Draft all (N)** instead of an empty send pane. **Draft
    remaining (N)** in the toolbar does the same write. **Re-draft all** is
    the secondary toolbar action: it rewrites queued drafts and drafts
    anything still remaining. After a successful send
    the lead leaves. Sent history stays on Pipeline, Leads, Calendar, and the
    lead drawer. The board picker activates that board’s linked outreach
    profile. **N sent today · ~Y/day suggest** is a status line for that
    board’s mailbox (boards that share an outreach profile share the cap) — a
    warning, not a block, and not a workspace total. Send remains per-lead
    (constitution Art. I.1 / ADR 0029).

  - **Calendar** (`?view=calendar`) — month view of the active board filter.
    Month and year sit centered (glass menus, chevrons beside them, Today on
    the right). Note and
    follow-up dates use the same branded `DatePicker` — not the OS date
    control. A day cell writes **notes** (amber) and **tasks** (aurora) as text. Follow-ups,
    calls, and emails sent are a small icon plus a count in the top right.
    Sidebar groups: Follow-ups / Tasks / Notes / Emails sent / Phone
    calls. Task checkbox completes the row and syncs journal + `Task` status.
    ONGOING tasks appear on the deadline day but do not paint the day rose when
    overdue. The studio search bar filters events by lead/title (clears when
    you leave the view). Contact follow-ups
    appear on the same grid. An open follow-up whose date is at
    least one day past fills that day square in **red** (same selected-day
    treatment, rose instead of aurora) — the calendar icon stays violet.
    Tick the checkbox on Calendar to mark a follow-up done (strikethrough
    is follow-ups only — calls and emails stay unstruck). If another collaborator
    holds the board, the tick stays on screen but is disabled; hover explains they
    must **Take control**. Desktop shows a compact **Live · name · Take**
    pill beside the title. Below `lg` a pulsating dot sits next to the
    phone title (tap to see who and take control). Search is the
    title-row icon; the active board chip sits on the same title row.
    Day cells use that same split on phone and desktop: text for notes and
    tasks, icon plus count for the rest.
    The lead drawer
    shows a purple **Follow up** tag, no checkbox. Plain notes stay on the
    lead only and never count as follow-ups. Click a lead item to open the
    drawer; a collaborator item opens Collaborators.

  - **Collaborators** (`?view=contacts`) — board-scoped people (not leads;
    ADR 0036). Name, org, email, phone, location, plus the **same** notes /
    follow-up / task journal as a lead (Add Note / Follow up / **Add Task**,
    tag + date · body, edit/delete, click Follow up or Task to mark done).
    **Add collaborator** opens the same drawer used after save (not a separate
    form). It does **not** auto-open when you enter the page — only the header
    button. Cards share one grid-row height (`auto-rows-fr` + `h-full`, footer
    pinned). Location on the card is city + country only (`shortLocation`).
    Lives under Engage. Follow-ups show on Calendar. Does not consume lead
    quota.

  - **Runs** (`?view=runs`) — history of search runs (niche, location, provider,
    mode, lead count, status). Click a run to open its leads on **Leads**.

  - **Boards** (`?view=boards`) — create / rename / delete named lead
    collections; invite collaborators by email (in-app accept, no expiry —
    ADR 0028). Soft lock when someone else is editing: Live chip + **Take
    control** (ADR 0030). Write buttons stay visible and disabled (hover: take
    control) instead of disappearing. Boards are created at search/import (no auto
    **Default** — ADR 0023). Creating a board also creates a matching empty
    outreach profile (edit pitch / From in Settings). Also linked from
    Settings → Boards.

  - **Lead detail drawer** — opens from any lead card/row/pin. Contact info
    (incl. full address), about blurb, CRM stage, dated notes journal
    (**Add Note** for a log line; **Follow up** pre-fills “Follow up” one week
    out and shows on Calendar; **Add Task** logs work we owe them and shows
    the Waiting on us hourglass until you click the green **Task** tag to
    mark it done; **Missed call** writes the journal line
    immediately — no composer — as `Missed call`). Journal lines are newest first
    with a kind tag (purple **Follow up**, green **Task**, amber **Note**, gray **Missed** —
    tag only; the date/body use the same ink as other notes). Who did it is a
    high-contrast initials bubble after the date, before the text — not a
    name in the sentence. Calendar cards
    do not repeat a “Missed” chip next to the company name — the journal line
    already says it.
    **Add Note** in the header matches the amber tag. Notes can be edited
    or deleted; delete offers **Undo** for a few seconds. Click the purple **Follow up**
    (or green **Task**) tag to mark it done — strikethrough stays in the
    journal; Pipeline / Conversations / collaborator **cards hide the
    Follow-up chip** once it is done, and the Waiting on us hourglass
    hides when no task is still open. Calendar still lists follow-ups crossed out.
    Placeholder scrapes like `your@email` are not sendable (Resend needs
    `name@example.com`) — send and save drop them from the lead.
    Toggling **Phone** opens a call log prefilled `Phone call:`. Clicking **Email** (again, even when it is
    already on) logs another send dated today and opens a note with
    `Email sent` so you can add details — it does not turn the
    chip off.
    A bounce silently deletes that address (and may return the lead to New) —
    no Bounced chip, toast, or drawer button. The outreach composer
    (draft → edit → send) is on the draft pane. In Conversation hides the
    “how did you reach them” chips and shows **Where they are** as the same
    kind of tags (one step selected). A second bare “Email sent”
    on the same day is collapsed — send and the drawer used to each insert
    one, and the journal merge put the dropped copy back.
    **Add Task** in Notes opens a green **Task** composer (“What they
    expect from us”). An open task is **Waiting on us** (hourglass on
    Pipeline / Conversations); click the **Task** tag in the journal to
    mark it done. About sits in the
    lead-info column under contact
    fields. The drawer also edits country, source (Web / Becon / Outreach /
    Direct email), owner (Alex / Ona), tags, and the email-thread URL
    (opens in a new tab), last-email date, and last-email summary.
    Pipeline cards show the country flag beside the title, a business-type
    chip under the title, and days since the last inbound reply on the right
    of that row. The counter turns red after 10 days. With no reply it counts
    from the first outreach send, then from the created date. A rose dot at
    the card’s top-right means a journal note this user has not opened.
    Opening the drawer marks it seen and accents those notes. New MCP notes
    are stored as `AI: …` with author `AI (<key name>)`. Empty values are
    omitted. Closed leads also get a **Documents** drop zone (PDF / Office /
    images, 4 MB — ADR 0038). On phones, Stage and Reached via open bottom
    sheets. The header no longer repeats the CRM stage pill.

- **`/app/settings`** — four tabs for the board selected in the
  sidebar: **Pitch & Test Send** (sender profile; language flag persists as
  `templateLang` and only changes the **preview** — template editors stay as
  written; preview may translate for display; Test Send uses `TEST` as the
  company), **Sending & Mailboxes** (Easy path: Resend/Maileroo/SMTP + DNS
  health + mailbox pool), **Team** (invite collaborators to the active
  board), and **MCP** (access tokens; `email:send` is opt-in and unchecked
  by default). The same tab shows the
  MCP endpoint `https://leadgeneration.alexxvives.workers.dev/api/mcp`,
  the `Authorization: Bearer <your-api-key>` header, and a required
  non-default `User-Agent`. Full agent guide: `/docs/mcp` and
  [`docs/mcp.md`](mcp.md). Agents run the daily flow over MCP
  (`list_due_followups` → `list_outreach_queue` → `get_lead` +
  `find_duplicate_leads` → `save_lead_draft` → `send_lead_email` →
  `get_board_metrics`), not the browser UI. MCP can list boards,
  edit every studio lead field (stage, substage, About, contact methods,
  tags, next action, country, source, owner, email-thread URL / last email),
  save drafts, and run the email finder. Hermes fills the email-thread
  fields from sends and webhooks; an MCP value wins until the next email event. `get_lead_schema` lists allowed
  values. `find_duplicate_leads` is read-only. `create_lead`,
  `bulk_create_leads`, and `update_lead` return `duplicateWarnings`.
  Sending one lead or a
  test email requires a token with `email:send`. MCP notes are stored
  with an `AI:` prefix.
  Easy **From + provider
  keys are per outreach profile**. Settings → Sending can turn on one
  follow-up per lead (off by default) after reply detection works.
  Due follow-ups appear in the normal Outreach queue with a Follow-up tag.
  Segment templates and the older
  profile sequence stay in stored profile data; the unused Settings
  editor for them is gone.
  Plan/usage, Resources (Getting started wizard, How it works, Plans), and
  **Danger zone** self-serve account deletion (live app only; type `DELETE`)
  stay below the tabs. No env-var names in the UI. Secrets are never shown.
  Reopen the guide via **Getting started**. Platform admins see a slim
  **Admin settings** page (tools + resources only — no Danger zone /
  outreach send setup).

## 4. Demo mode vs live mode

The app detects capabilities from environment variables (`config.ts`):

| Capability | No key (fallback) | With key (live) |
| --- | --- | --- |
| Search + enrichment | Realistic generated sample leads | Real web results (Firecrawl) |
| Drafting / editing / approval | Full | Full |
| Email send | Simulated + logged, never delivered | Delivered via Easy Resend, Maileroo, or BYO SMTP |

This is a hard product invariant: the whole UI works with zero keys. The
**Getting Started** wizard walks new users from fallback → live (search key,
email transport, real `OUTREACH_*` identity). Placeholder from-email / address
values are treated as incomplete in Settings even though config returns string
defaults.

## 5. How the code is arranged

Strict layering (never skipped — see the constitution):

```
Browser (components)
   │  fetch() via src/lib/client-api.ts
   ▼
Middleware (src/middleware.ts)         ← enforces auth on /app + /api (prod only)
   │
   ▼
API routes  (src/app/api/*/route.ts)   ← thin: build Ctx via getCtx() → service
   │
   ▼
Service layer  (src/lib/service.ts)    ← all coordination + plan/quota logic
   │                      │
   ▼                      ▼
Repository            Providers
(src/lib/db/*)        (search/*, outreach/*, email/*)
```

Every request is scoped by a **`Ctx { db, workspaceId, metered }`** built in
`src/lib/request-context.ts` (`getCtx()`): it resolves the Cloudflare D1 binding
(`src/lib/cf.ts`) and the session's workspace (Auth.js), then hands the service a
repository already scoped to that workspace. `metered` follows the D1 binding, so
the local JSON-store path is always unmetered/demo.

### Key modules

- **`src/lib/types.ts`** — `Run`, `Lead`, `Outreach`, statuses. Source of truth.
- **`src/lib/service.ts`** — `createAndRunSearch` (search + enrich + auto-draft),
  `draftOutreach`, `setOutreachDecision`, `sendApprovedOutreach`, board reads.
- **`src/lib/config.ts`** — the only place that reads `process.env`; exposes
  `getCapabilities()`.
- **`src/lib/db/`** — `LeadRepository` interface with two backends: `JsonStore`
  (a serialized read-modify-write JSON file store, the zero-key default) and
  `D1Store` (Cloudflare D1 / SQLite, the production backend). `getDb(binding?)`
  selects D1Store when a D1Database binding is passed (Workers runtime), else
  JsonStore. Schema lives in `migrations/` (`0001`–`0033`, Wrangler format).
- **`src/lib/search/`** — `runSearch()` uses Firecrawl (demo when no key / Load demo),
  scrapes/enriches to leads, and **falls back to demo data** on missing key or
  error. `enrich.ts` extracts emails/phones/blurb; `fit-score.ts` scores.
- **`src/lib/outreach/draft.ts`** — locale-aware template personalization
  (language from lead location). No auto compliance footer (ADR 0012). Swap in
  an LLM here without touching the approve/send flow.
- **`src/lib/email/`** — `sendEmail()` (workspace Resend / Maileroo / SMTP →
  platform Resend/SMTP → demo), domain health, and a rolling rate limit.
  per-minute `rate-limit.ts`.
- **`src/auth.config.ts` / `src/auth.ts`** — Auth.js v5. The `.config` file is
  edge-safe (Credentials for keyless dev only — used by middleware). `auth.ts`
  adds the D1 adapter, email/magic-link providers (SMTP then Resend), and
  workspace provisioning — **server only**, never imported by middleware.
  JWT sessions (ADR 0007).
- **`src/components/studio/`** — Studio UI: `Studio.tsx` orchestrates Search /
  Pipeline / Runs; `PipelineView.tsx`, `RunsView.tsx`, `SearchPanel.tsx`,
  drawer/table/map/card modules are separate.
- **`src/lib/plans.ts`** — single source of truth for plans, quotas, and the env
  var names holding Stripe Price IDs.
- **`src/lib/workspace.ts`** — workspace provisioning + lazy monthly usage reset.
- **`src/lib/billing/stripe.ts`** — Stripe client + plan↔price mapping (server
  only; secret key never reaches the client).
- **`src/lib/request-context.ts`** — `getCtx()` + `getWorkspaceSummary()`.
- **`src/lib/errors.ts`** — `QuotaError` (→ API 402).

## 5a. Auth, workspaces, plans & billing (commercial layer)

- **Auth is enforced only when `AUTH_SECRET` is set** (`config.authRequired()`).
  Local dev with zero keys → studio is open, unmetered (constitution Art. I.2).
- **Workspaces** are the tenant. `workspaceId` is on every Run/Lead/Outreach and
  every store query filters by it (ADR 0006). The `"local"` workspace is used in
  demo/dev.
- **Plans/quotas** (Free/Starter/Pro/Agency) are enforced in `service.ts` only:
  `createAndRunSearch` checks lead credits; `sendApprovedOutreach` checks the
  send quota *after* the approval gate. Over-limit throws `QuotaError` → 402,
  which the UI turns into an upgrade modal. Metered workspaces track usage on the
  workspace row (reset lazily monthly). ADR 0008.
- **Stripe**: `/api/billing/checkout`, `/api/billing/portal`, and
  `/api/webhooks/stripe` (signature-verified; entitlement written server-side).

### Data lifecycle

A `Run` has many `Lead`s; each `Lead` has at most one `Outreach`. By default everything is persisted to `data/db.json` (git-ignored — delete it
to reset); in production on Cloudflare Workers, `getDb()` receives a D1 binding
and uses `D1Store` instead. Pipeline/Leads respect the sidebar board filter
(**All** by default). Boards are user-created (ADR 0014 / 0023).

Board hydrate is **progressive + card-sized**: **100 leads per Pipeline /
Outreach lane** (CRM New still pages as needs-draft vs ready-to-send — an email
with no outreach row is needs-draft — then
Contacted / In Conversation / Closed / Not Interested), then the same
100-per-lane again in the background until the board is complete. The
Outreach screen shows that ready queue as a list and opens one lead, not those lanes. D1 `SELECT`s only
card columns (no about/notes/tags/fit/source). Rows on the wire omit
email bodies, blurbs, notes, tags, fit, source URL, and
journal note text (`detailLoaded: false`). Subject stays on the card.
Calendar still gets
id/date/kind/done for dots. Focusing a lead on Outreach, or opening the
drawer, fetches full detail via `GET /api/leads/:id`. Closed-lead
files are a separate `lead_documents` table / `data/documents/` folder
(`GET|POST /api/leads/:id/documents`, ADR 0038) so they never ride on
the board hydrate. Pipeline and Leads cards **window** the DOM (only on-screen rows mount).
Outreach mounts the one lead on screen.
Background pages are
a **leads-only** request (no run/summaries/lock) so paging stays cheap
with two people on the board. Pipeline’s 15s slim poll **does not cancel
or restart** that backfill — it only patches already-loaded rows. That GET (and
Pipeline’s 15s slim poll) is merged into the cached row via
`mergeSlimIntoCached` (`src/lib/lead-cache.ts`). Journal follow-ups are
unioned by id so a note added while the fetch is in flight does not
vanish. Contact methods are unioned the same way (dropped channels are
remembered so a toggle-off cannot come back). CRM stage, emails/phones,
and other drawer fields keep the cached value while a local write is
pending (`writePending`) or when the snapshot started before
`lastWriteAt` — the same flash class as the journal bug. Card-list rows
omit body/about/notes/journal text and keep the subject (`detailLoaded: false`); a
full GET prefers incoming journal notes so those bodies return. Empty
email/phone arrays on a non-stale snapshot are authoritative (bounce strip). Deleted
leads are removed from the cache immediately; later polls merge with
functional `setBoard` so they cannot resurrect a dropped id. Pipeline and
Outreach stay mounted after first visit so switching back is instant.

## 6. Guardrails baked into the flow

- `sendApprovedOutreach` claims `draft`/`approved`/`failed` (returns 409 if
  already sent, in flight, or not ready). An `uncertain` row after an SMTP
  timeout past DATA is never auto-retried. There is no separate Approve
  step — the Send click is the gate (ADR 0029). Shared-board editors send
  against the board owner's workspace; viewers get 403.
- Rate limiter blocks bursts (429) and protects deliverability.
- Contact-form automation (`/api/contact-form`) is a stub: 403 unless the
  off-by-default flag is set, and even then it only *simulates*.
- The `npm run smoke` script asserts these guardrails on every run.

## 7. Where to change things

| I want to… | Edit |
| --- | --- |
| Change what a good lead looks like | `src/lib/fit-score.ts` |
| Improve search quality / add a provider | `src/lib/search/` (see its doc) |
| Change the email copy | `src/lib/outreach/draft.ts` |
| Add an email provider | `src/lib/email/sender.ts` (+ `config.ts`) |
| Change persistence backend | pass D1 binding to `getDb()`; impl in `src/lib/db/d1-store.ts` |
| Restyle UI | `src/components/**` + `src/app/globals.css` (stay on-brand) |
