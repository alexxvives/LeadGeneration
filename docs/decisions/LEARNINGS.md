# Learnings Log

Append dated entries. Newest at top. Keep each entry short and factual.

---

### 2027-01-01 — Phone marketing header wraps “Open studio”
- At 390×844 the marketing CTA sat beside the logo with no `whitespace-nowrap`,
  so “Open studio” broke onto two lines and collided with the wordmark.
  A nowrap pill still covered the end of “mail”. On phones the CTA now
  lives in the hamburger menu. `/docs/mcp` chips scroll horizontally
  instead of wrapping.

### 2027-01-01 — MCP agent docs must match send, lock, and cap code
- Live `/api/mcp` blocks Python `urllib` default User-Agent with Cloudflare
  403 `error code: 1010`. Default curl from the same check reached Hermes
  (401 without a key). Docs still require a custom User-Agent.
- `send_lead_email` has no client idempotency key. A second call on a sent
  current row returns `Already sent`. `force` opens a new draft; it does
  not skip verify. `uncertain` is never auto-retried.
- MCP writes do not take the studio presence lock. `create_lead` /
  `bulk_create_leads` take the import bulk lock. MCP `userId` is
  `apikey_…`.
- Board `daily_send_cap` is enforced only while `followupEnabled` is true.
  `get_board_metrics.sentToday` sums workspace mailbox counts, so a board
  with no pool reports 0.
- Token mint is workspace-session scoped. `createWorkspaceApiKey` does not
  check an owner role.

### 2027-01-01 — Phone board chrome belongs on the large-title row
- A 56px bar above every large title wasted a row on 390×844. The title
  row now holds the view name, a compact board chip, and search.
- Opening a sheet focused the first control, so the More logo and stage
  close button painted the UA rectangle. Sheets focus the dialog panel;
  outlines stay on `:focus-visible`.
- Untracked dashboard metrics rendered as a column of dashes. Phone
  hides those rows and shows one empty card until the first tracked send.

### 2027-01-01 — Phone lead fields must shrink or the open icon clips
- A long website URL set the grouped field row to its min-content width.
  The section stayed 358px and `overflow: hidden` clipped the 44px open icon
  past the right edge. Field rows need `min-w-0` so the URL truncates and
  the icon stays on screen.
- Search is `?view=board` as well as `/app`. The phone tab bar treated only
  an empty view as Search, so More looked selected on the Search screen.

### 2027-01-01 — Phone toasts and search hits stay on screen
- A 28rem search-results list aligned to the right of the phone field hung
  36px off the left edge. On phones the list now matches the field width.
- Bottom toasts covered Outreach Send and the tab bar. Phone toasts sit
  under the status bar; desktop toasts stay bottom-right.
- The full-screen lead sheet covers that phone header, so a top toast hid
  the company name. While the sheet is open, phone toasts sit at the bottom.

### 2027-01-01 — Phone header search must own the top bar
- Expanding the 44px search field beside the view title and board pill made
  `.studio-root` scroll sideways even when `document.scrollWidth` stayed 390.
- While the search input is open, the phone header hides the title and board
  pill and lets the field take the row.

### 2027-01-01 — Phone studio needed a tab bar, not a hamburger
- At 390×844 the lead drawer header put the company field, trash, tree, and
  close X on one row, and stage / Reached via chips scrolled off-screen.
- Primary destinations now sit on a bottom tab bar. More holds the rest
  (Dashboard, Tasks, Calendar, Collaborators, Boards, Runs, Settings).
  Chips wrap. The drawer is a full-screen sheet with the name on its own row.
- A spacer under the studio pane keeps lists and Settings from sitting under
  the tab bar. Desktop sidebar and kanban stay as they were.



### 2027-01-01 — Lead drawer email row was taller because of min-h-11
- Other drawer fields use `px-2.5 py-1.5` and no minimum height. The email
  row and the old “Add another email” row also set `min-h-11` (44px), so
  those boxes rendered taller than Website, Phone, and Location.
- The email row now uses the same padding as the other fields. The add
  control is a plus button on the right of the email field.

### 2027-01-01 — Follow-ups need inbound mail, not just send webhooks
- Relify / LUMIA MX is Hostinger; AKADEMO MX is Zoho. Maileroo inbound
  routing cannot share apex MX with an existing mailbox host. Use a
  subdomain plus a Hostinger/Zoho forward. Hermes has no IMAP.
- Maileroo inbound posts use a one-time `validation_url`, not
  `x-maileroo-signature`. Event webhooks still need HMAC.
- Maileroo send returns `reference_id`. Threading needs the RFC
  `message_id` from the delivery webhook, stored as `rfcMessageId`.
- Relify has no mailbox pool. While follow-ups are on, the board daily
  cap (default 10) is the hard shared limit.

### 2027-01-01 — Contacted substages only on Maileroo boards with tracking on
- Resend and SMTP boards keep one Contacted column. A tracking board uses
  the same Stages / In conversation toggle, plus Contacted, to show Sent,
  Opened, and Clicked.
- Backfill writes `contacted_step` only when it is null. A later manual drag
  is not recomputed from old opens on the next request.

### 2027-01-01 — Demo `.example.com` addresses fail send hygiene
- `parseRecipientEmail` rejects `example.com` via `JUNK_EMAIL_HINTS`. Seeded
  demo leads can show the real-address error even when the address looks
  well formed. That check is intentional for live sends.

### 2027-01-01 — Pipeline card days are days since the last reply
- The rose clock on the card’s top right was the unresponsive marker: no
  note, call, send, or task in 14 days. It is removed from pipeline cards.
- The days counter now uses the newest `Reply received` journal date. With
  no reply it falls back to the first outreach `sentAt`, then `createdAt`.
  The number turns red when it is more than 10 days.

### 2027-01-01 — Contacted cards used an amber “no method” highlight
- The orange border and the amber dot before the title meant the lead was
  Contacted and had no contact method. They were not selection or staleness.
  Both are removed. A replied lead still uses the sky border and sky dot.

### 2027-01-01 — Unseen notes are per user; MCP journal lines start with AI:
- `lead_note_seen` stores `last_seen_at` per user and lead. A note is unseen
  when its `createdAt` is newer and `authorUserId` is not the viewer.
- Opening the drawer writes that timestamp. MCP `notes` now also appends a
  journal note, prefixed `AI:` with author `AI (<key name>)`.

### 2027-01-01 — Pipeline card days are days since the last note
- Alex asked for days since the last note, not last contact. The card counts
  the newest journal entry with kind `note`. Calls, sends, tasks, and
  follow-up reminders are ignored.
- Demo leads often have only a follow-up reminder and no note. The counter
  falls back to the lead created date so the card still shows a number.

### 2027-01-01 — Pipeline review: zoom, cards, search, add lead, deep link
- Column zoom is a header click, about 25% wider. Expand/Restore buttons and
  shrinking sibling columns clipped headers such as “In Conversation”.
- The card days counter uses last contact (`daysSinceLastContact`), not notes
  alone: journal touch, send, last email, or conversation-step placement.
- `/app?view=pipeline&board=` redirected to Search because the first-visit
  tour immediately replaced the URL with its welcome path (`/app`).
- Add lead used to POST a blank company immediately. The draft form creates
  the row only on Save.

### 2026-12-31 — Phone pipeline drops need pointer collision
- Desktop kanban drops worked with rectangle intersection because columns are
  large. Phone stage tabs are small, so a dragged card often never intersects
  the tab even when the finger is on it. `pointerWithin` plus disabling the
  hidden layout’s droppables made stage and conversation-step drops work.
- Ranked search must add a field boost only when that field actually matched.
  Adding the boost to a zero score made every lead a hit.

### 2027-01-01 — Signature UTMs, automatic opens, Postmaster
- Pitch HTML sanitizer strips `<a>` and hrefs. Per-lead UTM links must be
  applied after `toEmailHtmlDocument`, not stored on the draft.
- Apple owns `17.0.0.0/8`. Combined with `GoogleImageProxy` and a 10s
  prefetch window, missing IP/UA stays a real open.
- Google Postmaster verification for `itsrelify.com` is a DNS TXT
  `google-site-verification=…` copied from postmaster.google.com.

### 2027-01-01 — Relify stays at `sent` because Maileroo webhooks 503
- Live `POST /api/webhooks/maileroo` returns 503
  `MAILEROO_WEBHOOK_SECRET is required`. All 59 Relify sends are still
  `deliveryStatus: sent`; Relify has no bounce/reply rows. LUMIA/AKADEMO
  (Resend) do record bounces.
- Maileroo signs webhooks with HMAC `x-maileroo-signature`, not
  `x-maileroo-secret`. The send API tracking flag is the boolean `tracking`.
- Open rate uses delivered when any delivery webhook exists, otherwise sent.

### 2026-12-31 — MCP lead writes must go through updateLeadCrm
- `create_lead` / `update_lead` used to drop About, substages, and contact
  methods because the MCP handlers only forwarded a subset of drawer fields.
  Extra keys on a CRM patch must be omitted when undefined: D1
  `leadPatchToRow` treats `"aboutBlurb" in patch` as a write, so
  `aboutBlurb: undefined` stored NULL.
- Next action is the soonest pending `follow_up`, not a new column. Dates
  stay `YYYY-MM-DD`. Country flags can fall back to a country token in
  `location` so existing rows still show a flag without a data backfill.

### 2026-12-24 — MCP send is opt-in `email:send`
- `send_lead_email` and `send_test_email` reuse `sendApprovedOutreach` and
  `sendTestEmail`. REST `/api/send` stays session-only.
- `email:send` is never implied by `leads:write` or `outreach:write`.
  Default token checkboxes leave it unchecked.
- MCP send still stays inside the key workspace and strips secrets.

### 2026-12-24 — Settings MCP tab drops REST/API chrome
- The fourth Settings tab is labeled **MCP**. Hash `#agent-api-keys` still
  opens it. Token mint/revoke still hits `/api/workspace/api-keys`.
- Pitch and Sending tabs already follow the sidebar board, so the extra
  helper lines under those headings were redundant.

### 2026-12-24 — MCP stays stateless and send-free
- Workers isolates cannot keep MCP session memory, so `/api/mcp` speaks
  Streamable HTTP without `Mcp-Session-Id`. GET/DELETE return 405.
- Conversations in Hermes are `in_conversation` leads plus outreach rows,
  not a separate threads table. Mailbox health is `smtp_mailboxes`.
- `npm test` still runs `scripts/tests/*.test.ts` via esbuild, not Vitest.

### 2026-12-21 — Studio titles drop subtitles; Leads actions move up
- Page subtitles under studio titles repeated the nav label. Titles now stand
  alone on every `/app` view, including Settings.
- Leads Import lived on both Search and Leads. Search keeps the import card;
  Leads keeps Add lead and Export Excel on the title row. Find emails stays
  a backend path; the Leads toolbar button is gone.
- Outreach From and Lead history sat above the draft and crowded the composer.
  Send identity still lives in Settings and the lead drawer.

### 2026-12-21 — Settings tabs and Outreach chrome cleanup
- The sticky Settings board header duplicated the sidebar board. Tabs keep
  Pitch, Sending, Team, and Agent keys reachable without a long scroll.
- Outreach `?` collided with **Re-draft all** when it floated at the top
  right. It now sits in the composer footer beside **Next**.
- Search strategy copy used to describe scrape paths. User-facing Search
  copy stays about lead counts and emails.

### 2026-12-20 — Studio polish uses shared control tokens
- Pill CTAs with hover-scale made every view feel like a marketing page.
  Studio actions now use `btn-primary` / `btn-secondary` / `btn-ghost`
  (`rounded-lg`, 40px desktop / 44px phone) and cards use 12px
  `studio-surface`. `--radius-xl2` is 0.75rem so leftover `rounded-xl2`
  matches cards.
- Demo addresses on `.example.com` still fail `parseRecipientEmail`. Outreach
  Send stays disabled until the To field is a real address, so the `a`
  shortcut cannot focus that disabled button. That hygiene is unchanged.

### 2026-12-20 — Make primary was a silent no-op
- The studio PATCHes lead emails with a `base` snapshot. `mergeLeadPatch`
  treated `emails` as an unordered set, so reordering to put another address
  first merged back to the stored order. `updateLeadCrm` then saw no change
  and returned the old lead. Primary is `emails[0]`; there is no separate
  `isPrimary` column. The merge now keeps add/remove semantics and applies
  the patch order.

### 2026-12-20 — Settings Test Send used the wrong brand and a real lead
- Settings still had an Outreach profiles switcher, so the edited profile
  could drift from the sidebar board. Test Send then resolved
  `outreachProfilesJson.activeId` and filled `{company}` from a board lead
  (`CEU Sevilla` on an AKADEMO pitch).
- Test Send now requires the active `boardId`, uses that board’s profile and
  provider, and substitutes `TEST`. Settings rebinds panels when the sidebar
  board changes. Transient save/test/copy notes go through the global toaster.

### 2026-12-19 — Wave 3 follow-ups stay drafts until Send
- Sequence steps write extra outreach rows after the first human send.
  `pickCurrentOutreach` prefers the open follow-up draft. Drain skips
  `sequence_step > 0` so a Cron Worker cannot send a follow-up unattended.
- D1 `upsertOutreach` must persist `sequence_step` / threading columns;
  otherwise follow-up drafts lose `In-Reply-To` on the next read.
- Segment `subjectTemplate` has to win over the language subject, or a
  filled default subject hides the segment override.

### 2026-12-19 — Nested History button broke Outreach hydration
- The phone lead header was a `<button>` that contained the History
  `<button>`. HTML forbids that nest, and Next reported a hydration error.
  History now sits beside the expand control.

### 2026-12-19 — Slim board list hid Fit as zero
- `attachOutreach` slim rows forced `fitScore: 0` because Fit was unused in
  the studio. Wave 2 cards, the leads table, and the Outreach context strip
  show Fit, so the slim payload now keeps the stored score.

### 2026-12-19 — Settings subject field could not type spaces
- `canonicalTemplateSource` trimmed `subjectTemplate` for the controlled input, so
  every trailing space vanished on the next render. Editors now show the raw
  typed subject; drafting still trims via `subjectForLang`.
- StudioShell also injected `?board=` onto `/app/settings`, and Next.js then
  focused `<main>`. Settings no longer gets that URL rewrite.

### 2026-12-19 — Settings pitch autosave reloaded send settings
- `saveSenderProfile` always fired `OUTREACH_PROFILE_CHANGE_EVENT`. `SendSetupPanel`
  treated every event as a profile switch and flashed “Loading send settings…”.
  Reload send identity only when the active profile id changes.

### 2026-12-19 — SMTP DATA timeout must not look like a clean failure
- After the client writes `.` the server may already have the message. Persist
  `uncertain` and keep the mailbox daily slot. Outer SMTP timeouts must reuse
  the live phase, not reset to `connect`.

### 2026-12-19 — Workers `sanitizePitchHtml` cannot use DOMParser
- The old regex fallback let `<svg>`, `<iframe>`, `<img>`, and `javascript:`
  hrefs through. Sanitization is now an allowlist tokenizer on every runtime.



### 2026-10-19 — Unresponsive is a parked conversation strip
- The bar starts empty. A lead lands there only when someone drops it on Unresponsive. The 14-day clock still paints the red mark on the card.

### 2026-10-18 — Onboarding tree lives on the lead card
- The pipeline no longer has an Onboarding tab. A tree icon beside delete opens a vertical dialog for that lead.
- Tiles are short and click-to-fill. Teal is a task, amber is a decision, rose is “no le interesa”.

### 2026-10-18 — Onboarding does not page the board
- `GET /api/leads?steps=reviewing_contract,onboarding` returns only those conversation steps. The tree does not wait on lane backfill.

### 2026-10-18 — Onboarding checklist is a reserved custom field
- Path A / Path B checkboxes store step ids as JSON in `customFields.__onboarding`. Lead search skips that key so the blob does not match queries.
- The board only includes conversation steps `onboarding` and `reviewing_contract`.

### 2026-10-10 — Ctrl+Z died in the email body template
- The pitch field is a `contenteditable`, not a textarea. Every keystroke rewrote `innerHTML` to tint `{company}` / `{lead_name}` / `{location}`.
- Browsers drop the editing undo stack when script assigns `innerHTML`, so Ctrl+Z did nothing after the first character.
- Tint now runs when the field is idle (load and blur). Typing, paste, and bold/italic stay on the native undo stack.

### 2026-10-10 — Undrafted emails never entered the board list
- D1 lane paging used `o.status IN ('draft', …)`. A lead with no outreach row has NULL status, and `NULL IN (...)` is NULL, so `AND NOT NULL` matched no lane.
- Those rows stayed in `COUNT(*)` (AKADEMO shows 916) and out of every page. Phone-only imports still loaded, because `NOT hasEmail AND hasPhone` is true. The 417 October 3 emails, including Avante Oposiciones, did not.
- `COALESCE(o.status, '')` makes a missing row “not ready”. The JSON store already used the JS lane helper, which treated missing outreach as needs-draft.

### 2026-10-10 — Undrafted emails stay in the Outreach queue
- Imports still do not write a draft. Those leads were omitted from the queue, so Email could say “No drafted emails to send” while hundreds of addresses sat on the board.
- An email with no outreach row now stays in To contact, listed before drafted rows. The draft pane and the empty queue both offer **Draft all (N)**. Send is still one click per lead.

### 2026-10-09 — Send stays put if you leave the lead; Booksy support is not an email
- **Send and next** only moves the queue when the open lead is still the one that was sending. A click to another row during the request wins.
- `help.es@booksy.com` (and any `@booksy.com` address) is the platform inbox, not the business. `isSendableEmail` drops it, so a lead whose only address was that has no email. Prod D1 had 16 such leads, each with a phone; those addresses were cleared.

### 2026-10-09 — Outreach queue rows can delete a lead
- The To contact row is no longer one button. The name selects the lead; the trash asks once, then calls the same `deleteLead` path as the drawer. A nested button would have been invalid HTML.
- Deleting the open lead moves the selection to the next row (or the previous one at the end) before the row leaves the list.

### 2026-10-08 — LUMIA dead Canva link put back in the queue
- Prod D1 `lodestar-prod`, board `board_0d0b6430692147b5af04`. 476 sent rows whose body contained `https://canva.link/wq0yjgxt6lhutcs` (439 Contacted + 37 New) are drafts again: CRM `new`, lead status `queued`, `email` removed from `contact_method`. Other channels (form, Instagram, WhatsApp) stayed on 23 of them. Body link is now `https://canva.link/lzea65apqk0cl0l`.
- 4 in conversation and 4 not interested were not reopened. Their stored sent body still has the dead link.
- 70 other unsent drafts on that board had only the URL swapped. 64 of those stay Contacted, so they are not in the Outreach queue.
- Moving a lead back to New in the app is not enough while `outreach.status` is `sent`. The queue treats sent, or an `email` contact mark, as already contacted.

### 2026-10-08 — Outreach lead list is 30rem
- From `lg` the To contact column is `30rem` (double `w-60`). The draft stays `1fr`, so the extra width comes out of the email column. Below `lg` the list stays `w-60` so the draft is still readable beside the sidebar.

### 2026-10-08 — Outreach opens from a left list
- Uncontacted ready leads (drafted email, or phone-only) are a vertical list on the left. Clicking a row opens that lead’s facts and draft on the right. Previous / next stay centered in the top bar, across the whole view, so they are no longer pinned to the facts card.
- The list is windowed (`VirtualColumnList`) because a board can hold thousands of ready rows. `activeIndex` scrolls the selected row into view when previous / next moves it.

### 2026-10-04 — Outreach desk: wider lead, centered controls, one type spelling
- **First N → Review** is removed. The queue is every ready lead.
- Previous / next sit centered above the lead card. **Next** and **Send and next** sit centered under the draft. The lead column max is 33rem (about half again the old 22rem).
- **All types** groups `companyType` with a case-insensitive key. A mixed-case spelling wins when the board has one; otherwise the label is title case. Filtering still matches every case variant.

### 2026-10-04 — Outreach is a one-lead review, not a send list
- A flat list hid the draft. The page now shows that lead’s facts on the left and the email (or call) on the right. Send and next moves to the following lead. First N only shortens the pass.
- Send is still one click per lead (Art. I.1). A single button does not fire the next N emails.

### 2026-10-04 — Outreach dropped the Contact Draft and Contacted columns
- Those two columns turned the send page into a review board. This page is the next send or call. Sent mail already lives on Pipeline, Leads, Calendar, and the lead drawer, so a third copy of history only slowed the list.
- Imports still do not auto-draft. **Draft remaining (N)** is how those emails join the list. Search still drafts on the way in.
- The email row shows the subject, so the board list keeps `outreach.subject` and still drops the body.

### 2026-10-03 — Spreadsheet import drops the About column
- `importLeads` always stores `aboutBlurb` as null. A CSV About column never reaches the lead.
- The AKADEMO wave import wrote `about_blurb` in the D1 insert so the one-line description is on the card. The in-app importer still ignores About.

### 2026-09-23 — Conversation clock matches the step badge; tasks are aurora
- Pipeline keeps the bare rose clock. On a conversation card the clock uses the same round badge as the step mark (`h-7`, tinted fill, ring).
- Calendar task text is aurora. Notes stay amber, so a task is no longer the same orange chip as a note.

### 2026-09-23 — Quiet the stall mark and the calendar cell
- The unresponsive sentence in the lead drawer is gone. The rose wash on a pipeline card is gone too: a small rose clock sits at the card’s top right, on Pipeline and Conversations.
- Calendar day cells write notes and tasks as text. Follow-ups, calls, and sent emails are an icon plus a count in the top right. Month and year are centered.
- Collaborator cards do not show a follow-up chip.

### 2026-09-23 — Dev may not be on :3000
- `npm run dev` bound to http://localhost:3002 because 3000/3001 were already taken.
- Close-the-loop still means click the *running* studio, not a stale tab on another port.

### 2026-09-23 — Studio chrome shares one set of pieces
- Dashboard stage bars had their own palette (emerald, and amber on In
  conversation). They now use `CRM_STAGE_DOT`, the same dots as Pipeline.
- Page empties are `EmptyState`. Load failures are `ErrorBanner`. Section
  labels are `.kicker`. Kanban headers (Pipeline, Tasks, Outreach) are a
  sentence-case title plus an aurora count.
- Violet stays the follow-up reminder. Conversation steps use amber, sky,
  aurora, and mist — not emerald, and not violet on the contract column.
- Lead-info and note-action chips stay one scrolling row. Card titles that
  used to wrap (tasks) use `MarqueeText`.

### 2026-09-23 — Stop hook nudges a dirty tree, once
- Docs/rules alone still let an agent stop mid-change. `.cursor/hooks.json`
  runs `node .cursor/hooks/close-the-loop-stop.mjs` on agent stop.
- If `git status --porcelain` is empty (or the run aborted), it prints `{}`.
  If dirty, it sends one `followup_message` (`loop_limit: 1`). Fail open.
- `sessionStart` additional_context is unreliable on Windows; keep the always-on
  rule + AGENTS.md as the source of truth. cursor-ide-browser MCP is already
  available — do not add servers.

### 2026-09-23 — Close the loop is a Cursor rule, not a new process
- Shipping already lived in constitution Art. III.4, `AGENTS.md`, and
  `.cursor/rules/git-commit-push.mdc`. Agents still finished on a story.
- Always-on [`.cursor/rules/close-the-loop.mdc`](../../.cursor/rules/close-the-loop.mdc)
  points at those docs and names **cursor-ide-browser** as the UI validation MCP.
  A static screenshot is not validation. Dev is http://localhost:3000; auth is
  production-only. Do not deploy unless the task says to.
- UI/QA gates stay the existing skills: `lodestar-ui`, `dogfood`,
  `accessibility`, `adr-skill`. No new MCP servers. Cloudflare and Stripe MCPs
  stay for those tasks only.

### 2026-09-23 — Follow-up reminders are not a touch
- A done follow-up dated after the last note reset the 14-day clock. So did
  dragging the card into a step, because `conversationStepAt` was mixed in
  with real contact. A 6 Sep note stayed quiet after either of those.
- Reminders are excluded in every state. The step date only applies when
  there is no note, call, send, or task. An open task still hides the clock.

### 2026-09-23 — Where they are is tags, not a dropdown
- In Conversation in the lead drawer uses the same chip row as Contacted’s
  “Reached via”. One step stays selected; clicking another moves the lead.

### 2026-09-23 — Unresponsive is a flag, not a column
- Pending delivery is gone. Evaluating is pre-demo, then Waiting on demo,
  then Evaluating · post-demo, then contract and onboarding.
- A stalled lead stays in its step. The red clock is `isConversationUnresponsive`:
  not New, no open task, and the newest of journal / send / step date is
  older than 14 days (or In Conversation with no history).

### 2026-09-23 — Prod board GET 500 after conversation steps
- Live worker `listLeads` already selected `leads.conversation_step` and
  `conversation_step_at`. Prod D1 was still on 0039, so every lane query
  threw and `GET /api/board` returned 500. Apply migration 0040 before
  (or with) any deploy that reads those columns.

### 2026-09-23 — Double “Email sent” notes
- Two identical journal lines (same day, same “Email sent”, same initials)
  were not two sends. The drawer heal inserted a second row when the slim
  board payload had stripped the note body, and `mergeFollowUpLists` keeps
  every cached id — so collapsing the duplicate on the server put it back
  in the UI and the next save stored both.
- Collapse now runs on read, on merge, and on write. Bare same-day lines
  share `fu-email-{leadId}-{date}`. Opening a board or a lead compare-and-swaps
  the stored JSON when a duplicate was actually dropped.

### 2026-09-21 — Task cards, lead info icon, calendar density
- Removed the on-card task status `<select>` (drag between columns / edit sheet).
- Removed the (i) icon on pipeline lead cards; the whole card already opens info.
  Outreach rows open info on the row; company/email still open the composer.
- Studio/calendar/settings chrome: drop absolute-positioned Today/theme controls
  that overlapped at mid widths; keep `min-w-0` + `overflow-x-hidden` on fill views.
- Calendar day cells: filled today badge, selected ring, weekend/event fills;
  sm+ lists event chips in the remaining cell instead of tiny bottom-left icons.
  Dated journal notes now appear on the month.

### 2026-09-21 — LUMIA assignee picker still showed only Alex
- Prod D1 already had 3 people on LUMIA (owner + j.d.h.jharo + onaparadell).
  Studio loaded people from `filterBoardId ?? boards[0]`. Missing URL `board`
  fell back to **AKADEMO** (owner-only). Existing task `owner_user_id` still
  injected Alex. People fetch now uses the same `filterBoardId` as tasks;
  invites GET no longer fails the whole request when invite listing throws.
- Windows deploy: `npm run cf:deploy` still hits miniflare `spawn UNKNOWN`.
  Use `npm run cf:build` then `$env:OPEN_NEXT_DEPLOY='true'; npx wrangler deploy`.

### 2026-09-21 — Task assignee list = board owner + collaborators
- Assignee picker only showed the signed-in user because it built the list from
  `currentUser` + `board_members` via the wrong DB on shared boards, and the
  owner is never in `board_members`. Added `listBoardPeopleForUi` (owner +
  accepted members with auth names) on `GET /api/boards/:id/invites`.

### 2026-09-20 — Multi-assignee tasks + kanban drag
- `Task.assignees[]` stored as `assignees_json` on D1 (migration 0039); legacy
  `owner_*` mirrors first assignee for journal sync.
- New standalone tasks default to **Unassigned** until assignees are picked.
- Desktop Tasks kanban uses `@dnd-kit` drag between status columns (Pipeline pattern).

### 2026-09-20 — Tasks D1 migration + unassigned default
- Prod D1 was missing `0038_tasks.sql` → `D1_ERROR: no such table: tasks` on
  create. Applied via `npm run cf:migrate`.
- `createTask` was auto-filling `ctx.userId`/email even when UI sent null owner;
  standalone tasks now stay unassigned unless picked.

### 2026-09-20 — Tasks owner list includes you
- Owner dropdown was built only from `board_members` (invited collaborators).
  The workspace owner is not in that table, so alexx never appeared. Always
  prepend the signed-in user (email local-part / session name). Tasks page
  no longer shows or edits linked lead; Add task sits in the header top-right.

### 2026-09-19 — First-class Tasks (ADR 0039)
- `tasks` table mirrors journal `kind: "task"` via `journalFollowUpId`; backfill
  on first `GET /api/tasks` from existing lead/contact follow-ups.
- `hasPendingTask` / `waitingOnUs` use open `Task.status !== completed` plus
  legacy undone journal lines until backfilled.
- Calendar lists tasks by `deadline` (amber check); ONGOING skips rose overdue
  on day cells. Studio `?view=tasks` kanban at lg+.

### 2026-09-17 — Follow-up kind + Conversations sort
- `resolveFollowUpKind` demoted stored `follow_up` rows with custom copy /
  past dates to `note`, so journal tags lost strikethrough and card chips
  flickered. Trust explicit `follow_up` / `task` kinds; merge keeps them
  across slim polls.
- Pipeline / Conversations **Follow-up** chips are clickable like **Task**
  (`markNewestPendingFollowUpDone`). Conversations sort: open task first,
  then last contact (journal or `sentAt`).

### 2026-09-17 — Collaborator create is the same drawer
- A separate create modal plus `createRequestId > 0` re-opened the form every
  time ContactsView remounted (leaving and re-entering Collaborators).
- Create now uses `ContactDrawer` with `contact === null`; Studio holds
  `creatingContact` and clears it when leaving the view. Name blur/close with
  a name persists; empty close discards. Add Task matches the lead journal.

### 2026-09-17 — Modal stole focus on every keystroke in create forms
- `Modal` focus effect depended on `onClose`; inline lambdas from parents
  re-ran it on every controlled-input keystroke and jumped to the header ✕.
- Focus now runs once per `open`; tab trap stays separate. First field gets
  focus when the dialog has inputs.

### 2026-09-17 — Waiting on us is an open Task
- Removed the In-conversation **Waiting on us** switch. **Add Task** in
  Notes opens the green Task composer; an undone task is the hourglass on
  Pipeline / Conversations. Click the **Task** tag in the journal to mark
  it done (strikethrough stays; the hourglass clears when none are open).
- `waitingOnUs` is derived from `followUps` on read / CRM write — do not
  PATCH the boolean by itself.

### 2026-09-15 — Done follow-ups kept showing on cards
- Slim board polls lagged `done: false` and `mergeFollowUpLists` took incoming
  over the optimistic tick. Completed reminders now stay done across slim
  merges; Pipeline / Conversations chips use `followUpIsDone`.

### 2026-09-15 — Initials centering, channel row, drop Leads cards
- Author bubble: `tracking-wide` plus the font strut pulled initials off-center.
  Parent `text-[0px]` + inner `leading-none` / no tracking.
- Contact-method chips sit on one nowrap row under the label (not beside it).
- Leads layout is Table / Map only. Saved `cards` prefs fall back to table.

### 2026-09-15 — Journal names → bubble; Organic; search per view
- Journal copy is name-free: `Email sent`, `Missed call`, `Contacted via
  Organic`. Who did it is `authorName` + a mist/ink initials bubble after
  the date. `canonicalizeFollowUp` peels legacy “by …” / “— name” lines
  on read (and PATCHes when the drawer heals).
- Channel label is **Organic**, not “Organic / web”.
- Lead search clears when the studio view changes; it is not restored from
  sessionStorage.
- Conversation cards put title + location in one column so waiting/demo
  bubbles do not push the city down.

### 2026-09-15 — Invalid To, location parens, note authors, done follow-ups
- Resend rejects `your@email` (no TLD) and unquoted `Dr. Name <addr>`.
  `parseRecipientEmail` / `isSendableEmail` drop placeholders on send and
  CRM save. Display names with dots are quoted in `formatMailbox`.
- `shortLocation("… Barcelona (despatx 128, Planta 0.)")` was returning
  `0.)` because the floor aside survived the comma split. Strip
  parentheticals; treat office words and `0.)` fragments as non-geo.
- Journal lines stamp `authorName` and show an initials circle. Collaborator
  notes reuse the lead journal row (tag, date · body, edit/delete).
- Clicking the Follow up tag marks it done. Card chips use
  `pendingUserFollowUpCount` (undone only). Done reminders stay in the
  journal, not on Pipeline / Conversations cards.
- Collaborator cards are `article` + inner `button` with `items-start` so
  name/details sit top-left instead of stretching in the grid.

### 2026-09-13 — Waiting on us opens a Task, not Follow up
- Flipping **Waiting on us** on used to open the purple Follow-up composer
  (+7 days, “Follow up”). That is a reminder, not the work we owe.
- Journal kind `task` (green **Task** tag). Composer title: “What they
  expect from us”. Stays on the lead journal; Calendar still skips notes
  and tasks. Conversations cards preview task text with notes.

### 2026-09-13 — Card location: door + postal is not the city
- `shortLocation` treated `12` in `12, 08022 Barcelona, Spain` (or the
  no-comma form `12 08022 Barcelona`) as a geo part, so cards showed the
  street number + postcode. Split on postcodes, drop 1–4 digit house
  numbers, then city + country. Collaborator cards were using the raw
  address — they now call `shortLocation` too.
- Collaborator card name stays `items-start` / `text-left` at the top of
  the card. Grid rows stretch; centering the title in the cell looked
  like the name sat in the middle.

### 2026-09-13 — Drawer chrome + closed-lead docs
- Conversation cards only need “Follow-up”, not “Follow-up needed”.
- Phone Live is the pulse-dot + popover. Do not repeat “X is editing / Take
  control” in Pipeline or Calendar body copy.
- Sales-stage chips wrap on a phone drawer; `flex-nowrap overflow-x-auto`
  (wrap from `md`) keeps them on one row.
- Waiting on us already means “we owe them something” — flipping it on
  opens the existing Follow-up composer (no extra control).
- About belongs in the lead-info column, not a full-width footer under notes.
- Closed-lead files stay off the lead row (board payload). Metadata + bytes
  go through `/api/leads/:id/documents` (D1 BLOB / `data/documents/`). 4 MB cap.
- Studio skeletons must mirror chrome: no title/subtitle below `lg`; Pipeline
  and Outreach are tabs+list on phone; Conversations/Collaborators are cards
  (not the Pipeline kanban).

### 2026-09-13 — DatePicker / calendar menus under drawers
- `DatePicker` portals to `document.body` so drawer `overflow-hidden` does
  not clip the month. Drawers are `z-[1100]` (above Leaflet ~1000); the
  popover was `z-[80]`, so the calendar opened behind the sheet — click
  looked like a no-op. Use `z-[1200]` (below toasts at `z-[2000]`).
- Calendar month/year `GlassMenu` sat inside `lg:overflow-hidden` +
  `min-w-0` flex chrome and could clip the same way. Portal + same z-index.
- Escape on an open picker must capture-stop so the drawer does not close.

### 2026-09-13 — Phone top bar + city-only location
- Conversation location cannot be “last two comma parts”. Venue names
  (`Centro Médico Teknon`) and floors (`1er pis Figueres`) leak through.
  `shortLocation` now drops street / floor / venue and keeps city +
  country. Trim before stripping postcodes (` 08013 Barcelona`).
- Phone top bar is hamburger + title + optional live dot + search. Board
  picker belongs in the overlay sheet (same `BoardPicker` as the desktop
  rail). Search is portaled into `#studio-phone-search`.
- Live on phone is a pulse-dot next to the title, not a full-width bar.
  Tap opens who + Take.
- Phone Pipeline tabs stay one row (`flex-nowrap overflow-x-auto`). The
  on-card stage `<select>` fights the tabs — remove it; stage change is
  the tab list + the drawer.

### 2026-09-13 — Conversation / calendar chrome follow-up
- Waiting-on-us reads as a sparkle if we reuse `StarIcon`. Use a dedicated
  hourglass (`WaitingIcon`) on cards, pipeline, and the drawer toggle.
- Conversation location lived in a second `mt-3` button, so it sat too far
  under the title. One block: title+icons row, then location (`mt-1`).
- `whitespace-nowrap` marquees expand the card past the phone viewport
  unless the article is `min-w-0 max-w-full` and the scroll pane is
  `overflow-x-hidden` (overflow-y-auto implies overflow-x: auto).
- Native `type="date"` drops an OS calendar that ignores studio tokens.
  Use `DatePicker` (glass trigger + mini month). Calendar month/year are
  the same kind of custom menu.
- Phone used `phoneHeader` to unhide the desktop title stack so Live /
  Create board could appear — that also leaked space (and felt like a
  subtitle). Keep title+subtitle `hidden lg:block`; Live is a full-width
  bar on phone, a compact pill on desktop. Add collaborator belongs next
  to the title like Create board (`createRequestId`).

### 2026-09-13 — Conversations card chrome
- Conversation cards should not dump the full street address — reuse
  `shortLocation()` (city + country / state). Street stays in the drawer.
- Waiting / demo are flags, not footer copy. Show them on the title row
  only when on (amber hourglass, aurora monitor). Toggles stay in the drawer.
- Created date belongs bottom-left, not next to the pin. Long name /
  company / city use a ping-pong marquee (`MarqueeText`) so the card
  width does not clip them — respect `prefers-reduced-motion`.

### 2026-09-13 — Phone chrome follow-up (search / tabs / quota)
- Phone Leads chrome must be one row. Dual layout (`lg:hidden` vs
  `hidden lg:grid`) avoids hydration flash; search expands in place
  (`CollapsibleLeadSearch`) instead of a full-width field.
- Pipeline/Calendar share that search control. Do not leave an always-visible
  “Search leads…” input below `lg` — it pushes the kanban / month off-screen.
- Phone Pipeline tabs wrap (`flex-wrap`); `overflow-x-auto` hid Closed / Not
  interested behind a swipe users did not know to make.
- After removing the header UsageBar, first-time 402s surprise people. Reuse
  the existing toast + a Settings badge at ≥80% leads/verifies (or on 402).
  Gate on `workspace.metered` so demo stays quiet. UsageBar stays in Settings.
- Overlay with Admin + 11 destinations: tighten section gaps and fade the
  nav scroller. Keep Settings pinned above the profile card — no bottom tabs,
  no top-bar gear.

### 2026-09-13 — Home-screen icon + Collaborators nav
- Phone “Add to Home Screen” needs `apple-touch-icon`, a web manifest, and
  `appleWebApp` metadata — `app/icon.png` alone is only the tab favicon.
  Install name is **Hermes mail**. Icons live in `public/icons/` +
  `favicon.ico` / `apple-touch-icon.png`; manifest is
  `public/manifest.webmanifest`.
- Studio **Contacts** tab moved under Engage and labeled **Collaborators**.
  Route stays `?view=contacts`.

### 2026-09-13 — Wide studio + phone chrome
- Studio main is full-bleed (no `max-w-[90rem]`). Search form stays
  `max-w-5xl`; kanban/tables/cards use the remaining pane. Lead cards add
  columns at 1600/1920.
- Header `UsageBar` removed — quotas stay in Settings. Phone top bar has
  no Settings gear (overlay Account row + profile card with logout icon).
- Studio default theme is light (`DEFAULT_STUDIO_THEME`); stored preference
  still wins. Marketing stays dark.
- Phone Pipeline: no full-width “Move to…” under each card — compact stage
  select on the card. Calendar month is content-sized on narrow; day cells
  use dots instead of icon+count so 7 columns fit.

### 2026-09-13 — Studio overlay nav + phone layouts
- Sidebar is `hidden lg:flex`. Below `lg`, `StudioShell` is `h-dvh` column +
  top bar + labeled overlay (`StudioNavSheet` focus trap). Studio/settings
  children must be `h-full` (not a second `h-dvh`) or the top bar overflows.
- Pipeline/Outreach use CSS dual layouts (`lg:hidden` tabs vs `hidden lg:flex`
  columns) so hydration does not flash the wrong chrome. Cards on the
  narrow Pipeline list must **not** call `useDraggable` — they sit outside
  `DndContext`.
- Leads table preference is kept for desktop; below `lg` we show cards
  unless the user picks Table/Map this session (`narrowLayout`).

### 2026-09-13 — Conversation drawer chrome
- Lead info drawer no longer repeats the CRM stage pill above the name.
- About sits under the two columns so the blurb can use the full width
  (`Lockable` is `flex w-full` when locked, not `inline-flex`).
- In Conversation: no contact-method chips; Waiting / Demo are title-only
  switches on one row. Conversation cards show a waiting star and a demo
  icon when those flags are on, and preview notes only — not follow-up
  reminders.

### 2026-09-13 — Prod 500s until D1 0036
- Live `/api/board` and `/api/contacts` returned opaque 500s after the
  Conversation CRM deploy: D1 still lacked `leads.waiting_on_us` /
  `leads.demo_done` and the `contacts` table. `npm run cf:migrate` applied
  0036 and the queries succeed. Same class of miss as ADR 0014 (ship schema
  code and migrate in the same window).

### 2026-09-13 — Conversations flags, contacts, newest notes, silent bounce
- `ContactMethod` now includes `whatsapp` and `organic` (Organic / web).
- In-conversation leads: `waitingOnUs` (amber star on Pipeline / Conversations
  cards) and `demoDone`. Toggles live on the drawer and Conversations cards.
- Journal display is newest-first (`sortFollowUpsNewestFirst`); storage order
  unchanged. Slim follow-ups keep a 140-char preview on note / follow-up kinds.
- Contacts are a board-scoped table (ADR 0036), not leads. Follow-ups merge
  onto Calendar (`source: "lead" | "contact"`).
- Bounce UI removed (chip, toast, drawer button). Webhook still strips the
  address. Drawer delivery toggle is Delivered / Replied only.

### 2026-09-04 — Non-email contact stays in Outreach draft/send
- Phone / form / Instagram alone no longer move email leads into Outreach
  Contacted. They stay in Contact Draft / Ready until an email is sent (or the
  email channel is logged). Drawer Send stays available when an address exists.
- Phone-only logged contacts still land in Contacted.

### 2026-09-04 — Manual leads free; Agency grant; denser cards
- `createManualLead` no longer checks quota or calls `recordLeadUsage` —
  only search/import burn monthly lead credits. Studio Add Lead UI matched.
- Migration **0035** sets every existing workspace `plan_id` to `agency`
  (new signups still start free).
- Leads cards: dropped the “Open →” footer, tighter padding/gaps, 4 columns
  at ≥1280px so more cards fit on screen.

### 2026-09-04 — Drawer notes stayed blank after slim hydrate
- Card/list rows strip journal note bodies (`slimFollowUpsForList`). LeadDrawer
  merged those empty strings with the full GET using default
  `mergeFollowUpLists` (prefer cache), so note text never updated until remount.
- Fix: `preferIncoming: true` once `detailLoaded === true`. Treat anything other
  than `detailLoaded === true` as still loading (skeleton). Manual create returns
  `detailLoaded: true` so new leads skip a useless GET.
- Contact prompt Cancel now moves the lead back to New (not only “Skip details”).
- `ContactMethod` gained `instagram` (API zod, import labels, Outreach/Pipeline UI).

### 2026-08-25 — Locked board: disable buttons, don't hide them
- When another user holds the board lock, write controls (Add lead, stage
  picker, delete, Send, Draft all, calendar follow-up ticks) stay visible and
  `disabled`. Hover (wrapper `title`, because native disabled skips pointer
  events) explains they must **Take control**. Calendar sidebar also names
  the live editor. Pipeline drag is off for the same reason.

### 2026-08-25 — Re-draft all, calendar counts, no Default board
- **Re-draft all** lives on Contact Draft. It rewrites Ready emails and also
  drafts remaining Contact Draft leads (Draft all stays for remaining-only).
- Follow-up Save needs a date only — empty note + date change must persist.
- Calendar: search bar, per-kind counts on day cells and sidebar titles,
  no extra “Missed” chip next to the company name.
- Empty boards named Default are deleted (migration 0034 + `ensureDefaultBoard`
  heal). New workspaces and the tour never create one.
- Studio nav uses lucide-animated icons; parent hover (`useIconMotion`) so the
  whole row animates, not only the glyph. Dense lists stay on `icons.tsx`.

### 2026-08-25 — Pipeline search kept empty columns spinning
- Column empty state used unfiltered CRM `stageCounts`. A search with no
  hits still had count > 0, so those lanes showed card skeletons forever.
- Skeleton only while backfilling with no search. Search misses show
  “No matching leads.” and a 0 badge. Drawer GET now skeletons About,
  notes, and email body instead of an empty “No notes yet” flash.

### 2026-08-25 — 423 lock poll showed no leads for the other user
- Heartbeat `POST /api/boards/:id/lock` returned 423 when someone else was
  live. Chrome logs that as “Failed to load resource”. The effect depended on
  the `boards` array, so every Pipeline poll released+reclaimed the lock.
  If summaries omitted the shared board, refresh replaced the list with the
  viewer’s empty workspace.
- Heartbeat is now 200 `{ lock, acquired }`. Effect deps are “boards ready /
  id known”, not array identity. Board GET resolves shared access by id
  before listing leads. Orphan heal is LIMIT 1 + UPDATE, not `SELECT *`
  of the whole workspace (that made two-user loads extra slow).

### 2026-08-25 — 2400-lead boards were loading drawer data on every card
- Board hydrate used `SELECT l.*` then nulled about/notes in JS, so D1 still
  read blurbs, fit reasons, tags, source, and full journal text for every
  page. Draft subjects travelled with each outreach row. Pipeline/Outreach/
  Leads cards then mounted every row in the DOM.
- List queries now `columns: "card"` (skip about/notes/tags/fit/source).
  Wire payload drops body/subject, blurbs, and journal note text (keep
  id/date/kind/done + missed-call prefix). Drawer GET restores bodies.
  Full GET prefers incoming journal notes so empty slim notes cannot stick.
  100/lane (was 50). Pipeline, Outreach, and Leads cards virtualize.

### 2026-08-25 — Delete stayed; hydrate never left page 1
- Optimistic delete filtered `board.leads`, but Pipeline’s 15s `refresh()`
  incremented the paging gen, cancelled backfill, and merged from a stale
  snapshot — the row came back until a full reload. Soft merge now uses
  functional `setBoard` + dropped ids; delete does not bump gen.
- The same gen bump restarted hydrate from offset 50 every 15s. With two
  users (slow D1) no chunk finished, so the spinner ran forever and later
  batches never appeared. Soft poll skips while paging; only board switch
  / search / import replace the list. Chunk GETs skip run/summaries/lock.
  `ORDER BY` now ties on `l.id` so OFFSET pages don’t repeat.

### 2026-08-24 — Contact Draft = no draft; Ready = has draft (no Approve)
- A `draft` status stayed in Contact Draft until Approve, so drafted copy
  never showed in Ready. Re-draft all only targeted Contact Draft `draft`
  rows, so Ready emails were skipped.
- Lanes now treat `draft|approved|sending|failed` as Ready. Send claims
  those statuses (ADR 0029). Draft all still fills missing copy; Re-draft
  all sits on Ready and rewrites existing drafts.

### 2026-08-24 — Board invites hid after 14 days while still pending
- `listPendingInvitesForEmail` filtered `expires_at > now`, and accept
  revoked expired rows. Owner Boards still listed them (no expiry
  filter). LUMIA invite to `onaparadell@gmail.com` (created 2026-07-21,
  expired 2026-08-04) stayed pending but was invisible to Ona.
- Invites no longer expire (ADR 0028). Live D1 pending `expires_at`
  bumped so the current Worker shows the card before deploy.

### 2026-08-19 — Sent today / ~N/day was workspace-wide, not per inbox
- Contacted counted every send in the workspace and used one mailbox-age
  blob, so LUMIA’s 25 sends showed on Akademo. Count now follows the
  active board’s outreach profile (ADR 0027). Age is per profile too;
  new domains start at ~20/day until Settings → mailbox age is set.

### 2026-08-19 — After Draft all, the same control becomes Re-draft all
- Hiding the button once every Contact Draft had a draft removed the
  profile-change bulk rewrite. Keep **Draft all** for remaining first
  writes; when none remain, swap the label to **Re-draft all**.

### 2026-08-19 — Sign-off editor: clicks hit Bold; `&amp;` on screen
- Settings wrapped **Email sign-off template** in a `<label>`. A label’s
  first labelable descendant is the Bold toolbar button, so clicks never
  placed a caret (same trap as the draft drawer). Use a `div`.
- One-line sign-offs store `Co-founder &amp; CEO` with no tags.
  Reloading treated that as plain text and escaped again → visible `&amp;`.
  Parse entity-only strings as HTML; collapse leftover `&amp;amp;`.

### 2026-08-19 — Draft all stayed visible after every lead was drafted
- Contact Draft **Draft all** treated any non-sent email lead as a target
  (including existing drafts) so a profile change could redraft everyone.
  After a successful pass, leads stay in Contact Draft as `draft`, so the
  button never disappeared.
- Show and run **Draft all** only for leads that still need a first write
  (no outreach, or `rejected`). Redraft remains per-lead in the drawer.

### 2026-08-19 — Stale GET/poll overwrote optimistic CRM (same class as journal flash)
- Journal merge-by-id was not enough. `mergeSlimIntoCached` still preferred
  incoming `crmStage` / non-empty `contactMethods` / `...incoming` company
  fields, and returned slim rows wholesale when `detailLoaded` was false.
  Drawer `useEffect` copied those props into local stage/chips, so Phone /
  stage / drag jumped back until PATCH or the next poll.
- Stamp `lastWriteAt` + `writePending` on optimistic CRM writes. Ignore GET/
  poll snapshots while a save is in flight — including polls that *start*
  after the click (the previous `fetchStartedAt < lastWriteAt` check missed
  those). Older PATCH responses (`writeAt` behind `lastWriteAt`) are ignored
  the same way. Contact methods union by value (`mergeContactMethods`) and
  remember dropped channels so a slim `[]` cannot resurrect a toggle-off.
  `applyServerLead` only overlays patched + derived fields. CRM PATCHes are
  queued per lead and rebased from the latest cache so a heal cannot
  last-write-win over a note the user just added.

### 2026-08-19 — Deleted leads stayed until the next poll
- Optimistic delete already filtered `board.leads`, but an in-flight
  `refresh()` captured the old list and, on return, merged the still-present
  server row back in. Soft merge also *appends* unseen ids, so the card
  reappeared until `leadsTotal` shrank a few seconds later.
- Remember dropped lead ids for the session, cancel in-flight backfill,
  merge from the post-await cache, and never append a dropped id.

### 2026-08-19 — Notes/follow-ups flash then reappear
- Adding a journal row updated local drawer state immediately, then
  `ensureLeadDetail` (in-flight `GET /api/leads/:id`) or a slim board poll
  replaced the lead with a snapshot from before the save — the row vanished
  until the PATCH landed. Slim merge also skipped follow-ups when
  `detailLoaded` was still false (`return incoming`).
- Merge journals by id (`mergeFollowUpLists`): keep optimistic rows, append
  server-only rows (e.g. Reply received), remember deleted ids so a stale
  snapshot cannot resurrect them. Drawer sync no longer clobbers a longer
  local journal.

### 2026-08-19 — Click Email again logs another send today
- Email chip was a toggle: second click turned the method off. It now stays
  on and opens a journal composer prefilled `Email sent by {name}:` (same
  pattern as Phone). Save / Skip details writes a new dated Email line —
  multiple named sends on the same day are kept. Collapse only drops a
  bare `Email sent` when a named line already exists that day.

### 2026-08-19 — Missed-call journal text matches other notes
- Gray was only for the **Missed** tag (vs sky **Call**). The date + body
  used `text-mist-500` / `text-mist-400`, so the line looked dimmer than
  notes. Journal body now uses the same `text-mist-300` / `text-mist-100`
  as other notes.

### 2026-08-19 — Missed call still shows the Pipeline phone icon
- Missed call is journal-only and stays in New / Ready (no `contactMethods`
  phone, so Outreach does not treat it as Contacted). Pipeline hid method
  icons on New, so misses were invisible on the board. Show the phone chip
  when a `Missed call by …` journal line exists.

### 2026-08-19 — Missed call note has no trailing colon
- One-click missed call reused the connected-call prefix (`…by {name}: `),
  so the journal showed `Missed call by alexxvives:`. Write
  `Missed call by {name}` when there is no extra body. Migration **0033**
  plus parse/heal strip a leftover trailing colon.

### 2026-08-19 — Backfill bounced addresses still on the lead
- Bounce webhook (Aug 4–7) set `delivery_status=bounced` and reverted CRM to
  New, but strip-on-bounce landed later. Handler only ran on the *transition*
  into bounced, so rows like **Academia Albert** kept `info@academiaalbert.es`
  on `lead.emails` and `outreach.to_email`. Outreach also prefers `toEmail`,
  so even leads with `emails: []` still looked like they had an address.
- Migration **0032** strips the bounced recipient and clears leftover
  `to_email`. Handler is now idempotent; Outreach ignores bounced `toEmail`.

### 2026-08-19 — Strip legacy “Contact registered” notes
- Empty-channel journal fallback wrote `Contact registered` (optionally
  ` — {name}`). Three prod leads still had it. Migration **0031** deletes
  those rows from `leads.follow_ups`; parse/heal also drop them.

### 2026-08-19 — Lead info card wider; notes closer to 50/50
- Info drawer max width `61rem` → `67.1rem` (+10%). Grid split
  `1.15fr / 0.85fr` → `1fr / 1fr` so notes have equal horizontal room.

### 2026-08-19 — Calendar overdue legend; pipeline cards drop website
- Calendar legend keeps type icons centered; **Overdue** is pinned to the
  bottom-right so it is not read as another event kind.
- Pipeline kanban cards show company + status chips only — no website host.

### 2026-08-19 — Calendar strikethrough is follow-ups only
- Calls/emails/notes are stored `done: true` so they are not open reminders.
  Calendar was applying `line-through` to any `done` event. Strike only
  ticked follow-ups.

### 2026-08-19 — Journal tag column; Add Note amber; Missed gray; overdue square
- Notes journal tags share a fixed width so date/body lines up under Follow up.
- **Add Note** header is amber; **Missed** tag (and header) are mist gray.
  Journal date/body use the same mist-100 / mist-300 as other notes.
- Overdue days use a rose selected-day square; calendar icons stay violet.

### 2026-08-19 — Follow up tag in drawer; overdue calendar days
- Lead drawer journal: every line gets a kind tag (purple **Follow up**, not a
  checkbox). Sort is chronological (oldest first). Tick done only on Calendar.
- Calendar paints a day rose when it has an open follow-up whose date is at
  least one local day before today.

### 2026-08-18 — Note chip amber; outreach hydrate spinner; map zoom
- Pipeline / drawer / calendar **note** tags are amber again (`bg-amber-400/15`),
  not gray — follow-ups stay violet.
- Outreach column titles show a spinner while the board is still paging in.
- LeadMap was resetting `didFit` and the loading overlay on every hydrate
  `leadKey` change, so zoom jumped as pages landed. Fit/skeleton now only
  reset on board or location-hint change; extra pins merge in place.

### 2026-08-18 — Missed call one-click; note edit; lane hydrate
- Missed call from Notes saves immediately (prefix only) — no “Stays in Ready”
  banner, no textarea. Connected-call composer caret starts after
  `Phone call by {name}: `.
- Journal lines are editable (pencil), not delete-only.
- Outreach Draft/Ready action icons: 24×24 hit target, 10px glyphs (~60% of
  the previous 32px / 14px).
- Board hydrate takes **50 per lane** (Contact Draft, Ready, Contacted,
  In Conversation, Closed, Not Interested) then repeats in the background,
  so thin columns aren’t empty while New backfills.

### 2026-08-18 — Calendar marks, outreach icons, notes ≠ follow-ups
- Calendar day cells used 6px dots — swapped to mail / phone / calendar icons
  so a day with activity is scannable.
- Outreach Review / Approve / Send / Call were still text labels; they are
  icon-only (eye / check / paper-plane / phone) with `aria-label` + title.
- Pipeline “N follow-ups” was counting legacy journal comments. Before the
  Note vs Follow up split, drawer notes were stored as `kind: follow_up`.
  A follow-up is only an explicit reminder (default “Follow up” copy, a
  future date from the Follow up control, or “Reply received”). Everything
  else is a **note**. Opening the lead heals stored kind.

### 2026-08-18 — Outreach icons, notes vs follow-up, name hygiene
- Outreach Contacted channel tags went back to **icons** (mail / phone / form),
  matching Pipeline cards. Text "Email"/"Phone" chips were too loud.
- Pipeline was labeling journal comments as **"1 follow-up"** (legacy rows with
  no `kind` inferred as reminders). Notes now show **"1 note"**; **pending
  follow-ups** are a separate **violet** chip (calendar + label). Calendar
  follow-up dots/chips match. Violet is a status color on ink, not purple-on-white.
- Company/contact names: strip emojis and quotes/`™`/etc. Keep letters (ñ),
  digits, spaces, dots, hyphens. Applied at scrape, import, CRM edit, and a
  one-shot persist when a board (or run) is loaded.

### 2026-08-18 — First-run “what next” (search / call / empty)
- Optional location blocked **Find leads** until you picked a geocode
  suggestion (`locationConfirmed`). Typed text is kept and submit is allowed.
- Ready **Call** moved to Contacted before the note. A composer **Missed call**
  then left a Missed tag on Contacted. Call now opens the log only; Save / Skip
  details = Contacted; Missed = journal, stay Ready. Contacted column no longer
  shows a Missed status chip.
- Local `!authRequired` auto-opened the sign-in overlay after session resolve
  and interrupted Search. Implicit guest; Sign in stays on the account card.
- Extra clicks: board picker skipped when the sidebar already has a board;
  Saved ICPs box no longer appears on the first keystroke; Search is first in
  the nav; empty Pipeline / Outreach / Calendar / Leads have a Find leads CTA.

### 2026-08-18 — Calendar height + sidebar 10%
- Calendar `pb-6` on a `flex-1` child was clipped by the studio’s
  `overflow-hidden` shell — the month grid’s min-heights overflowed the
  viewport, so padding sat off-screen. Constrain the view to remaining
  height (`min-h-0`), stretch the day cells, gutter via the parent `pb-6`.
- Day-detail pane stretches to the calendar card (`items-stretch`, no max-h).
- Legend under the grid, centered; month/year centered at the top.
- Sidebar width 18.4rem → 16.5rem (~10%).
- Board cards: dropped the **Verify before send** switch (still in Settings).

### 2026-08-18 — Missed call stays in Ready
- Ready column “Missed” looked like a status tag and moved the lead to
  Contacted. Removed it. Log a miss from the info drawer Notes
  (**Missed call**) — journal only, CRM stage stays New / Ready.
- Notes header: **Add Note**, **Follow up**, **Missed call**.
- Sidebar: less padding under the logo and a tighter Board + account block
  so nav items get more room. Calendar: extra bottom margin so the grid
  isn’t flush with the screen.

### 2026-08-18 — Bounce ≠ follow-up; notes vs reminders
- Bounce: delete the address, move email-only leads back to New / not
  Contacted. Do not journal a follow-up. Outreach `isContacted` ignores a
  bounced send unless they were reached by phone/form.
- Phone-call text (`Phone call by …`) stored as `kind: follow_up` showed a
  checkbox. Resolve kind from the note text so it tags as a Call.
- Notes composer: **+ Note** (today, free text) vs **+ Follow-up** (date +7d,
  text “Follow up”). Dropped “Dated follow-ups appear on Calendar” and the
  draft “Sent · timestamp” line.

### 2026-08-18 — Call notes vs email notes; missed calls
- Toggling both email + phone used to write one “Contacted via email, phone”
  line. Journal only the channel just added; phone never auto-writes — the
  drawer prefills `Phone call by {user}:` (or `Missed call by {user}:`).
- Outreach Contacted: drop the Sent timestamp; show Email and Phone tags.
- Ready phone-only: Call + Missed. Sidebar nav ~15% smaller. Type filter
  chevron uses ChevronDownIcon (the ▾ at 10px was the tiny arrow).

### 2026-08-18 — Calendar tab from dated notes
- Follow-ups are the existing `Lead.followUps` JSON journal (no new table).
  User notes from the drawer get `kind: "follow_up"`; sends get `email`;
  phone contact logs get `phone`. Legacy rows infer kind from note text.
- Calendar reads slim board leads (follow-ups already on the list payload).
- Pipeline “N follow-ups” badge now counts only user reminders (`isUserFollowUp`),
  not “Email sent” / “Contacted by phone” activity lines.
- Agent rule: push to GitHub after every completed change (`AGENTS.md`).

### 2026-08-18 — Hide fit UI; delete from drawer; collapse “Email sent”
- Fit meter / % / “Why this score” removed from Pipeline, Outreach, Leads
  table, cards, and the info drawer. Score still stored; not used to rank.
- Info/draft drawer: trash → confirm Delete lead (same control on Pipeline,
  Outreach, Leads, Map).
- Duplicate notes: drawer heal required exact `"Email sent"`, so after the
  alexxvives backfill it appended a second row. Collapse to one
  “Email sent by {name}” per day; D1 cleaned the same way.

### 2026-08-18 — Fit score “wir, wir, wir” + dead import websites
- Imported LUMIA lead `awirutmasajebarcelona.com` scored **56%** with reasons
  “Strong niche match (wir, wir, wir) / Phone / Has a website”. Site HEAD
  times out. Import never fetches URLs (Worker budget). Search now drops
  timeout/down origins; import still trusts the spreadsheet URL.
- 56 = **50 fake niche** + 4 phone + 2 website. “wir” was a 3-letter pitch
  token (German *we*) substring-matched inside `awirut…`. Tokens were not
  de-duplicated, so one hit printed three times. “Weak niche signal (uns)” is
  the same bug (German *us*, or any 3-letter syllable inside a longer word).
- Pitch-as-niche used the first 200 chars of the sales email, stuffed into
  `hay.includes(token)`. Tags from search echoed the query, so live search
  also got a free strong match. Fix: whole-word tokens, min length 4, no URL
  / tag hay, pitch reduced to distinctive words.
- Retroactive D1: email-contacted leads in alexxvives’s workspace now have
  `contacted_by_name = alexxvives`; notes “Email sent” / “Contacted by email”
  appended with that name. Stored fit scores stay until a field edit (except
  the awirut sample row, rescored to 1%).

### 2026-08-08 — Hygiene cleanup: Pro/Gmail + Zeruh alias gone
- Deleted Pro mailbox stack (`/api/mailbox*`, `mailbox.ts`, Gmail branch in
  `sendEmail`). Easy SMTP (Hostinger) kept. ADR 0026 supersedes 0010.
- Removed `/api/providers/zeruh/usage` alias; verify = `/api/providers/verify/usage`.
- Safe deletes: ProfilePicker, identity.ts, root LUMIA dumps, `.firecrawl/`,
  tracked `scripts/.wrangler/tmp`, stale `AUDIT_REPORT.md`.
- Board chrome: `getLatestRun` LIMIT 1 instead of full `listRuns()`.
- `NODE_ENV` via `env.isProduction()` in `config.ts` (cf + middleware).

### 2026-08-07 — Contacted “register” flash; per-board verify
- Temporary “How contacted? — open to register” on every Contacted row: 
  `mergeSlimIntoCached` used `incoming.contactMethods ?? prev` so a slim `[]`
  wiped real methods. Prefer non-empty; also skip needsMethod when
  `outreach.status === "sent"`.
- Verify is per-board (`boards.email_verify_enabled`, ADR 0025). Settings
  switch still looks the same — writes active sidebar board.

### 2026-08-06 — `verify_error` ≠ credits; studio UI prefs in sessionStorage
- `verify_error` / now `verify_timeout`|`verify_network` means the Worker→MEV
  `fetch` threw (timeout/abort/network). Credits show as MEV `status:false`
  with a message — not this code path. User Wi‑Fi does not affect prod
  (call is server-side); only local `cf:preview`/`dev` uses the machine’s net.
- Studio: keep Leads mounted like Pipeline/Outreach; persist search / stage /
  type filter + layout in `sessionStorage` (`hermes_studio_ui`).

### 2026-08-06 — Soft verify D2 false positive; drawer focus steal
- MEV `Invalid email (D2)` soft-blocked a real address that Resend then
  delivered — expected; soft-block + Send anyway is correct. Warn modal now
  shows the recipient email + short false-positive note.
- Lead drawer: focus-trap `useEffect` depended on `subject`/`body`/`toEmail`,
  so every keystroke re-focused the first button (close X). Trap now mounts
  once per `lead.id`.

### 2026-08-06 — Send 400 was Invalid MEV key + Zeruh masking it
- Prod outreach errors: `verify_provider_failed:verify_http_401`. That 401 was
  **Zeruh fallback**, not “100 free/day ran out”. MEV with a bad key returns
  HTTP 401 + `{"status":false,"message":"Invalid API Key"}`; we then called
  Zeruh (`MAILEROO_VERIFY_API_KEY`) which also 401’d and overwrote the reason.
- Free tier is fine once the key is valid. Keys do not expire from our code —
  the Wrangler secret value is what MEV rejected.
- ADR 0024: remove Zeruh entirely; surface MEV’s message on hard-fail.

### 2026-08-06 — Verify toggle ↔ D1 is linked; column was off
- Path is correct: Settings switch → `PATCH /api/workspace/settings`
  `{ emailVerifyEnabled }` → `updateWorkspaceEmailSettings` →
  `workspaces.email_verify_enabled`. Insider had `0` (toggle off), not a
  broken wire. Toggle now echoes confirmed DB value + `router.refresh()`.
- Fail-open MEV results no longer cached; MEV→Zeruh fallback; provider fail
  with verify on → hard error. Resend webhook Settings note removed.

### 2026-08-06 — Send toast UX, DMARC optional, verify fail-open visible
- Lead drawer Send closes immediately; progress is toast-only
  (`Verifying…` → `Sending…` → `Sent`). Toast timers clear by key so replace
  doesn’t race-dismiss the final message.
- DMARC soft row is `optional` — amber “recommended”, not a red failure;
  SPF+DKIM remain the ready gate.
- Verify toggle: removed “Email verify off.” copy.

### 2026-08-06 — Full-platform audit fixes (trust + state + polish)
- `draftOutreach` now refuses `sent`/`sending` (same as `editOutreach`) — API
  hole could reopen send audit trail.
- Pricing Annual toggle removed until Stripe annual Price IDs exist.
- `canSendEmail` no longer ORs connected mailbox while send path is Easy-only.
- Soft-merge: prune/reconcile when totals shrink or board fits one page; clear
  sticky board on delete; import dedupe scoped to target board (no cross-board
  relocate). Warmup warn uses server `sendsToday` + local softCap recommend.
- UX: replaceable send toasts, Ready channel reset on board switch, mobile board
  sheet, Pipeline stage `<select>` + KeyboardSensor, drawer/auth focus traps,
  location combobox keyboard, Runs → open run on Leads.

### 2026-08-06 — Default undeletable + non-blocking verify send
- D1 `deleteBoard` had `AND is_default = 0`, so legacy Default boards could
  never be removed via the API (ADR 0023 intended the opposite). Guard removed.
- Empty Defaults deleted in prod D1 for alexxvives + admin workspaces.
- Outreach send: concurrent busy ids + “Verifying {email}…” / “Sent to…”
  toasts; UI stays usable while MEV runs. Board switch resets type/search
  filters and hydrates so Outreach doesn’t stay empty until hard refresh.

### 2026-08-06 — Single-board sidebar; SMTP off UI; geocode prefetch
- Board picker no longer offers “All boards” — always one board (profile follows).
- Search profile select removed (“No profile — review only” meant skip drafts).
- Easy send UI: Resend/Maileroo only; API key sits beside the toggle. SMTP
  still in types/backend for legacy rows.
- `prefetchLeadGeocodes` warms Nominatim/D1 cache (originally Pipeline/Leads;
  as of 2026-08-07: any studio page).

### 2026-08-06 — Map pins, no Default board, bounce UX, MEV catch
- Map: only pin leads geocoded from their own `location` (street first; city
  after street pending clears). Badge shows “N leads remaining to be mapped…”.
- No auto Default board (ADR 0023). Search/import must pick or create a board.
- Boards card: removed Outreach profile / “Fill in Settings” (edit in Settings).
- Bounce: no rose card highlight — “Bounced” pill beside fit; strip bounced
  address from `lead.emails` and note it on the follow-up.
- MEV on `general@ingenerosdelestado.es`: Status Invalid + Disposable_Domain
  (toxic D6) → hardFail — verify-at-send would have blocked. Resend bounce
  webhooks can arrive hours–a day later (deferral / ISP feedback loops).

### 2026-08-06 — Easy-only send + skeleton UI pass
- Removed Pro mailbox toggle from Settings; `resolveSendPath` always Easy.
- Rebuilt studio loading skeletons to mirror real layouts (Outreach rows,
  Pipeline 4-col + parked, Search form, Admin users table, Settings sections).

### 2026-08-06 — Profiles only via boards + map street refine
- Settings: no New/Delete profile — board create owns the empty profile; board
  delete removes it when unshared. Boards view auto-links legacy boards.
- Boards double-skeleton fixed: Studio no longer blocks boards/dashboard/admin
  on board payload (those views fetch their own data).
- Map: background-batched street geocode for every unique address (D1 cache);
  viewport fits once so refine doesn’t yank the map.

### 2026-08-06 — Board creates paired empty profile (ADR 0022)
- Creating a board also creates an empty outreach profile with the same name
  (`createOutreachProfileAsync` awaits workspace PATCH before `createBoard`).
- Sidebar: board picker only — selecting a board activates its linked profile.
- Domain health compact UI is status-only (check/cross + hover tip), no manual
  checkboxes.

### 2026-08-05 — Board ↔ profile alignment (ADR 0022)
- `boards.outreach_profile_id` drives active profile in the sidebar and send
  identity for leads on that board. Distinct From/emails ⇒ distinct Resend
  accounts ⇒ distinct webhook secrets (same Hermes URL). New boards inherit
  the current active profile.

### 2026-08-05 — Map geocode + contacted-by + Resend webhooks per key
- Nominatim hits are durable in D1 `geocode_cache` (Worker isolates recycle
  in-memory Maps). Map still caps city/street lookups; street refine ≤80 unique
  addresses. Contact attribution: `contacted_by_*` on first leave-New (send or
  CRM). Resend: one webhook URL per API key/account — store signing secret on
  the profile that owns the key; verify tries all profile secrets for the ws.

### 2026-08-05 — MEV verify used wrong host (fail-open)
- Send-time verify called `api.myemailverifier.com/api/validate_single.php`;
  current API is `client.myemailverifier.com/verifier/validate_single/{email}/{key}`
  (same host as getcredits). Wrong host → soft-unknown / looks like verify “does
  nothing”. Credits endpoint was already correct.

### 2026-08-05 — Provider switch flashed Loading send settings twice
- Resend↔Maileroo save called `router.refresh()` + sometimes `saveSenderProfile`
  (notify) while SendSetupPanel also re-fetched when `initial` changed.

### 2026-08-05 — Settings Sending name stuck on profile switch
- Live never got the per-profile UI: `git push` of `83cfa72` failed (connection
  reset) and `cf:build` was mistyped — migrate 0027 ran, Worker stayed on Aug 4.
- Also: legacy migrate must seed **active** profile only (others empty), else
  From/name looks identical across profiles; hydrate must notify Sending panel.

### 2026-08-05 — Per-profile Easy Sending identity
- Easy From + provider keys live in `profile_send_settings_json` keyed by
  outreach profile id (ADR 0021). Never put keys in `outreachProfilesJson` /
  localStorage. Send/test-send resolve `activeId`. Pro Google mailbox stays
  one-per-workspace. First access seeds the **active** profile from legacy
  columns when the map is empty; other profiles get empty shells.

### 2026-08-07 — Contact actor in Notes; kill soft-cap send modal
- Pipeline no longer shows a `contactedByName` chip — send journals
  `Email sent by {name}` (manual method notes append `— {name}`). Drawer
  “Contacted by” line removed; Notes/follow-ups are the source.
- Soft daily warmup recommend **no longer blocks Send** (once-per-day modal
  still re-nagged in practice). Hint stays on Outreach Contacted column only.

### 2026-08-07 — Map geocode prefetch on every studio page
- Prefetch was gated to Pipeline/Leads, so pins only advanced while those
  views (or the Map tab’s own effect) were active. Now `prefetchLeadGeocodes`
  runs whenever the board has leads, on any `?view=`, keyed by a location hash
  so status patches don’t cancel in-flight Nominatim work.

### 2026-08-07 — Draft all stays in Contact Draft (no auto-approve)
- Reverted 2026-08-04: **Draft all** must leave status `draft` so leads stay
  in **Contact Draft** until the human Approves. Auto-approve into Ready
  skipped the per-lead review gate. Button still stays available for redraft
  after profile / pitch edits; send remains per-lead.

### 2026-08-07 — Pipeline cards: no stage select; tags beside FitMeter
- Per-card stage dropdown (`id=stage-lead_…`) duplicated drag-to-move and
  crowded the card. Removed it. Meta chips (bounced / follow-up / method icons
  / replied) stay on one nowrap row to the right of FitMeter so cards stay short.

### 2026-08-04 — Draft all → Ready + keep button for redraft
- *(Superseded 2026-08-07.)* Outreach **Draft all** briefly auto-approved into
  Ready; that skipped Contact Draft review and was reverted.

### 2026-08-04 — Resend bounce webhook never updated CRM (tags shape)
- Prod had **0** `delivery_status=bounced` rows; Resend webhook endpoint was
  still `enabled`. Root cause: send API tags are `{name,value}[]`, but Resend
  **webhook** payloads expose tags as a **flat object** (`{ hermes_ws: "…" }`).
  Handler called `.find` on that object → runtime throw → no CRM update / no
  toast. Fix: `normalizeResendTags()` accepts both shapes; wrap handler so
  unexpected errors return **200 ignored** (avoid auto-disable).
- Symptom example: `info@oposmadrid.es` bounce visible in Resend, Hermes still
  `sent`/`contacted` until backfilled.

### 2026-08-04 — Boards page create didn’t show in import picker
- `BoardsView` kept its own board list; Studio’s `boards` (fed to
  `BoardAssignModal`) stayed stale after Create board → import looked like the
  board “didn’t exist” → user created again → duplicates. Fix: `onBoardsChange`
  from BoardsView + re-fetch `listBoards` whenever the assign modal opens.

### 2026-08-03 — `cf:deploy` alone can ship a stale Worker
- On Windows, `npm run cf:deploy` uploaded an old `.open-next` from July while
  source already had the bounce/webhook fix — live still returned 503. Always
  run `npm run cf:build` before `cf:deploy` when code changed (or confirm
  `.open-next/worker.js` mtime is fresh).

### 2026-08-02 — Resend webhook auto-disable + bounce CRM
- Resend disabled `…/api/webhooks/resend` after repeated non-2xx since
  2026-07-23 (endpoint itself probes fine with 200 now). Likely cause: **503
  when no Svix secret** resolved for an event (missing platform secret /
  missing workspace `resendWebhookSecret`). Resend treats that as endpoint
  failure and eventually disables delivery.
- Fix: return **200 ignored** for missing secret (log server-side); try
  workspace **and** platform secrets; Settings save **PATCH status=enabled**
  on disabled hooks; bounce → revert Contacted→New when email was sole method.
- Ops: after deploy, Enable in Resend dashboard (or re-save Easy settings) and
  Replay missed bounce messages.

### 2026-08-02 — Slim board list + keep Outreach mounted
- Board hydrate was shipping full `outreach.body` (+ blurbs) for every lead —
  dominant cost at ~3k. List path now omits body/about/notes (`detailLoaded:
  false`); drawer calls `GET /api/leads/:id` for full detail. Soft refresh must
  never use unbounded `api.board()` once the cache is complete.
- Remount on every Outreach visit felt like a “reload”; keep Pipeline/Outreach
  mounted (CSS hide) like Leads layouts.

### 2026-08-02 — Outreach Ready filters + mistaken call undo
- Ready channel filter is client-only on the Ready column (email vs phone-only);
  company type filters all three Outreach columns from `lead.companyType`.
- Phone mark-called opens the info drawer with `promptNote`; Undo must move
  stage back to `new` and clear `contactMethods` (not just dismiss the note).

### 2026-07-26 — Skeleton back; load top-of-column first
- Pipeline hydrate had dropped to spinners/text — restored `PipelineSkeleton`
  (+ immediate boot skeleton). Progressive `listLeads` now orders
  sent_at DESC → fit DESC so page-1 fills column tops; during backfill
  `useStableDuringLoad` appends newcomers at the bottom (no top pop-in).

### 2026-07-26 — Pipeline Contacted “only 4” was client paging wipe
- D1 truth: LUMIA had **169** contacted + **17** sends with “Email sent”
  notes; UI showed a handful. Cause: Pipeline filters `board.leads` only, and
  soft refresh / 15s poll could `setBoard(page1)` and discard already-loaded
  rows. Fix: never shrink leads on a paged refresh; `crmStageCounts` from
  `summarizeLeads` for column badges; Contacted cards sort by `sentAt` desc.
- How to catch next time: after Send-all, compare UI badge vs
  `wrangler d1 execute … COUNT(*) … crm_stage='contacted'`; dogfood skill on
  Pipeline with 2k board; report “expected N / saw M + screenshot + board name”.

### 2026-07-26 — Sent-today was paging fiction; Contact Draft sort
- Contacted “N sent today” counted loaded board rows → climbed during
  backfill and undercounted. Now workspace DB `countSentSince(local midnight)`
  via `dayStart` on GET /api/board → `workspace.sendsToday`. Soft new-inbox
  suggest 15→20. Contact Draft/Ready: fit desc, then company A–Z.

### 2026-07-26 — Debug audit: admin lockout, send notes, Contact Draft
- Admin accounts had Search/studio nav stripped + hard redirect to Platform
  dashboard — looked like “search inputs removed.” Restored full studio nav
  for admins (+ Admin section); usage bars show again in header center.
- Send wrote “Email sent” follow-up in D1 but client optimistic patch omitted
  `followUps`, and Contacted opened draft (no Notes pane). Return followUps
  from send, patch client, open Contacted → info; heal missing notes on open.
- Contact Draft was showing contactless (“No email or phone”) cards. Now:
  email → Draft/Ready; phone-only → Ready; neither → hidden from Outreach.

### 2026-07-26 — Contacted shows sent-today vs soft daily suggest
- Outreach → Contacted header: `N sent today · ~Y/day suggest` (amber when
  over). Count = outreach `sentAt` on local calendar day; Y from Settings
  mailbox age soft warmup (15/25/40/80). ~20/day is a good personal max for
  a newer Hostinger inbox.

### 2026-07-26 — Send-all too slow at 5/min
- Default `SEND_RATE_PER_MINUTE` was 5 and Send-all was sequential — felt
  slower than hand-sending from the mailbox. Raised default to **30**/min;
  Send-all now uses concurrency **3** (still retries on 429). Soft daily
  warmup caps unchanged. Override via env/Wrangler if needed.

### 2026-07-26 — Workspace BYO SMTP (Hostinger Sent)
- Resend API sends never appear in Hostinger `INBOX.Sent`. Easy now has
  provider **SMTP** (host/port/user/pass per workspace, migration 0026).
  Platform `SMTP_*` stays auth/fallback only. Prefill hints for
  `smtp.hostinger.com:465`. No IMAP APPEND yet — rely on Hostinger storing
  SMTP sends when it does.

### 2026-07-26 — Outreach empty stages + missing sent history
- Outreach had no skeleton while board hydrate → three empty columns.
- Sent leads belong in **Contacted** (not Runs). On 2k+ boards, page-1
  refresh after send wiped later pages so Farmàcia disappeared until
  backfill. Fix: local patch after send; soft-refresh merges page 1 into
  already-loaded leads; skeleton + backfill hint; Contacted sorts by
  `sentAt` and shows Sent · timestamp.

### 2026-07-26 — Send 400 with verify off = empty outreach.To
- `/api/send` 400 after disabling verify was **not** verify: outreach
  `to_email` was null (`No recipient email on this lead`) while the lead
  still had `info@…` (re-added after earlier strip, or approve without To).
- Fix: on approve/send, if outreach.To is empty, heal from `lead.emails[0]`.
  Draft edit with a new To also clears that error when To was empty.

### 2026-07-26 — Verify soft-block (stop stripping good emails)
- `/api/send` 400 + “removed it from this lead” was MEV returning **Invalid**
  on real SMB/`info@` addresses, then our hard cleanup stripping the email.
- Fix: MEV/Zeruh **Invalid** = soft block (keep address, outreach stays
  approved, UI “Send anyway” → `skipVerify`). Only disposable / no-reply /
  bad format hard-fail and strip. Fail-open on MEV `status:false` (credits /
  auth) and empty Status; greylist/catch-all stay okToSend.
- Console: `[email-verify] MEV Invalid (soft-block):` logs Diagnosis for ops.

### 2026-07-25 — Draft all: parallel + progress modal
- Outreach “Draft all” was sequential + one toast per lead. Now runs a
  concurrency pool (8 template / 4 with AI personalize), silent per-lead
  drafts, and a cancelable progress modal (same pattern as import).

### 2026-07-25 — Manual lead fit + progressive board hydrate
- Blank `createManualLead` correctly starts at 0% fit; score is recomputed in
  `updateLeadCrm` when company/website/emails/phones/location/blurb change
  (`scoreImportedLead` + active profile pitch as soft niche).
- Notes column already defaulted off in Columns menu but `LeadTable` ignored
  `vis.notes` — now gated.
- Large boards: `/api/board?limit=&offset=` + `chunk=1` pages; Studio shows
  first 150 then backfills 400 at a time. Lite dashboard refresh keeps cached
  leads so returning to Leads doesn’t re-download.

### 2026-07-22 — Manual Add lead
- `POST /api/leads` → `createManualLead`: blank company/fields, tag `manual`,
  reuses one completed `provider: "manual"` run per board (keeps Runs clean).
- Quota same as import (insider unmetered for this path). UI opens info drawer.

### 2026-07-22 — Settings template is canonical; flag is preview-only
- `templateLang` must never choose editor text (`primaryPitchLang` ignores it).
- Stale `pitches[en]` from old re-key made preview ignore live Spanish edits and
  flipped the left editors to English on refresh. Fix: editors use
  `canonicalTemplateSource`; saves collapse to one language slot; preview
  always translates from live source (never stored flag slot).
- Settings test email: `POST /api/send/test` → `sendTestEmail`.

### 2026-07-22 — Domain health: drop manual Poll
- Resend DNS already auto-checks on mount + every 30s until ready; the Poll
  button was redundant. Kept a quiet “Checking…” indicator only.
- Resend bounce/reply: auto-registers webhook on BYO key save (not the
  Maileroo “Optional · bounce / reply tracking” paste UI).

### 2026-07-22 — Settings template language persists; no content swap
- Outreach flag was React-only (`previewLang`), so leaving Settings reset it.
  Persisted as `profile.templateLang` (localStorage + workspace JSON).
- (Superseded same day: re-key approach replaced by preview-only translate.)

### 2026-07-22 — Import Stage column + layout tab urgency
- Spreadsheet Stage/Status mapped via `parseImportCrmStage` (Email Sent→
  contacted+email, Called→contacted+phone, CLIENT→closed, etc.). Import API
  accepts crmStage/contactMethods; merges upgrade stage only.
- Layout toggle: `layoutTab` highlights urgently; pane `layout` + first mount
  stay in `startTransition` (skeleton on first visit).

### 2026-07-22 — Leads instant chrome + virtualized table
- Unified Leads toolbar (no remount on hydrate). Skeleton only in body;
  filter lag keeps stale rows (no overlay). `useDeferredLoading(delay≤0)`
  shows sync. Warm Leads revisits skip `leadsBodyReady` blank frame.
  Sidebar nav uses pending view for instant highlight. Table rows windowed
  via `@tanstack/react-virtual` (~2k leads).

### 2026-07-22 — Leads paint-first nav + layout toggle
- Entering Leads paints chrome immediately, then mounts table/cards after rAF
  + transition (skeleton meanwhile). Layout toggle updates highlight sync;
  first-time pane mount is deferred with skeleton. Lite→full hydrate shows
  Leads shell + skeleton instead of empty flash.

### 2026-07-22 — Leads filter/layout UX (deferred + skeletons)
- Search + pipeline filter use `useDeferredValue` so inputs update immediately;
  list catches up with a content skeleton (~100ms). Layout toggle uses
  `startTransition` + cards skeleton; inactive panes freeze leads (no triple
  re-render). Card entrance animation capped to first 12. Removed “Pipeline”
  label beside the stage select.

### 2026-07-22 — Skeleton loading (200ms deferred)
- Replaced spinner-only waits with view-shaped `shimmer` skeletons
  (`src/components/studio/skeletons.tsx`). Shown only after **200ms** so fast
  loads don’t flash. Wired: Studio board load, Dashboard, Boards, Runs, Admin
  platform/users, Map overlay, `/app` + settings route `loading.tsx`.

### 2026-07-22 — Map speed @2k leads + table single scroll
- Map was geocoding **every unique street** via Nominatim (`Promise.all`) —
  normal to hang for minutes at 2k addresses. Fast path: 1× board location +
  jitter, then refine ≤60 city keys with concurrency 3; canvas `circleMarker`.
- Leads table double-scroll: outer `overflow-y-auto` + table `max-h` scroller.
  Table now fills flex slot (`absolute inset-0` / `h-full`); only inner scroll.

### 2026-07-22 — Import skips + studio UX/perf pass
- LEADS.xlsx: **2482** data rows → **2406** unique by normalized company name;
  **76** skipped as same-name duplicates (3 accent/punctuation variants).
  Report: `import-skipped-rows.csv` / `import-skip-analysis.json`.
- Contact method is now **multi-select** (`contactMethods[]`); TEXT column
  stores single value or JSON. Contacted without methods = amber highlight.
- Contacted in Outreach: **Register** (info) instead of draft/approve/send.
- Leads view: keep visited table/cards/map mounted; usage bars centered;
  header search filters leads. Pipeline card click opens info (drag still 8px).
- Dashboard: SQL/`summarizeLeads` aggregates + `?lite=1` board skip leads.

### 2026-07-22 — Outreach CRM sync, phone Ready, settings save race
- Pipeline stages past New (`contacted`…`not_interested`) now count as
  **Contacted** in Outreach (`isContacted`).
- Phone-only leads start in **Ready**; green arrow logs call + opens info
  notes with today selected. No Edit without email.
- Create draft language prefers **lead location/country**, not Settings flag.
- Settings pitch/flag “lost on refresh”: hydrate could overwrite a fresh
  localStorage save; fixed with `updatedAt` + skip stale hydrate + debounced
  autosave + flush on flag switch.
- Lead list default order: `created_at ASC` (import order), not fit DESC.
- Type column read-only in table; niche stopwords include `die`/articles.

### 2026-07-22 — Import dedupe = company name; map drawer under Leaflet
- LEADS→LUMIA gap (~206) was import merge on **website host / email**.
  Aggregators (Instagram, Facebook, Doctoralia, Booksy `help.es@…`) collapsed
  unrelated locations. Import now dedupes on **normalized company name only**.
- Map lead click opened LeadDrawer under the map: Leaflet panes/controls use
  z-index ~600–1000; drawer was `z-50`. Raised drawer to `z-[1100]`.

### 2026-07-22 — Import TYPE + map + `{company}` = “Dra”
- LEADS.xlsx type column is **Categoria** (not Type) — alias list missed it;
  AI sometimes mapped sparse cols. Fix: categoria/tipo aliases + denser-col
  reconcile. Map: Nominatim often fails long street addresses when filter→1
  lead and no city hint — geocode now falls back to city/country tails.
- `{company}` used `shortCompany` split on `. ` → “Dra. Barriga | …” became
  “Dra”. Placeholders now use the full company string.
- Import does **not** scrape; missing Website + business email →
  `websiteFromEmail` invents `https://domain` (AQVA case).

### 2026-07-22 — Bulk-delete still 400 on live
- Client chunking was in git but live still saw **one** oversized POST (Worker
  logs: 400, ~242ms CPU — not N×500 chunks). Hardening: `{ boardId }` set-based
  clear (D1 `DELETE … WHERE board_id`) for full-board wipe; ids path kept as
  chunked fallback. Deploy required for the browser to pick it up.

### 2026-07-21 — Bulk-delete 400 on “select all”
- `/api/leads/bulk-delete` zod-maxes `ids` at **500**. Selecting all on a
  ~600+ lead board POSTed one body → 400; optimistic hide then `refresh()`
  restored rows. Fix: client chunks at 500 with progress; UI already hides
  rows + modal while chunks run.

### 2026-07-21 — Bad import: Gmail companies + invented websites
- Pre-fix import mapped company→empty `Name`, then invented company/website
  from email domain → 132× `company=Gmail` / `https://gmail.com`, hundreds of
  domain-slug names (`Ismet`, `Mohg`). Phones usually matched the email row;
  “wrong phone” cases are mostly **duplicate emails** in the xlsx (multi-site
  brands).
- Fix: never invent website/company from free-mail domains; `domainKey` ignores
  them for merge. Repaired alexxvives D1 from `LEADS.xlsx` (576 rows).

### 2026-07-21 — Fast import + cancel
- Import was slow because each new row did `fetchPublicPageText` + optional AI
  pitch-fit (concurrency 3). Spreadsheet-only path now: score from columns,
  chunk 250, soft progress bar, Cancel aborts fetch + marks run failed.
- Trade-off: no auto about-blurb/phone fill from the site on import (drawer
  enrich / Find leads still can).

### 2026-07-21 — Import “0 / 617” on LEADS.xlsx
- File has ~2482 rows; only **617 have email**. AI mapped `company` → empty
  `Name` instead of `Opportunity` → client kept only email rows → UI showed
  `0 / 617`. Progress stuck at 0 until first chunk finished (was website enrich).
- Fix: prompt + density reconcile (Opportunity beats sparse Name).
- Cursor **IDE** can build that xlsx; Cursor **API** still ≠ in-app search
  (ADR 0020 clarification).

### 2026-07-21 — Invite toast + tour demo cleanup
- Board invite ok copy: just “Invite saved/emailed for {email}.” (no Resend
  troubleshooting blurb).
- Tour demo seed: track lead ids; delete on Skip/Done so sample leads don’t
  stay on the board after the tutorial.

### 2026-07-21 — Cursor API ≠ Firecrawl (ADR 0020)
- Rejected using Cursor Pro / `@cursor/sdk` as Insider scrape/search. Coding
  agents ≠ web search+scrape; subscription ≠ Worker scrape credits.
- Deferred path A: cheap LLM extract on FC markdown; path B (second
  SearchProvider) only if FC cost still hurts after A. No code change yet.
- Having a Cursor **API key** still doesn’t change this — SDK is agents-on-repo,
  not Firecrawl-class search/scrape.

### 2026-07-21 — Find leads: no pause banner; credits ≠ UI disable
- Off: keep Search form, disable Find leads only — no “paused” banner/title.
- On: client must not grey out submit for null/0 Firecrawl credits (looked
  like admin Off). Server still 402s on empty/unavailable pool.
- getWorkspaceSummary error path defaults Find leads On (read DB flag when
  possible); ForbiddenError remains the real pause gate.

### 2026-07-21 — Tour step 4 + sample leads
- Step 4 “missing”: tip used opacity-0 + pointer-events-none until anchor;
  Outreach target often wasn’t ready → blank overlay, can’t Next. Tip always
  visible (centered until spotlight locks).
- Tour auto-seeds offline demo leads (+ drafts) when the board is empty so
  Pipeline/Leads/Outreach show real UI instead of “Your board is clear”.
  Those ids are deleted on Skip/Done (see invite toast + tour cleanup entry).
- `demo: true` bypasses find-leads pause + quota and skips lead-credit burn
  (Load demo / tour seed must work with FC down or Search paused).

### 2026-07-21 — Tour Pipeline/Leads double-paint
- Steps 2–3 felt laggy: tour `push`ed `/app?view=…` without `board`, shell
  immediately `replace`d to add stored board → Studio setLoading → tip
  unmounted/remounted (`animate-float-up` twice). Fixed: tour navigates with
  board filter via `replace`; shell skips inject while tour open; soft-refresh
  after first load; tip fades instead of unmount; empty Leads/Outreach keep
  `data-tour` anchors; scroll measure debounced.

### 2026-07-21 — Insider credits snake_case + stale board lock
- `getFirecrawlRemainingCredits` looked for camelCase `remainingCredits`;
  Firecrawl `/v1/team/credit-usage` returns `data.remaining_credits` (same
  shape the usage badge route already parsed). Insider admin/Settings showed
  “Credits unavailable” despite a live key. Fixed to prefer snake_case.
- Soft lock heartbeat 404 during tutorial: `hermes_active_board` from another
  session was injected into `?board=` before validation. Clear unknown ids
  against `listBoards` before heartbeat; ignore not-found and reset filter.
- Admin Dashboard: removed “Live snapshot of tenants…” subtitle.

### 2026-07-21 — Pre-ship: Import stays, 403, no FC fallback, Stripe cancel
- Find leads off: Search form blocked; Import remains on Search view (no
  redirect / nav hide). `ForbiddenError` → 403 on `POST /api/runs`.
- Insider: null Firecrawl usage → “Credits unavailable” + 402 (never invent
  1000). Admin Users shows shared pool remaining.
- Account delete: best-effort Stripe `subscriptions.cancel`; cascade
  `verification_tokens` + `board_invites` by email; admin typed `DELETE`.
- Admin Settings: no Danger zone. (Summary error path later changed to prefer
  DB Find-leads flag / default On — see entry above.)

### 2026-07-21 — Account deletion, Find-leads toggle, Insider “Leads” meter
- Self-delete: Settings danger zone → `DELETE /api/account`. Admin Users:
  trash → `DELETE /api/admin/users`. Cascades workspace data + Auth.js owner
  (never admin / local workspace).
- `find_leads_enabled` (migration 0025): admin switch; blocks Search form +
  `createAndRunSearch` (ADR 0019). Import stays available.
- Insider usage bar: label **Leads**, show raw remaining
  (`34,258 available`) — UsageBar soft `0/250` was wrong for large FC balances.
- Admin chrome: no Board/Profile pickers; Settings is ops-only (no send/
  profiles). Dashboard: plan donut, 14-day signups, activity bars, top leads.

### 2026-07-21 — Locked-stack doc/code cleanup (no dual verify/search stories)
- Swept stale “Zeruh primary / Firecrawl+Exa dual search / Maileroo Verify as
  product verify” copy. Truth: Firecrawl-only search; MyEmailVerifier primary
  verify (ADR 0016); Zeruh = legacy env only; Exa code already gone (ADR 0017).
- Renamed usage API to `GET /api/providers/verify/usage` (+ thin
  `/zeruh/usage` re-export). Client: `api.verifyUsage` / `VerifyUsage`.
- Removed dead `Capabilities.exa` (always false, zero readers). Kept Zeruh
  verify path in `verify.ts` when `MAILEROO_VERIFY_API_KEY` / `ZERUH_API_KEY`
  set. Non-goals unchanged: Apollo, MillionVerifier, PlusVibe, AI Ark, Prospeo
  until explicitly approved.

### 2026-07-21 — Admin = platform ops; Firecrawl credit discipline
- Admin nav is Dashboard (platform stats) + Users only — no Search/Pipeline.
  Insider: plan dropdown already assigns; “Generate Insider signup link” →
  `/?insider=` token (HMAC, 30d) applied on register.
- Firecrawl: landing scrape (header/footer) → markdown contact links →
  `/contacto` then `/contact` (max 2). No JSON extract / map / about guesses
  (JSON = ~5 credits). Prospeo deferred as extra key overkill.
- Light mode: `.switch-track` + stronger New profile / Delete buttons.
- Settings: Resources moved below Plan & usage. Marketing body → `text-mist-200`.

### 2026-07-20 — Firecrawl deepen + MEV docs truth
- Firecrawl contact deepen + MEV as primary verify (ADR 0016).
- Prospeo spike documented then deferred (2026-07-21).

### 2026-07-19 ? Tutorial skip after signup + invites only on Boards
- Tour ?done? lived in a browser-global localStorage key, so guest Skip
  suppressed the tour after account create. Fix: `hermes_force_tutorial` on
  register + per-user done key; invite redirect after tour (or immediate if
  tour already done).
- Fit scores were always computed; Pipeline cards simply never rendered
  FitMeter ? search lands on Pipeline so scores looked ?missing?.

### 2026-07-19 ? Admin UX: account filter, unmetered, exclude from tenants
- Platform/Users: `select-ink` account filter + `input-ink` search; Studio
  header owns Platform/Users titles (was falling through to ?Search?).
- `listAdminUsers` skips `users.is_admin` workspaces; admin `getCtx` is
  unmetered; Studio hides usage bars when `session.isAdmin`.
- `BOOTSTRAP_ADMIN_PASSWORD` is first-boot only ? once any admin exists,
  `ensureBootstrapAdmin` no-ops; rotate via D1 hash / login, then delete the
  Wrangler secret if set.

### 2026-07-19 ? Audit report execution (steps 1?17)
- Validated Opus AUDIT_REPORT.md against current tree; executed Section 5
  steps 1?17. Key fixes: PII xlsx removed; bootstrap pw from env/random;
  rich-text entity XSS; atomic usage increments; unique workspace owner;
  AUTH_SECRET+D1 fail-closed; smoke bypass off on D1; webhook email fallback
  scoped + Maileroo timingSafeEqual; maxLeads 50; listOutreachByLeadIds;
  board count/lock batching; outreach email index; editOutreach sent guard;
  SSRF URL deny; auth rate limits; Modal+aria-live; Send-all 429 retry;
  workspace outreach_profiles_json; icon diet + matcher.
- History purge of `LEADS (2)*.xlsx` still needs a human `git filter-repo`.
- Prod admin password: rotate D1 `users.password_hash` (or change after login);
  do not rely on `BOOTSTRAP_ADMIN_PASSWORD` once an admin row exists.
- Apply migrations 0021?0024 on remote D1 before deploy.

### 2026-07-19 ? Auth.js middleware overwrites password-login JWT
- `setSessionCookie` on `/api/auth/password-login` worked, but the Auth.js
  `auth()` middleware wrapper re-emitted the *request* session (or cleared the
  new cookie) onto the response afterward ? account switch stayed on
  alexxvives@gmail.com. Fix: skip `auth()` for session-write paths; move login
  to `/api/password-login` (outside `/api/auth/*`). Compat shim kept at old path.

### 2026-07-19 ? /api/auth/password stolen by Auth.js catch-all
- `POST /api/auth/password` hit `[...nextauth]` ? literal `"Bad request."`
  (Auth.js action name). Use `/api/password-login` (outside catch-all). Cookie
  rewrite stays in `session-cookie.ts`.
- Admin pw reset in D1 to bootstrap `password` while debugging.

### 2026-07-19 ? Account switch via /api/auth/password
- Client `signOut` + `signIn` still left `__Secure-authjs.session-token`
  (chunked) as alexxvives on Workers. Fix: password-login clears cookies +
  encodes a fresh JWT.
- D1: `admin@tryhermesmail.com` ? `alexxvives@gmail.com` (magic-link, no pw).

### 2026-07-19 ? Account switch needs hard navigation
- JWT overwrite alone is not enough: after `signIn({ redirect: false })`,
  `router.push` + `router.refresh` leaves NextAuth `SessionProvider` on the
  previous account. Use `window.location.assign(callbackUrl)`.
- On credentials sign-in, clear `token.workspaceId` before re-provisioning and
  always set `token.email` / `token.name` (even when name is nullish).
- Standard search also ranks by fit after one query; Smart?s differentiator is
  multi-query recall (~3� provider credits), not fit ranking itself.

### 2026-07-19 ? Account switch JWT + platform invite mail
- Custom `jwt` callback must set `token.email` / `token.name` on every
  credentials sign-in; otherwise switching to `admin@?` kept the previous
  session email (e.g. alexxvives@gmail.com) in the UI.
- Board-invite mail is **platform** Resend ? optional `MAILEROO_API_KEY` ?
  SMTP ? never workspace BYO keys. Resend `onboarding@resend.dev` only
  delivers to the Resend account owner; production needs a verified from-domain.
- Marketing Sign in opens `AuthModal` overlay (`dismissible`); `/login` and
  unauth `/app` both land on `/?signin=1` (modal), not a separate login page.

### 2026-07-19 ? Invite modal + light pills + info card
- Board Collaborate modal portals to `document.body` (parent `animate-float-up`
  transform broke `fixed` centering) and uses opaque `bg-ink-900`, not `.glass`.
- Invite API returns `emailSent`; UI message reflects whether Resend/SMTP actually
  sent (invite always works in-app under Boards).
- Stage/status chips use `.pill-*` utilities with light-theme colors for paper bg.
- Fit reasons: display strips legacy ?Imported?? and ?In target location (?)?;
  two-column list. About field auto-grows from one line.

### 2026-07-19 ? Studio polish: gutters, editable leads, boards
- Side gutters again ~25% tighter: `px-3 sm:px-5` (Studio + Settings).
- Lead info fields (company, website, emails, phones, location, type, about)
  are editable via bordered inputs + pencil; PATCH `/api/leads/[id]` accepts them.
- Sent/delivery UI sits below To/Subject/Body in the draft drawer.
- No confirm when moving a contacted lead back to New (pipeline + info drawer).
- Board cards: no Default badge / aurora icon; rename pencil on all owned boards
  (incl. default); Invite vertically centered beside Contacted/Closed stats.
- Page subtitles on every studio view + Settings; title?subtitle gap `mt-0.5`.

### 2026-07-19 ? Invite modal, light contrast, content gutters
- Board invite uses a custom modal (not `prompt`) with members + pending list;
  `sendBoardInviteEmail` best-effort via platform Resend/SMTP after invite row.
- Light theme: `--on-accent` white; `.meter-track` outlined bars; divide/border
  white/opacity remapped; soft sky/amber/rose label colors darkened.
- Studio content gutters `px-5/sm:px-8` ? `px-4/sm:px-7` (~15% less).
- Company type in drawer is an `InfoRow` + `BuildingIcon` like other contact fields.
- Sequence Day+3/+7 notes are still not auto-created (only legacy rows remain).

### 2026-07-19 ? Studio-only theme, company type, board sharing
- Light theme applies only on `/app` (boot script + `ThemeProvider`); marketing
  stays dark. Toggle lives top-right in `StudioShell`, not SiteNav.
- Excel import maps headers via alias lists in `ImportLeadsPanel` (`normHeader` +
  first-match). New `companyType` aliases: type/category/industry/?. Firecrawl
  does not classify today; keyword `suggestCompanyType` fills gaps from blurb.
- Leads pipeline filter lives in Studio toolbar (Table/Cards/Map); Pipeline
  column header menu = sort + filter. Notes column always visible.
- Board sharing: invite/accept + soft lock (ADR 0015). Migrations 0019?0020.

### 2026-07-18 ? Light theme + pricing honesty + UI polish
- Theme: `data-theme` + CSS vars in `globals.css` (edit palettes there);
  `ThemeToggle` in SiteNav + studio. Use `text-on-accent` on solid CTAs.
- Pricing: toggle knob clipped (`overflow-hidden` + `translate-x-5`); ?Most
  popular? inline with Pro title; plan bullets match real quotas/features
  (no fake multi-seat / Places-only claims).
- Hero: drop ?HERMES mail? eyebrow; BrandMark `mail` uses `font-brand`;
  preview tick 2800?1400ms; signup no longer asks confirm password.

### 2026-07-18 ? Admin is a hashed user + `is_admin` (no env secrets)
- Migration `0018_user_is_admin.sql`. Admin signs in like anyone else; JWT
  `session.isAdmin` gates layout/APIs. `ensureBootstrapAdmin()` creates
  `admin@tryhermesmail.com` / `password` when no admin exists. Removed
  `ADMIN_EMAIL` / `ADMIN_PASSWORD` from config + Wrangler checklist.
- Marketing: shared `MarketingShell` + `SiteFooter`; landing/how-it-works/
  ethics/deliverability/pricing use one chrome; SiteNav gets a mobile menu.
- Windows deploy gotcha: `opennextjs-cloudflare deploy` can reuse a stale
  `.open-next` ? run `npm run cf:build` then deploy when code changed.

### 2026-07-18 ? Exa runtime fallback + admin Wrangler secrets
- `runSearch` now tries Firecrawl then Exa (not only ?Exa if no FC key?).
- Superseded for admin: was env secrets; now hashed `is_admin` user (above).

### 2026-07-18 ? Appeal pricing cut ($19 / $49 / $99)
- `plans.ts`: Free 50/20/5; Starter **$19**/150/150/15; Pro **$49**/600/600/30;
  Agency **$99**/2k/2k/50. Recreate Stripe Prices to match before checkout.
- Firecrawl dominates COGS; Hobby $19/5k credits ? $0.0038/credit (~$0.005/lead
  with search+scrape). Avoid JSON/Enhanced scrape; keep scrape-after-search.

### 2026-07-18 ? Per-user passwords (+ magic = forgot)
- `users.password_hash` (migration 0017) + `POST /api/auth/register`. Hash =
  PBKDF2-SHA-256 via Web Crypto (`src/lib/password.ts`). Local without D1:
  `data/auth-users.json`. Existing magic-link users with no hash can set a
  password via Create account (same email).
- Magic link kept as ?Forgot password? Email me a sign-in link? (SMTP/Resend).
- Stripe webhook: Dashboard URL = prod only; local needs `stripe listen` in a
  terminal (not an endpoint URL field). Prices in `plans.ts` are SaaS list
  prices with high gross margin at max COGS ? not cost-plus on free tiers.

### 2026-07-18 ? Landing hero + auth/Stripe clarifications
- Duplicate nav CTAs (?Open studio? + ?Sign in?) were confusing; one CTA already
  switches by env. Hero no longer repeats the wordmark ? BrandMark in nav carries
  brand (Article IV).
- Magic link = Auth.js email provider: **Maileroo/SMTP (nodemailer)** when
  `SMTP_*` set, else **Resend**. Password credentials only work for admin (+ any
  email locally). Removing magic link would lock out non-admin prod users.
- Stripe: app has a single `STRIPE_SECRET_KEY` (+ price IDs + webhook secret).
  Prefer test keys locally and live keys only in prod secrets ? swapping one
  secret without matching `price_?` / `whsec_?` breaks Checkout/webhooks. Dual
  env vars (`STRIPE_SECRET_KEY_TEST` / `_LIVE`) are optional later.

### 2026-07-18 ? Password-first login; one marketing CTA
- Prod AuthModal was magic-link-only (`credentialsMode = !authRequired`), so
  ?Sign in? in the nav never showed a password. Fix: password primary on
  LoginForm + AuthModal; magic link secondary.
- Dual nav CTAs (Sign in + Open studio) were confusing ? one CTA: Sign in ?
  `/login` when auth required, else Open studio ? `/app`.
- Production credentials still only accept admin email + `ADMIN_PASSWORD`;
  other users use the magic-link secondary until per-user passwords exist.

### 2026-07-18 ? Financial plan prices live + admin platform/users
- `plans.ts` = Free 75 leads / 30 sends / 5 verifies; Starter $39/400; Pro
  $89/2000; Agency $199/8000. Stripe Prices must be created to match
  (`docs/stripe-setup.md`).
- Admin-only nav: Platform overview + Users (plan, usage, leads/sends, send
  setup). APIs `/api/admin/overview` + `/api/admin/users`.
- Verify ?ok? ? no bounce later ? catch-all, full mailbox, policy changes.

### 2026-07-18 ? HERMES mail rebrand + Free verifies 5/day
- User-facing brand: Leadify/Lodestar ? **HERMES mail** (titles) / Hermes Mail
  (prose). Keep CF ids: D1 `lodestar-prod`, worker `leadgeneration`.
- localStorage primary `hermes_*`; still migrate/read `leadify_*` + `lodestar_*`.
- Send tags write `hermes_ws`/`hermes_outreach` **and** `leadify_*`; webhooks
  read hermes ? leadify ? lodestar.
- **Status vocabulary (unchanged):** lead `rejected` = verify-undeliverable
  cleanup (UI/export ?Undeliverable?), **not** a human reject. `failed` = send
  transport error. **Bounced** = `deliveryStatus` from post-send webhooks only.
- Free plan verifies: **5/day** in `plans.ts` + financial-plan table.

### 2026-07-18 ? Auto Resend delivery webhooks (no user setup)
- End users must not configure Resend webhooks. On BYO key save, call
  `POST /webhooks` with Hermes URL; store `resend_webhook_id` + signing secret
  on the workspace (migration 0016). Verify Svix with that secret (tags ? ws).
- Platform `RESEND_WEBHOOK_SECRET` is optional fallback for platform-key sends.
- Maileroo still optional/manual (no create-webhook API).

### 2026-07-18 ? Admin gate + audit hardening
- Admin: `admin@tryhermesmail.com` + `ADMIN_PASSWORD` (default `password`) via
  Credentials even when magic-link is default. Only that email may call
  set-plan / reset-usage when `AUTH_SECRET` is set (local demo stays open).
- Send: atomic `approved`?`sending` claim; transport errors ? `failed`;
  deliveryStatus monotonic. Email webhooks fail closed without secrets in prod.
- Tracker: `docs/AUDIT.md`.

### 2026-07-18 ? No UI reject; search batch = monthly remaining
- `rejected` is **not** a human ?reject draft? action (no Reject button). Only
  verify-undeliverable cleanup sets it. UI/export label ? ?Undeliverable?.
  Users edit drafts, then approve/send. Failed = send transport error; bounced =
  deliveryStatus.
- Removed Free `FREE_MAX_LEADS_PER_RUN` (10). Batch size options unlock up to
  `min(plan monthly leads, remaining credits)`. Default search size 25.
- New `docs/financial-plan.md` + refreshed `business-plan.md` with proposed
  $0/$39/$89/$199 ladder (not yet synced into `plans.ts` / Stripe).

### 2026-07-18 ? Email status ? bounce; Excel export columns
- Lead `status` **rejected** = verify undeliverable cleanup (not UI reject);
  **failed** = send transport error. **Bounced** is `deliveryStatus`
  (post-send webhook), not Email Status. UI label for failed ? ?Send failed?.
- Excel export: drop Subject + Source URL (usually same as Website); black
  table theme (`TableStyleMedium1`); auto-fit column widths to content.

### 2026-07-18 ? Plan-tiered daily verifies + undeliverable cleanup UX
- Verifies bar is **plan daily quota** (Free **5** / Starter 25 / Pro 50 /
  Agency 100), not the raw MyEmailVerifier remaining balance. Resets midnight
  UTC (`verifiesUsedToday` + migration 0015). Cache hits don?t bill plan or
  provider.
- Undeliverable at send: strip bad email, set lead `rejected` (label
  ?Undeliverable?), friendly toast; lead stays under Leads. This is **not** a
  bounce (`deliveryStatus`). Keep Zeruh as fallback behind MEV ? don?t delete.
- Leads table: status sort = Closed ? In convo ? Contacted ? New ? Not
  interested; status filter; delete via checkboxes + floating bar only (no
  per-row trash). Dev plan override uses `router.refresh()` (no manual reload).

### 2026-07-17 ? Webhook reply ? In Conversation + Pipeline highlight
- `setOutreachDeliveryStatus("replied")` advances CRM to `in_conversation`
  (unless closed / not interested), sets contactMethod email, journals
  ?Reply received?. Pipeline cards with `deliveryStatus === "replied"` get a
  sky highlight + badge; board refreshes every 15s on Pipeline view.
- Resend: `email.received`. Maileroo inbound routing posts `envelope_sender`
  (no `event_type`) ? treat as replied and match by sender email.

### 2026-07-17 ? Draft caret bug was `<label>`; pitch-fit AI scoring
- PitchEditor ?click body ? Bold activates? was `FieldMini` wrapping the editor
  in a `<label>` (browser focuses first button). Use a `<div>` wrapper.
- Contact Draft yellow arrow = approve ? Ready (creates draft first if needed).
- Fit: drop ?Imported from your file?; location reason is just ?In target
  location?. Optional AI `scoreLeadPitchFit` boosts using active profile pitch
  + lead blurb (Workers AI/Groq ? tiny tokens). Import enrich uses **plain
  fetch** of the website (`preferPlain`), not Firecrawl ? scrape credits are
  the real cost at volume, not LLM tokens.

### 2026-07-17 ? Verify UI polish; no auto follow-up stubs on send
- Verifies bar fills **up** with used credits (`used / softFull`), same direction
  as Leads/Sends ? not remaining-credits shrinking.
- Drop duplicate MEV credit badge + top-of-screen ?Verifying??; keep verify
  feedback on the outreach card / drawer only. Settings verify = toggle only.
- Mailbox age is a compact dropdown beside From email (no long warmup blurb).
- Send journals only ?Email sent? ? do **not** auto-create Day +3/+7 Sequence
  follow-up stubs (user adds follow-ups intentionally).

### 2026-07-17 ? MyEmailVerifier wired; X-API-Key send error
- Verify prefers `MYEMAILVERIFIER_API_KEY` (validate_single + getcredits); Zeruh
  is fallback. Credits show on the Verifies usage bar.
- Exact error ?invalid API key ? X-API-Key header? is **Maileroo/Zeruh auth** ?
  usually a verify key pasted into Settings ? Maileroo **Sending** key, or MEV
  key put in `MAILEROO_VERIFY_API_KEY`. Verify auth failures fail-open (never
  block send); Maileroo send errors now hint at the Sending Key mix-up.
- Free MEV credits need phone verification on their dashboard.

### 2026-07-16 ? MyEmailVerifier vs Zeruh free tier
- MyEmailVerifier advertises **100 free API credits/day** (no card) ? ~3k/mo ?
  far above Zeruh?s ~100/mo. Now preferred via `MYEMAILVERIFIER_API_KEY`.

### 2026-07-16 ? Draft buckets, profile picker, pitch breaks
- Contact Draft keeps unapproved drafts (`Create` ? `Review`); Ready = approved
  only. Closing the draft drawer without Approve must not advance the column.
- Sidebar `ProfilePicker` (next to Board) is the active outreach profile; removed
  the ?drafts use this profile?s current pitch? banner.
- `resolveDraftLang` / `primaryPitchLang` prefer the `en` (Settings) slot ? do
  not jump to a stale `es` pitch because content was detected as Spanish or the
  lead is in Catalonia.
- contenteditable: first line is often a bare text node + later `<div>`s ?
  sanitize must insert `<br>` before those blocks or preview concatenates lines.
- Mailgun Validate (and similar) are not free at volume; Zeruh is wired today;
  MyEmailVerifier is the next candidate (see entry above).

### 2026-07-16 ? Zeruh toggle, pitch `<br>`, profile freshness
- Zeruh verifies **emails** (deliverability), not domain DNS. Workspace
  `emailVerifyEnabled` (migration 0014) gates send-time verify; Settings ? Easy
  shows the toggle + remaining-credits bar beside Leads/Sends.
- Free Zeruh: ~250 signup + ~100/mo; paid ~$0.003?0.008/verify at peers
  (NeverBounce/ZeroBounce). Platform key today ? BYO per user is optional later.
- Preview CSS `br { display:block; content:'' }` collapsed line breaks ? removed.
- Search profile picker must call `setActiveOutreachProfile` so Create draft uses
  the current pitch, not a stale Settings activeId / run.offerNotes.

### 2026-07-16 ? Studio UX polish + relevance-first fit
- Discarded CRM stage removed ? delete covers bad leads; `normalizeCrmStage`
  maps legacy `discarded` ? `not_interested`.
- Outreach Contact Draft mirrors Ready controls (Create + amber arrow); card
  click ? draft drawer, info icon ? info. Pipeline no longer has Draft all.
- Fit score: niche/location spine; contactability scaled down when relevance
  is weak (no free points for ?search hit?).

### 2026-07-16 ? Fit score from zero + delete vs stuck import
- Fit score must not give a free ~40 for ?appeared in search?; start at 0 and
  score contactability + niche token hits + location (`scoreImportedLead` for CSV).
- Bulk delete must abort client import + mark running import runs failed, or a
  leftover CSV upload can recreate leads after ?board is clear?.
- “Skipped N unchanged” = same company name already in workspace with no new
  fields — not “file empty”. (Was email/website until 2026-07-22.)

### 2026-07-16 ? Rich pitch HTML + From ? sign-off
- Pitch editor HTML (`b`/`i`/`u`/lists) is preserved in `generateDraft`, Settings
  preview (`dangerouslySetInnerHTML` + sanitize), LeadDrawer composer
  (`PitchEditor`), and send (`html` + `text` via `richToPlain`).
- Inbox **From name** must not rewrite outreach-profile sign-off; drafts only use
  profile signature / `run.senderName` ? never `env.fromName()`.
- Saved API-key mask: eye must not clear the field (can?t reveal server secrets);
  show mask as `type=text` with a longer bullet string so length isn?t confusing.

### 2026-07-16 ? Contact Draft flow + template-only bodies
- Outreach: **Contact Draft** (undrafted) ? **Ready to Contact** (has draft) ?
  Contacted. Header **Create Draft** drafts undrafted; Send click promotes
  draft?approved then sends (still per-lead human gate).
- `generateDraft` template path no longer prepends locale greeting or falls
  back to `defaultPitch` / scraped opener ? empty profile pitch ? empty body
  (+ sign-off). Auto-draft only when `autoDraft === true`.
- Import speed: `updateLeads` batch + `countLeads`; client chunk 80 + empty
  finalize ping. Stuck `running` imports healed on `GET /api/runs` after 5m.
- Map stays mounted (hidden) on Leads so Leaflet/geocode warm before Map tab.

### 2026-07-16 ? Contacted queue, AI personalize, import progress
- Outreach third column is **Contacted** (not Sent): email sends + phone /
  contact-form logs. No-email rows get **Log contact ? Called / Form**.
- Settings: ?Email body template? + checkbox **AI personalize each email**
  (`aiPersonalize`). Unchecked = template as-is (placeholders only). Checked =
  Workers AI/Groq/Gemini rewrite per lead (falls back to template if no AI).
- Preview flag: missing language versions auto-translate via `/api/ai/translate`
  (subject + body). Subject is per-language (`subjects[lang]`).
- Import: chunked (40 rows) with progress modal ? redirect to **Leads**. No
  auto-draft (was leaving runs `running` on timeout). Stuck import runs healed
  after 15m. Maileroo shared/trial domain ? spam is expected; need own domain +
  SPF/DKIM/DMARC.

### 2026-07-16 ? Outreach UX batch (profiles, bulk delete, webhooks UI)
- Search toolbar: Standard/Smart � lead count � profile `Select` (`.select-ink`)
  in one row. Settings profile: single name field + chevron switcher (not two boxes).
- Sales pitch `<label>` wrapping the ?Generate from website? button caused label
  clicks to open the URL strip ? use a `<div>` + only show prompt on that button.
- `{lead_name}` resolves to `contactName` or **company** (many leads lack a person
  name). Prefer `{company}` in subjects. Pitch supports light HTML (bold/lists) ?
  plain at send; `staticBody` skips opener/stock CTA.
- Delivery webhooks already live (`/api/webhooks/maileroo|resend`); Settings Easy
  panel now shows copyable webhook URL. Maileroo also maps `bounced`.

### 2026-07-16 ? Zeruh verify at send only + credit badge
- Dropped enrich-time `filterVerifiableEmails` (search). Verify runs **once at
  send** so Excel imports share the same gate and we burn ~1 credit per send,
  not 1?3 per lead found. UI shows ?Verifying email?? while send is in flight.
- Zeruh credits badge mirrors Firecrawl: `GET /api/providers/zeruh/usage`
  (account permanent + recurring). Free tier (~100/mo) is fine for dogfood;
  buy credits for volume.

### 2026-07-15 ? Outreach profiles + pitch language versions
- Settings is now **Outreach profiles** (list): each profile has pitch *versions*
  per language (`pitches[lang]`). Preview flag switches which version you edit;
  never substitutes a sample dental pitch for another language.
- Windows shows emoji flags as `GB`/`ES` ? use flagcdn PNG icons instead.
- Search: pick a profile or ?No profile?; `autoDraft: false` skips draft creation
  so leads land in Review without outreach (Draft button on the card).
- Verify key: `MAILEROO_VERIFY_API_KEY` (alias `ZERUH_API_KEY`) is **list hygiene**
  (Zeruh API), independent of Resend/Gmail *send*. Get it from Maileroo ? Email
  Verification / Zeruh dashboard (https://zeruh.com or maileroo.com).

### 2026-07-15 ? Outreach preview languages + search polish
- Settings email preview defaults to English; flag menu switches ES/FR/IT/PT/PL/DE.
  *(Superseded for pitch: use per-language pitch versions, not sample swap.)*
- `{lead_name}` = contact first name; `{company}` = company ? use `{company}` in
  subject templates for ?Propuesta para Bright Dental? style subjects.
- Email verify (Zeruh) runs at send (`verifyEmail`); needs
  `MAILEROO_VERIFY_API_KEY` / `ZERUH_API_KEY`. *(Enrich-time verify removed
  2026-07-16 ? send-only.)*
- Animated icon libs (`lucide-animated` / `lucide-react-motion`) need `motion` and
  are fine for client components; keep custom `icons.tsx` for now and adopt
  selectively later (nav + Find CTA) rather than a blanket swap.

### 2026-07-15 ? Studio chrome + lead columns
- Unified studio/settings top padding (`pt-6`/`sm:pt-8`) so Pipeline no longer
  sits higher than Dashboard/Boards. Shared `<Select>` (`.select-ink`) for
  native dropdowns. Lead delete + `customFields` (migration `0013`); column
  defs/visibility stay in localStorage. Draft emails are template-based
  (`generateDraft`), not LLM ? Settings ?Sales pitch? maps to `offerNotes`.

### 2026-07-15 ? Duplicate Default boards = race without unique index
- Concurrent `ensureDefaultBoard` calls created two `is_default=1` rows; migration
  0011 only had a non-unique index. Fix: dedupe in service + `0012` partial
  unique index on `(workspace_id) WHERE is_default = 1`. Sidebar board filter
  must travel in nav URLs ? otherwise Leads/Pipeline silently show ?all?.

### 2026-07-15 ? Boards migration must land before UI
- Shipping ADR 0014 code without `npm run cf:migrate` makes every
  `/api/boards`, `/api/board`, `/api/dashboard`, and board-aware import return
  `D1_ERROR: no such table: boards` (browser shows opaque 500s). Always apply
  remote D1 migrations in the same release window as schema-dependent deploys.

### 2026-07-15 ? First-class Boards (ADR 0014)
- `Board` entity + `Lead.boardId` / `Run.boardId`; Default board auto-created
  per workspace; orphans back-filled via `ensureDefaultBoard`.
- Sidebar: Dashboard (top), Boards nav, board picker above account (All =
  default filter). Search/import open `BoardAssignModal` (no inline Current/
  New list). Migration `0011_boards.sql`.

### 2026-07-15 ? Settings save false-positive + send path bugs
- Root cause of ?Maileroo not saving?: `getCtx` could scope D1 to workspace
  `"local"` under auth ? UPDATE 0 rows while API returned `{ ok: true }`. Fixed
  with fail-closed `AuthError` + `NotFoundError` when `updateWorkspace` is null.
- Empty inactive key fields wiped the other provider on PATCH ? now dirty-only
  (+ explicit clear flags). Secrets never SSR?d; form uses `has*Key` flags.
- `preferredSendPath` (migration 0010): Google only when path is Pro. Metered
  demo sends no longer mark Contacted. Magic link requires successful `signIn`.

### 2026-07-15 ? Easy Maileroo send + safe test guidance
- ADR 0011: Easy path is Resend **or** Maileroo BYO key (`mailerooApiKey` +
  `easyEmailProvider`). Verify (Zeruh) stays separate from Maileroo send.
- Migration `0009_maileroo_send.sql` for D1; JSON store normalizes defaults.
- Safe E2E testing: leave sends in **demo/simulate** (no BYO key / no Google
  connect), or send only to addresses you own. Never blast fake lead emails
  from personal Gmail or a production domain.

### 2026-07-15 ? Google mailbox OAuth E2E (local)
- Env: `GMAIL_OAUTH_CLIENT_ID` / `SECRET` ? Connect Google enabled in Settings ? Pro.
- Flow: `/api/mailbox/google/start` ? consent ? callback stores AES-GCM refresh
  token on workspace (`connectedMailbox`); send prefers Gmail over Resend.
- Warmup self-report (age + volume) at connect ? soft daily recommend (UI).
- **Hostinger/GoDaddy:** registrar doesn't matter for Resend ? user pastes
  SPF/DKIM/DMARC at wherever DNS is hosted; Resend never needs the registrar
  account. Same for Cloudflare/Namecheap.
- **Pro ? Hostinger/Zoho mail:** Pro OAuth is Google Workspace / Microsoft 365
  only. Zoho/Hostinger/cPanel mailboxes ? Easy (Resend) + domain DNS. No
  Hostinger OAuth ? they aren't a Gmail-style send API.
- Prod still needs Wrangler secrets + D1 migration 0008.

### 2026-07-15 ? ADR 0010 accepted + studio UX fixes
- **ADR 0010 accepted:** Google mailbox OAuth first; multi-inbox deferred.
  Warmup: free = slow manual ramp; automated networks are paid ? no free
  durable warmup product to rely on; no in-house network.
- **Bug:** `newId` used Node `crypto.randomUUID` ? broke client notes in
  LeadDrawer (local + prod). Fixed via `globalThis.crypto.randomUUID`.
- **UX:** removed Outreach ?Before real inbox delivery? banner ? simulate
  confirm modal on send when no provider; pipeline columns shorter; parked
  stages collapsed by default; lead info drawer centered; Easy/Pro toggle
  right-aligned on Settings.

### 2026-07-15 ? Easy send path shipped (P0) + mailbox ADR proposed
- Deleted root `SKILL.md` (data-scraper-agent) ? wrong stack; noted in roadmap.
- Settings: Easy (Resend wizard) vs Pro (coming soon) via `SendSetupPanel`.
- Live DNS: `fetchResendDomainHealth` + `POST /api/providers/resend/domain-health`;
  Domain health is the Sending hero (copyable SPF/DKIM + DMARC hint + poll).
- Webhooks: Resend tags `lodestar_ws` / `lodestar_outreach`; fallback
  `findLatestSentByEmail` (cross-workspace). ADR **0010** proposed for OAuth ?
  do not implement until accepted.
- Sequence templates remain Day+3/+7 HITL stubs (P1 polish later).

### 2026-07-15 ? Dual send plan + agent scrape tooling
- **Push policy:** user wants commit+push every meaningful change.
- **Plan:** `docs/roadmap-send-paths.md` ? Easy=Resend+DNS guide; Pro=Google/
  Microsoft mailbox (ADR first). OSS backlog ranked P0?P2.
- **gstack `/scrape`:** Claude Code browser extract skill ? useful for agent QA,
  not Lodestar production search (we use Firecrawl/Exa).
- **Root `SKILL.md` data-scraper-agent:** wrong stack (Python/Actions); don?t
  adopt for product scraping ? **file removed**.
- **Leads UX:** centered Export/layout toggles; table viewport-capped scroll.

### 2026-07-15 ? Cold email infra reality + OSS notes
- **CI:** `.github/workflows/ci.yml` is live; push `e8b4512` ? Actions success.
- **Smartlead ? Resend:** competitors send through **warmed Google Workspace /
  Microsoft 365 inboxes** (OAuth/SMTP). User still configures DNS (SPF/DKIM/
  DMARC) on their domain; tools guide + check, they don?t silently own the
  registrar. Claimed ?automatic DNS? usually means: buy domains via partner,
  show copy-paste records, poll until verified, plus mailbox warmup.
- **OSS inspiration:** [Wu-Wei-Mail](https://github.com/LuiHedlund02/Wu-Wei-Mail)
  (multi-inbox SMTP + IMAP replies; warmup still hard); OutreachStud-io
  (planned DNS checks / rotation ? code early); PaulleDemon Email-automation
  (templates/follow-ups, BYO SMTP). Lodestar should stay HITL + BYO sender;
  mailbox-connect is a later product bet, not a Resend feature toggle.
- **UI:** Outreach + Pipeline columns use `100dvh` height; Pipeline cards are
  whole-card drag with circled-i info (no grip / advance arrow).

### 2026-07-15 ? Outreach UX + send 400/409 + P1 bets
- **Send 400 then 409:** Resend/provider failure returned 400 and used to set
  outreach `failed`; retry then 409 (not approved). Now keep `approved` + store
  error so retry works after fixing domain/key.
- **Setup:** verified From domain in Resend + API key (platform or workspace).
- **Outreach UI:** 3-column Needs/Review/Ready; section batch buttons; Edit =
  draft-only drawer; ? = lead info (no composer).
- **P1:** sequence Day+3/+7 notes on send; `/api/webhooks/resend`; cross-run
  dedupe; Settings domain-health checklist; `RESEND_WEBHOOK_SECRET` in
  `.env.example`.

### 2026-07-15 ? Studio IA + enrichment polish + competitor backlog
- **Nav:** Leads (`?view=leads`) and Outreach (`?view=outreach`) tabs; Pipeline
  is kanban-only. Search mode sits left of leads-to-find.
- **Drawer:** CRM stage pill (not ?In review?); dated Notes journal; full
  address shown; Source URL removed from fit reasons.
- **Enrichment:** privacy/consent blurbs filtered; prefer meta description;
  intl street regex; demo leads get street addresses; table shows short city.
- **Skills:** accessibility, adr-skill, dogfood, acquire-codebase-knowledge
  copied into `.cursor/skills/` (SkillRepo CLI needs a key for auto-sync).
- **Backlog:** `docs/decisions/competitor-features-2026-07.md` (Smartlead etc.).

### 2026-07-15 ? CI, verify path, Resend?Maileroo, pipeline parked flat
- **GitHub Actions** `.github/workflows/ci.yml` ? `tsc` + lint on push/PR.
- **ADR 0009:** Resend = send; Zeruh (Maileroo Verify) = verify
  (`MAILEROO_VERIFY_API_KEY`). Filter on enrich; block undeliverable on send.
- **Pipeline:** Not Interested + Discarded are peer columns (no nested Parked).
- **Selects:** `.select-ink` + `color-scheme: dark` for option menus.
- **Skills:** see `.cursor/skills/lodestar-agent-boosters` + SkillRepo links
  (accessibility, ADR, dogfood).

### 2026-07-15 ? Pipeline polish, Discarded, dev plan override
- **Pipeline cards:** vertical centering via `items-center` + content
  `justify-center`; column scroll needs outer `max-h` + body `min-h-0
  overflow-y-auto` (flex children otherwise grow and clip).
- **Card subtitle** was `tags[0]` = first niche word ? looked like a wrong
  category. Now email ? location ? website. Tags still niche phrase + city.
- **aboutBlurb** = first usable sentence from scraped page content / meta
  description (`extractBlurb`); often SEO junk ? filter cookie/nav openers.
- **Discarded** CRM stage sits beside Not Interested under Parked (bad-fit
  leads vs prospect declined). No DB migration ? `crm_stage` is free TEXT.
- **Dev mode** can force plan via `POST /api/workspace/set-plan` (no Stripe).

### 2026-07-15 ? Tour v2, local settings, deliverability research
- **Tour:** separate pipeline-board + leads-table steps; tip waits until
  anchored (no center flash); Resend step = BYO domain, tip prefers left;
  confetti bursts from sides.
- **Localhost:** `ensureLocalWorkspace` so Sending identity is editable on
  JSON store; usage bars shown (tracked, not hard-capped) ? explains why they
  were missing (`metered === false` hid them).
- **Do not** give clients a shared Lodestar send domain ? burns reputation;
  Resend BYO is correct for v1; cold scale later = warmed Google/MS inboxes
  or Instantly/Smartlead (see `docs/email-providers.md`).
- **AGENTS.md #8:** commit and push after every meaningful change (for now).

### 2026-07-15 ? Tour polish, LUMIA sign-off, click-select pipeline
- **Stale `.next` chunks** ? 404 on `app-pages-internals.js` after heavy HMR;
  fix is delete `.next` + restart `npm run dev` (hard refresh).
- **Tour:** smarter tip placement (above/below/side), scroll-into-view,
  progress dots, Resend step, confetti on finish.
- **Sign-off:** profile builds `Name / Role | Company / site`; drafts use that
  block; mailing address appended at send only when lead location looks US.
- **Pipeline:** drag to move stages; Approve all lives only on Outreach
  (one toast with count). Draft all stays on New column.

### 2026-07-14 ? Search lead-count, quieter compliance, Spanish drafts
- **`maxLeads` on CreateRunInput** ? UI offers 5/10/15/25; Free capped at
  `FREE_MAX_LEADS_PER_RUN` (10) + monthly credits; paid uses `MAX_LEADS_PER_RUN`
  (default now 25).
- **Drafts no longer embed the scammy ?Sent by? STOP?? block.** Editable body
  stays human; a quiet address + opt-out line is appended only at send time
  (`complianceFooter` in `sendApprovedOutreach`).
- **One name field:** Sending identity ?Your name? syncs to localStorage
  `displayName` for draft sign-off; Outreach profile no longer asks again.
- **Reply-to ? CC.** Reply-to routes replies; CC on cold outreach hurts
  deliverability ? keep sharing threads after they reply.
- **Physical address** remains for CAN-SPAM / ready-to-send checklist, even
  though the draft UI no longer shows the verbose footer.

### 2026-07-14 ? Phase C + D product code (roadmap complete)
- **Bulk send removed from Pipeline.** Roadmap ?per-lead send? means Approve
  can be bulk/selected; Send stays in the drawer only (Art. I.1).
- **`deliveryStatus` on Outreach** (`unknown|sent|bounced|replied`) is the
  stub for future Resend webhooks ? same field, no schema churn. Marking
  `replied` also advances CRM ? `in_conversation`.
- **Saved ICPs = localStorage** (`src/lib/saved-icps.ts`) for zero-key demo;
  server persistence can wait until metered multi-user needs sync.
- **Phase D deploy is ops, not missing architecture** ? D1/auth/Stripe already
  wired; live path needs `AUTH_SECRET`, Stripe secrets, `cf:migrate` through
  **0007**, webhook URL. Usage bars only appear when `workspace.metered`.

### 2026-07-14 ? Table Status = CRM stage; Excel export; Settings on account card
- **Two status models confuse users in the table.** `LeadStatus` (?In review?)
  is email-workflow; Pipeline columns use `crmStage`. Table Status must show
  `CrmStagePill` so it matches the funnel position the user just dragged to.
- **Excel over CSV for export:** `exceljs` (dynamic `import()` on click) gives
  aurora-styled headers, stage fill colors, frozen header, auto-filter ? better
  than plain CSV for agency handoff without a server route.
- **Settings belongs on the account card**, not Workspace nav ? Search /
  Pipeline / Runs are work surfaces; settings is account chrome. Keep Sign
  in/out as nested buttons with `stopPropagation` so the card can be a Link.
- **Pipeline email badge key was wrong:** `OutreachStatus` uses `"draft"`, not
  `"queued"` ? badge map must use `draft` or ?Draft ready? never shows.

### 2026-07-14 ? Pipeline UX polish + chrome-devtools MCP
- **chrome-devtools-mcp** wired in `~/.cursor/mcp.json` (`npx -y chrome-devtools-mcp@latest`).
  Use it for live DOM/layout/network/memory debugging; keep Playwright for
  scripted smoke. Reload MCP servers in Cursor after config changes.
- **Pipeline bulk actions are column-local:** Draft/Approve on New; Send on
  Contacted. Global bulk bar removed ? actions sit next to the work.
- **Not Interested collapses by default** so the main kanban is 4 equal columns
  (more card width). Droppable target still accepts drags when collapsed.
- **Map pins colored by `crmStage`** (mist/amber/aurora/aurora-light/rose) with
  a small legend ? same palette as Pipeline column dots.


### 2026-07-14 ? Auth edge split, lockfile, Studio modularize, docs hygiene
- **Email providers must not live in `auth.config.ts`.** Auth.js asserts an
  adapter whenever an email/magic-link provider is registered. Middleware uses
  the edge config with no adapter ? `MissingAdapter` spam whenever
  `RESEND_API_KEY` is set locally. Fix: Credentials-only on the edge; Resend +
  Nodemailer only in `auth.ts` **and only when a D1 adapter exists**.
- **`package.json` / `package-lock.json` must stay in sync for Cloudflare.**
  CF builds use `npm ci`. Adding `@dnd-kit/*` + `leaflet` to `package.json`
  without regenerating/committing the lockfile fails install with "Missing: ?".
- **Studio split:** keep orchestration in `Studio.tsx`; Pipeline kanban ?
  `PipelineView.tsx`, runs list ? `RunsView.tsx`, empty/layout chrome ?
  `StudioHelpers.tsx`. Dead `AccountMenu.tsx` removed (sign-out is in shell).
- **Docs inventory:** keep all ADRs (superseded 0003 is history, not clutter).
  Keep `business-plan.md` (strategy) vs `commercialization.md` (build) separate ?
  cross-link only. No merge of email-providers into how-it-works.
- **Chrome DevTools for agents** (Chrome 150+ / chrome-devtools-mcp): memory
  snapshots, extension mgmt, bundled skills, URL allow/block patterns. Useful
  for agent UI debugging when Playwright alone isn't enough ? see
  https://developer.chrome.com/blog/new-in-devtools-150/#devtools-for-agents

### 2026-07-14 ? CRM stage model + Pipeline dnd-kit + follow-ups + location autocomplete
- **CRM stage is a separate field from email-workflow status.** `LeadStatus`
  (queued/approved/sent/?) drives the email flow; `CrmStage` (new/contacted/
  in_conversation/closed/not_interested) drives the Pipeline kanban. The two
  concerns are fully independent ? both live on the Lead.
- **Auto-advancing crmStage on send.** When `sendApprovedOutreach` succeeds,
  `service.ts` reads the current lead's `crmStage` and advances it from "new"
  to "contacted" (with `contactMethod: "email"`) only if it's still "new". Any
  manually set stage is left untouched.
- **dnd-kit PointerSensor + `distance: 8` cleanly separates click from drag.**
  Cards have a separate grip handle icon for the drag `listeners`; the click
  area (`onClick`) is a sibling button. This avoids the drag/click collision
  without any custom state tracking.
- **LocationSuggestion type exported from the route file.** The geocode route
  exports `LocationSuggestion` as a named type so `client-api.ts` can import
  it with `import type` ? keeps the type colocated with the API that produces it.
- **Unicode curly quotes inside TypeScript string literals break the parser.**
  `"` (U+201C) and `"` (U+201D) are treated as string terminators by the tsc
  parser, not as ordinary characters. Fix: use ASCII `"` or single-quote strings.
- **`followUps` stored as JSON TEXT in D1** (same pattern as `emails`, `phones`,
  etc.). The `parseFollowUps` helper in `d1-store.ts` deserialises safely.

### 2026-07-14 ? Codebase + docs audit

- **`docs/commercialization.md` was actively misleading.** It was written when
  Supabase was the planned stack (before ADR 0005 switched to D1/Auth.js). The
  copy-paste prompt inside it said "Auth + DB: Supabase" ? an agent following it
  would build the wrong thing. Rewritten to reflect the actual D1/Auth.js stack
  and current phase status (all four commercial phases built; only deployment
  remains).
- **`GET /api/outreach` does not exist** ? the route file only has `POST`. No
  dead route to clean up. `listOutreach()` exists on `LeadRepository` but is not
  exposed to the client, which is correct (board data comes through `/api/board`).
- **"New" pipeline column is intentionally always empty.** Auto-drafting during
  the run moves every lead from `new` ? `queued` immediately. This is a known
  UX quirk documented now in `how-it-works.md` �3. The fix (when desired) is a
  separate `crmStage` field on Lead that the user advances manually ? keeping the
  email-workflow status (`queued/approved/sent`) separate from the CRM stage
  (`New/Contacted/In Conversation/Closed/Not Interested`).
- **Improvement backlog recorded.** Top items: location geo-picker (multi-select
  country/city), CRM stage model (prerequisite for drag-and-drop + follow-ups),
  bulk draft/approve, lead notes, saved ICPs, Outreach tab consolidation into
  Pipeline, keyboard shortcuts in the drawer.

### 2026-07-14 ? Phase A finish + Phase B lead quality
- **Sender name is API-safe via the Run, not localStorage.** Added `Run.senderName`
  (types ? both stores ? migration `0004`). The client puts the sender-profile
  `displayName` into the create-run payload; `generateDraft` reads `run.senderName`.
  The compliance footer keeps the **env** from-identity (`OUTREACH_FROM_*`) ? only the
  sign-off is personalized. Keeps constitution Art. III.5 (no secrets/localStorage on
  server) intact and makes re-drafts consistent.
- **"Open run on board" = pin an `activeRunId` and overlay it in `refresh()`.** The
  board API still returns the latest run + capabilities/workspace; when a run is pinned
  we fetch `/api/runs/{id}` and overlay `{run, leads}`. A new search / demo / clear
  resets the pin. Avoids a second board endpoint.
- **Better company names:** many scraped titles are page names ("Contact Us", "Home").
  Split the title on separators, skip a generic-segment set, take the first brand
  segment, else prettify the domain base. Existing saved leads keep old names ? only
  new runs benefit (naming happens at enrich time).
- **Email hygiene** lives in `extractEmails`: plausibility (single @, dotted 2?24 TLD,
  no edge/double dots), disposable-domain + no-reply/junk filtering, and personal-
  before-generic (`info@`, `hello@`) ranking so the most contactable address is primary.
- **`City, ST` needs a real region code.** Validating the 2-letter code against a
  US/CA set removes prose false-positives ("Learn, MO?") that were polluting map pins.
- **`npm run smoke` aborts natively on Windows** (`Assertion failed:
  !(handle->flags & UV_HANDLE_CLOSING)`, libuv async.c) on the **2nd** `fetch` ?
  localhost *and* 127.0.0.1, with/without `--experimental-strip-types`. It's a Node/
  undici keep-alive teardown bug, not app code (create-run + all executed asserts pass;
  the browser hits `/api/board` fine). Verified the flow via Playwright + in-page
  `fetch` instead. TODO: give the harness a no-keep-alive dispatcher.

### 2026-07-14 ? Funnel UX + map Playwright proof + credit copy
- Map blank was Leaflet remount + tile CDN fragility; Playwright confirmed fix
  (tiles + 11 markers). OSM tiles used instead of Carto-only.
- Firecrawl remaining can exceed monthly plan allotment (rollovers) ? never render
  as `remaining / plan left`; show `N credits left � plan/mo`.
- Marketing Sign in ? Open studio. Sidebar gained Pipeline / Runs / Export / Help.
- Strategy recorded in `docs/roadmap-next.md`: features/funnel before more UI MCPs.

### 2026-07-14 ? UX pass: nav consistency, sidebar, map, Maileroo-first, Firecrawl formats
- Shared `SiteNav` on landing/pricing/login; studio uses `StudioShell` sidebar with
  hover-animated icons. Auth modal gates "Open the studio" (guest continue in demo).
- Leads default to **table**; added **Map** view (Leaflet + Nominatim geocode of
  search location, jittered pins ? leads only store a location string today).
- Firecrawl search no longer sends `scrapeOptions.formats` on `/v1/search` (that
  path was returning format validation errors); search first, then `/v1/scrape`
  markdown for top hits.
- Email preference aligned with `docs/email-providers.md`: **SMTP/Maileroo first**,
  Resend optional. Magic-link Nodemailer provider registered in `auth.ts` (server);
  sender.ts tries SMTP before Resend.

### 2026-07-14 ? Commercial build (Phases 1?4): auth, workspaces, plans, Stripe, deploy
Shipped the full commercial MVP in one pass. Key facts learned:
- **`@opennextjs/cloudflare` exposes `getCloudflareContext()`**, not the older
  `getRequestContext()` (next-on-pages). Bindings are on `.env` (e.g. `env.DB`).
- **A local D1 proxy IS available during `npm run dev`** (getCloudflareContext
  resolves an empty miniflare D1), which broke demo mode with `no such table`.
  Fix: `getD1Binding()` returns `undefined` unless `NODE_ENV === "production"`,
  so `npm run dev` is always JSON-store/demo; use `npm run cf:preview` for D1.
- **Auth.js edge split is mandatory:** `src/auth.config.ts` (no DB, used by
  middleware) vs `src/auth.ts` (D1 adapter + workspace-provisioning jwt callback).
  Importing `JsonStore` (which imports `fs`) into middleware breaks the edge build.
- **JWT module augmentation path is `@auth/core/jwt`**, not `next-auth/jwt`
  (the latter throws "module cannot be found" in a `declare module`).
- **next-auth pulls `jose`**, which triggers benign build warnings about
  `CompressionStream`/`DecompressionStream` not being in the Edge Runtime. Auth.js
  doesn't compress JWTs and Workers provides these APIs, so it's a no-op.
- **`nodemailer` had to bump 6?7** to satisfy `@auth/core`'s peer range.
- **Metering is gated on the D1 binding** (`metered = !!binding`), NOT on auth ?
  guarantees the JSON-store/demo path is always free + unmetered (Art. I.2).
- **Stripe webhook uses `constructEventAsync`** (Web Crypto) over the raw
  `req.text()` body; App Router needs no body-parser opt-out (that's Pages Router).
- Service functions now take a `Ctx { db, workspaceId, metered }`; `getCtx()`
  (src/lib/request-context.ts) is the single place that resolves the binding +
  session ? scoped repo. See ADRs 0006/0007/0008.

### 2026-07-14 ? Switched from Supabase to Cloudflare D1 + Auth.js (ADR 0005)
Supabase was chosen in ADR 0003 for "auth + DB in one". Revisited immediately
when it became clear the lead dev already uses Cloudflare D1 + Auth.js on
another project, eliminating the learning-curve advantage of Supabase. Key
findings: (1) RLS is defense-in-depth, not the primary isolation mechanism ?
service-layer workspace scoping is. (2) D1 reads are faster at the edge than
single-region Postgres. (3) Staying 100% Cloudflare reduces vendor count.
SQLite array limitation: `emails[]` etc. serialised as JSON TEXT ? handled
transparently in `d1-store.ts` with `JSON.parse/stringify`. `getDb(binding?)`
is the injection point; no binding ? JsonStore (local/demo unchanged).

### 2026-07-14 ? Phase 0 Supabase swap: selection is env-driven, JSON is default
`getDb()` now returns `SupabaseStore` only when `SUPABASE_URL` + a Supabase key
are set (`config.ts::databaseProvider()`), else `JsonStore`. This keeps zero-key
demo/offline mode intact. Repository behaviors are mirrored exactly (listRuns =
newest first via `order created_at desc`; listLeads = `order fit_score desc`).
Timestamps are `timestamptz` normalized back to ISO in the mapper. Phase 0 has
**no `workspace_id` and no RLS** ? the server uses the service-role key (bypasses
RLS); RLS + workspaces are Phase 1. `outreach.lead_id` is `unique` so
`getOutreachByLead` stays a safe single-row lookup. Note: OpenNext/Workers can't
use the `fs`-based JSON store ? production must be Supabase (ADR 0004).

### 2026-07-14 ? `npm run smoke` targets :3000; a stale server hijacks it
If port 3000 is already in use, `next dev` silently moves to 3002, but the smoke
script defaults to `http://localhost:3000` and will hang against whatever stale
process holds 3000. Point it explicitly: `$env:SMOKE_BASE_URL="http://localhost:3002"`
(PowerShell) before `npm run smoke`, or free port 3000 first.

### 2026-07-13 ? v0 MCP replaces 21st.dev Magic for component generation
21st.dev Magic MCP hit its 100-credit free-tier monthly cap (credits, not a
config issue). Switched to **v0 by Vercel** (`v0-mcp-server` npm package) as
the primary UI generation tool ? better fit for Next.js/App Router/shadcn/
Tailwind stack, returns full file paths + code, and has a comparable free tier.
21st.dev key kept in mcp.json since logo search (`logo_search`) is unlimited.
To activate: go to v0.dev/account ? API Keys, paste key into mcp.json
`V0_API_KEY`. Created `.cursor/skills/lodestar-ui/SKILL.md` as a project-level
brand design system reference so any agent builds on-brand UI automatically.

### 2026-07-13 ? Search "mode" toggle (standard/smart/local) added
`CreateRunInput.searchStrategy` drives `search/query.ts::buildQueries`, which
returns 1..N queries. `runSearch` runs each, dedupes pages by URL, enriches,
dedupes by domain, and (for multi-query modes) ranks by fit score before
capping to `MAX_LEADS_PER_RUN`. Smart/local use ~3� provider credits ? gate any
future auto-runs on this. Invariant preserved: still falls back to demo data.

### 2026-07-13 ? Node 24 runs TS scripts without a bundler
`npm run seed` / `scripts/*.ts` run under Node 24's type-stripping. Path aliases
(`@/?`) do **not** resolve there, so keep standalone scripts self-contained with
relative imports (see `scripts/seed.ts`).

### 2026-07-13 ? @21st-dev/magic MCP returns spec-non-compliant content
The Magic MCP (`21st_magic_component_builder` / `_inspiration`) returns tool
results whose content block is missing the required `text` string, so Cursor's
MCP client rejects them (`invalid_union ? expected string, received undefined`);
the builder degrades to `[object Object]`. It's already pinned to `@latest` with
a valid API key, so this is a **server-side format bug**, not config. Workaround:
build components by hand (better brand cohesion anyway) or clear the npx cache
and retry a newer build. Revisit periodically.

### 2026-07-13 ? Firecrawl MCP search returned HTTP 401
`firecrawl_search` failed with 401 during setup, suggesting the configured
Firecrawl key may be expired/limited. The app's live search uses the same key
(`.env.local`); if the app stays in demo mode, verify the key at firecrawl.dev.
Do not transmit the key value from the agent to external services to "test" it.

### 2026-07-13 ? stock-images MCP writes relative to the server's home dir
`download_image`'s `folder` is relative to the MCP server's cwd (the user's home
`C:\Users\alexx`), not the project. Always pass an **absolute project path**
(e.g. `.../LeadGenerator/public/images`) to save into the repo.

### 2026-07-13 ? next 15.5.4 had a security advisory
Bumped to the patched `15.5.20` (the `backport` dist-tag of the 15.5 line) during
setup. Watch for further advisories on the 15.x line.

### 2026-07-14 ? Go-live wizard; demo fallback kept
Do not delete zero-key fallbacks (constitution Art. I.2). Instead: (1) soften
?demo? copy when `canSearchLive` / `canSendEmail` are true, (2) treat placeholder
`OUTREACH_*` values as incomplete via `src/lib/identity.ts`, (3) first-visit
Getting Started wizard + Settings reopen (`/app?setup=1`). Settings Email delivery
now lists Resend and SMTP separately ? Resend was missing from Integrations and
the old SMTP-only footer falsely said ?demo? when Resend was already configured.

### 2026-07-14 ? Onboarding tour + location pick + search UX
- Wizard jumped to step 3 because it auto-selected the first ?incomplete?
  checklist item (search/email already green on prod). Always open on step 1.
- Replaced checklist modal with a coach-mark tour (Search → Pipeline →
  Settings). Tour replay is `/app?setup=1` only (no Settings button).
- EmptyState image+`from-ink-950` gradient removed from Search ? looked like a
  stray overlay under the form.
- Location must be picked from Photon suggestions (or cleared); free-typed
  ?barcelona? let FC return Barcelona SC (NY). Also stop stamping search city
  onto every lead; filter scraped geo mismatches.
- Search progress is staged UI only ? run is still one blocking request (true
  streaming needs async runs + poll).

Worker logs: `Page changed from static to dynamic at runtime /app, reason:
headers` after magic-link. `auth()`/`getCtx` called `headers()` on a route Next
had prerendered as static ? OpenNext 500 (user saw ?505?). Fix:
`export const dynamic = "force-dynamic"` on `/app` layout + page; remove
`getCtx` from layout entirely (wizard uses env identity defaults). Prior jwt
try/catch was necessary but not sufficient. Deploy on Windows: `npm run cf:build`
then `$env:OPEN_NEXT_DEPLOY='true'; npx wrangler deploy` (`cf:deploy` hits
miniflare spawn UNKNOWN).

### 2026-07-14 ? Magic-link From fix + /app harden + landing
Auth mail From placeholder caused silent Resend rejects (fixed earlier). Post-
login `/app` 505: harden jwt provision (try/catch), recover workspace in
`getCtx` if token lacks `workspaceId`, and never let layout getCtx throw.
Branded magic-link HTML via `src/lib/auth-email.ts`. Landing redesigned with
live product preview (map + pipeline) ? dropped missing hero image dependency.

### 2026-07-15 ? Leadify rename + Easy send must not fall through to platform Resend
- **Brand:** user-facing ?Lodestar? ? ?Leadify?. Keep internal `lodestar_*`
  storage keys / Resend tags for compatibility.
- **Easy send bug:** when a workspace Maileroo (or Resend) key was set, failure
  or missing preferred key still fell through to **platform** `RESEND_API_KEY`,
  producing Resend?s ?domain is not verified? while the UI showed Maileroo.
  Fix: return the BYO Easy result (ok or error); only use platform Resend/SMTP
  when no workspace Easy key exists.
- **API key UX:** never SSR the real secret; show a masked value in the input
  when `has*Key` so the field looks filled.
- **Sender profile:** position/company fields were redundant with the editable
  sign-off textarea ? removed from Settings UI (localStorage fields kept).

### 2026-07-15 ? Spammy footers were old drafts + placeholder identity
- Emails that still showed `Sent by Your Name <you@yourdomain.com>` + placeholder
  address + `unsubscribe: mailto:?maileroo.org` were **legacy draft bodies** from
  the initial-commit template (footer used to be baked into the draft). Current
  send also appended a second STOP line ? double footer.
- Fix: `stripLegacyCompliance()` at send; never emit Sent-by / mailto / placeholder
  address; Maileroo send now tags for `/api/webhooks/maileroo` (peer to Resend).
- Draft regenerate now sends Settings `signature` + `defaultOffer` so sign-off
  matches the profile; templates toned down; nav-junk blurbs skipped.

### 2026-07-15 ? Locale drafts + Workers AI for blurbs/pitch
- **Draft language** follows lead `location` (ES/EN/FR/IT/DE/PT) via
  `src/lib/outreach/locale.ts` + multi-copy templates in `draft.ts`. Default EN.
- **Chose Workers AI** over Groq/Gemini: same Cloudflare deploy as D1, no extra
  vendor key in prod (`ai.binding` in wrangler). Local optional
  `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN` REST. Demo stays template/heuristic.
- Lead blurbs polished after live search (concurrency 3). Default pitch:
  Settings ? website + ?Generate from website? ? `/api/ai/pitch`.

### 2026-07-15 ? Leadify identifiers + natural emails + pitch AI
- Runtime keys/tags renamed `lodestar_*` ? `leadify_*` with one-time localStorage
  migration; webhook receivers still accept legacy tags. D1 CF database name
  remains `lodestar-prod` (id-bound).
- STOP / mailing-address footers removed from send path (ADR 0012). User found
  them scammy; constitution Art. I.3 amended.
- Pitch: no heuristic page-sentence fallback (ADR 0013). Cascade Workers AI ?
  Groq ? Gemini; otherwise clear error. Local needs CF REST or `GROQ_API_KEY` /
  `GEMINI_API_KEY`.
- Contacted-without-method highlighted in pipeline; setting method journals a
  follow-up via `updateLeadCrm`.

### 2026-07-15 ? Leads layout + pitch prompt + AI billing notes
- Leads: Export Excel sits next to the title; table/cards/map toggle shares the
  count row. Map fills remaining viewport height; discarded pins hidden; New pin
  color back to mist gray (`#7f92b3`). Outreach Sent is a 4th vertical column.
- Pitch generate for akademo-edu.com regurgitated bilingual homepage slogans
  because the system prompt defaulted to English and didn?t forbid tagline
  paste. Tightened prompt + `outreachLangFromText()` so language follows the
  page and output must be a cold-email offer rewrite.
- Billing: Workers AI = 10k Neurons/day free then ~$0.011/1k on Paid Workers;
  Groq/Gemini only if keys are set (their free tiers apply). Local `.env` has
  neither Groq nor Gemini ? prod uses the `AI` binding.

### 2026-07-15 ? Excel import + CF secrets checklist
- `LEADS_example.xlsx` used **Opportunity** (not Name) plus Excel hyperlink
  objects and `=+34?` formula phones. Old parser mapped Name?empty company so
  only email rows imported, and websites rendered as `[object Object]`. Prefer
  Opportunity > Company > Name; unwrap hyperlink/formula cells; route import ? Leads.
- Re-import skipped the two email rows as workspace duplicates from the first
  broken import; locations were over-shortened. Keep full Address; import mode
  **Current board** merges matches (email/domain) onto the open run and fills
  gaps; **New list** still skips workspace dupes. `displayWebsite` hides junk
  `[object Object]` URLs in UI.
- `wrangler secret list` on Worker `leadgeneration` was missing Gmail/Groq/
  Gemini ? deploy does not clear secrets; document checklist in
  `docs/cloudflare-secrets.md`.
- Outreach ?Needs draft? removed: search + import already auto-create drafts.
- Pipeline card list: drop `scrollbar-gutter:stable` (it reserved only the
  right edge and looked like uneven padding).


### 2026-07-20 ? Firecrawl juice vs Prospeo; MEV vs MillionVerifier; credit burn
- **Prospeo:** still design-only. Firecrawl already deepens top 6 hits into
  `/contact|/about|/team` (max 2 pages) + optional JSON extract (+4 credits).
  Adding a people-DB finder is overkill until we measure email-found % after
  deepen. Prefer squeezing Firecrawl (`map` to find contact URL once, skip
  JSON when regex hits, prefer `standard` search mode) over a second paid key.
- **MEV vs MillionVerifier:** MEV is cheaper at small/solo volume and ships
  **100 free credits/day** (what we already use at send). MV is competitive at
  huge bulk packs + risky-email refunds; not worth a second verify vendor for
  two operators.
- **Consumables for dogfooding:** Firecrawl credits (search 2/10 results +
  scrape 1 + JSON +4) dominate; then MEV verifies-at-send; Workers AI neurons
  for blurbs/pitch; optional Exa if Firecrawl fails; Resend/Maileroo/Gmail for
  actual sends. App plan quotas (leads/sends/verifies) are product meters, not
  vendor free-tier pools.

### 2026-07-20 — Firecrawl map deepen + Insider shared pool
- Replaced English path guessing as the primary deepen with `/v1/map`
  `search=contact` (1 credit) so locale paths like `/contacto` are found.
- Enrichment now covers every search hit up to the run limit (old hard top-6
  left later leads as snippet-only shells).
- Hidden `insider` plan (ADR 0017): shared FC + MEV pools. Still disable
  Firecrawl Smart Upgrade on the API key — app quotas cannot stop vendor
  overages alone.

### 2026-07-21 — Scrape order, raw FC credits, LLM import columns
- Firecrawl pricing: scrape and map are both **1 credit**; map alone does not
  return page text — you still scrape the contact URL. So path guesses /
  homepage `links` before `/map` saves the map credit when `/contact` works.
  JSON extract is the expensive last resort.
- Deepen order is now: reuse search markdown if it has email → homepage
  scrape (`markdown`+`links`) → contact links → path guesses → `/map` → one
  contact scrape → JSON extract. Hits enriched in parallel (concurrency 3).
- Dropped standard/smart UI — only query diversity differed; scrape was
  identical. Single `niche in city` query.
- Insider shows **raw** Firecrawl remaining credits (ADR 0018); no ÷5.
  Imports skip FC quota (plain fetch, no Firecrawl).
- Excel/CSV import maps headers via one LLM call first (any language); alias
  list is demo/zero-key fallback only. Uploads are rare vs draft AI, so the
  LLM cost is fine.
- “Enrichment” = turn a URL/snippet into structured lead fields (company,
  emails, phones, location, about blurb) + fit score. Worth it: search alone
  is not enough for outreach.

### 2026-07-21 — Contact-first scrape; Standard vs Complete; drop /map
- Path *strings* are free; each Firecrawl scrape is still 1 credit (404s too).
  Order: **landing first** (often has email/phone already) → `/contacto` →
  `/contact` only if still no email. No `/map`.
- Never discard a lead for missing email; keep phone, address, category.
- **Standard** = up to N companies. **Complete** = overfetch (~3×N, cap 60)
  and stop once N leads have email (total can exceed N).
- Expensive part of “enrichment” is Firecrawl scrapes, not Workers AI blurbs.
  Still run scrape enrichment on every kept hit — that’s the product.

### 2026-07-21 — Tour copy trim; drop Developer mode from Settings
- Shorter coach-mark copy; no “replay from Settings” CTA. Tour force remains
  `/app?setup=1`.
- Removed `DeveloperModePanel` from admin Settings (plan override for other
  tenants stays on Admin → Users).
- Sending identity **Your name** = inbox From display name
  (`Alex <you@domain.com>`), not email sign-off (that’s Outreach profile).

### 2026-07-21 — One sign-in UI; magic-link needs verified From domain
- Removed duplicate `/login` form — route redirects to `/?signin=1`. Middleware
  does the same for unauth studio hits.
- Forgot-password mail uses platform Resend + `authFromEmail()`. Without a
  verified domain, From is `onboarding@resend.dev`, which **only delivers to
  the Resend account owner** — not “because the site is on workers.dev”, but
  because there is no verified sending domain yet. Fix: verify a domain in
  Resend and set `OUTREACH_FROM_EMAIL` to an address on that domain.

### 2026-07-21 — Insider credits parse harden; drop FC badge; migrate 0025
- `getFirecrawlRemainingCredits` now coerces numeric strings + shares
  `parseFirecrawlCredits` with the usage route (admin “Credits unavailable”
  while the badge showed a number was a parse / shape mismatch).
- Removed studio `FirecrawlUsageBadge` pill (Insider still sees pool on
  Settings / Admin Users).
- Remote D1 applied `0025_find_leads_enabled` — Search toggle was failing with
  `no such column: find_leads_enabled`.

### 2026-07-21 — Find leads on/off + sign-in autocomplete
- Insider “Find leads” disabled while toggle On was `leadsRemaining == null`
  (credits API blip), not the admin pause. Null no longer hard-blocks the
  button; Off keeps the form and disables submit.
- `PasswordField` forced `autoComplete="new-password"` after props spread, so
  sign-in never got `current-password` / email autocomplete.

### 2026-08-24 — Studio chrome: lock chip, credits, notes undo
- Insider “Credits unavailable” in the center meter is Firecrawl’s credit-usage
  API returning null (no key, 4xx, or unparsed body) — not “you’re out.” Header
  hides the Leads meter when remaining is null instead of showing that copy.
  Fetch now tries `/v2/team/credit-usage` then v1.
- Exclusive board lock stays; UI is a Live chip + **Take control** (ADR 0030).
  `rememberDroppedFollowUps` must drop ids that reappear so note-delete Undo
  is not wiped by the next poll.
- Note-delete Undo must live on **Studio**, not LeadDrawer local state. After
  PATCH the drawer can remount (lead snapshot / journal heal); drawer-only
  undo vanished and the overlay hid sibling toasts (`main` is overflow-hidden).
  Parent banner + body-portaled toast with Undo.
