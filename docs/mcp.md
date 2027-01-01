# Hermes MCP — agent guide

This is the source of truth for agents that operate Hermes over MCP.
The same text is published at [`/docs/mcp`](/docs/mcp). Settings → MCP
links here. Every claim below was checked against the current server
code (`src/lib/mcp/`, `src/lib/service.ts`, `src/lib/api-keys.ts`).

If a behavior is missing, this page says so. Do not invent retries,
locks, or idempotency that the server does not implement.

---

## 1. Headline rule

**Run the whole outreach flow over MCP. Do not drive the browser UI.**
MCP tool calls are cheaper than clicking the studio, and they reuse the
same send pipeline, quotas, and CRM writes.

Canonical daily flow:

1. `list_due_followups` — due follow-ups reserve daily cap slots. Send
   these before new leads when the board has follow-ups on.
2. `list_outreach_queue` — leads ready for a first email.
3. `get_lead` + `find_duplicate_leads` — read the record and check for
   duplicates before writing or sending.
4. `save_lead_draft` (or `draft_lead_outreach` to fill from the board
   pitch).
5. `send_lead_email` — one lead at a time. Requires `email:send`.
6. `get_board_metrics` — read funnel stats. See §6 for why `sentToday`
   on this tool is **not** the board `daily_send_cap` counter.

There is no blast / send-all tool. Each send is one `send_lead_email`
call (constitution Art. I.1).

---

## 2. Connection

| Item | Value |
| --- | --- |
| Endpoint | `https://leadgeneration.alexxvives.workers.dev/api/mcp` |
| Transport | Streamable HTTP, **stateless**. POST JSON-RPC. No SSE. No `Mcp-Session-Id`. |
| Auth | `Authorization: Bearer hm_…` |
| User-Agent | Send a non-default value, e.g. `HermesAgent/1.0` |

Verified on 2027-01-01 against the live Worker:

- Python `urllib` default `User-Agent: Python-urllib/3.x` → Cloudflare
  **HTTP 403**, body `error code: 1010`. The request never reaches Hermes.
- Default `curl` User-Agent from this environment reached Hermes
  (**HTTP 401** without a valid key). Still send a custom User-Agent so a
  later Cloudflare rule cannot break the client.

GET and DELETE `/api/mcp` return **405**. OPTIONS is the CORS preflight.

Local demo: `http://localhost:3000/api/mcp` with the same headers.

### curl

```bash
curl -sS https://leadgeneration.alexxvives.workers.dev/api/mcp \
  -H "Authorization: Bearer hm_YOUR_TOKEN_HERE" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json" \
  -H "User-Agent: HermesAgent/1.0" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"my-agent","version":"1.0"}}}'
```

### Python

```python
import json
import urllib.request

URL = "https://leadgeneration.alexxvives.workers.dev/api/mcp"
TOKEN = "hm_YOUR_TOKEN_HERE"  # placeholder — never paste a real token into docs

def mcp(method, params=None, id=1):
    body = json.dumps({
        "jsonrpc": "2.0",
        "id": id,
        "method": method,
        "params": params or {},
    }).encode()
    req = urllib.request.Request(
        URL,
        data=body,
        method="POST",
        headers={
            "Authorization": f"Bearer {TOKEN}",
            "Content-Type": "application/json",
            "Accept": "application/json",
            "User-Agent": "HermesAgent/1.0",
        },
    )
    with urllib.request.urlopen(req) as res:
        return json.load(res)

print(mcp("initialize", {
    "protocolVersion": "2025-03-26",
    "capabilities": {},
    "clientInfo": {"name": "my-agent", "version": "1.0"},
}))
print(mcp("tools/call", {
    "name": "list_boards",
    "arguments": {},
}, id=2))
```

Tool results are JSON-RPC `result.content[0].text` — a JSON string.
On tool failure, `result.isError` is true and the text is
`{"error":"<message>"}`. Auth failures are HTTP 401
`{"error":"Unauthorized"}`, not a JSON-RPC error object.

---

## 3. Tokens and scopes

Create a token in **Settings → MCP**. The secret is shown once. Keys
are SHA-256 hashed, prefixed `hm_`, and **workspace-scoped**. MCP never
hops to a shared-board tenant: a key only sees boards in the workspace
that minted it.

`createWorkspaceApiKey` does **not** check an owner role. Any signed-in
session on that workspace can mint or revoke tokens. If two people share
one login, either session can create a key. Prefer the workspace owner
minting send-capable keys.

`email:send` is an opt-in checkbox, **unchecked by default**. It is never
implied by `leads:write` or `outreach:write`. REST `/api/send` stays
session-only.

Legacy stand-in: a key that only has `leads:write` can still call
`boards:write`, `outreach:write`, and `tasks:write` tools. `email:send`
has no stand-in.

| Scope | Tools |
| --- | --- |
| `leads:read` | `get_lead_schema`, `list_leads`, `find_duplicate_leads`, `get_lead`, `list_outreach_queue`, `list_due_followups`, `list_tasks`, `list_conversations`, `get_conversation` |
| `leads:write` | `create_lead`, `bulk_create_leads`, `update_lead`, `bulk_update_leads`, `delete_lead` |
| `boards:read` | `list_boards`, `get_board`, `get_outreach_profile`, `list_runs`, `list_mailboxes` |
| `boards:write` | `create_board`, `update_board` (legacy: `leads:write`) |
| `enrich:run` | `find_emails` |
| `metrics:read` | `get_board_metrics` |
| `outreach:write` | `update_outreach_profile`, `save_lead_draft`, `draft_lead_outreach` (legacy: `leads:write`) |
| `tasks:write` | `create_task`, `update_task` (legacy: `leads:write`) |
| `email:send` | `send_lead_email`, `send_test_email` |

A missing scope returns a tool error:
`API key missing required scope: email:send` (or the scope name).

---

## 4. `send_lead_email` and `send_test_email`

### What `send_lead_email` does

Requires `email:send`. Args: `lead_id` (required), optional `subject`,
`body`, `to_email`, `force`.

1. Loads the lead's **current** outreach row. Current = an open row
   (`draft` / `approved` / `failed` / `rejected` / `uncertain`) if one
   exists; otherwise the in-flight or last `sent` row.
2. If that row is `sending` or `uncertain` → error
   `Lead has an in-flight or uncertain send`.
3. If that row is `sent` and `force` is not true → error `Already sent`.
4. If `subject` or `body` is passed, saves a draft. If there is no draft,
   or the current row is `sent` and `force` is true, Hermes drafts from
   the board pitch (`draftOutreach`). A sent row is kept as history; a
   **new** draft row is inserted.
5. Calls `sendApprovedOutreach` — the same pipeline as the studio Send
   click.

`save_lead_draft` after a send also inserts a new draft (the sent row
stays). The next `send_lead_email` then sees an open draft and does
**not** need `force`.

### Idempotency — what exists and what does not

- There is **no client idempotency key** on MCP send.
- A second `send_lead_email` on a lead whose current row is `sent`
  returns `Already sent`. That is a refusal, not a replay of the first
  success payload.
- The pipeline claims `draft|approved|failed` → `sending` and holds
  `send:<outreachId>` for up to 10 minutes so two overlapping sends of
  the **same** outreach id cannot both go out.
- `uncertain` (SMTP timeout after DATA) is **never** auto-reclaimed.
  Do not retry that lead until a human inspects it.
- `force: true` only skips the MCP `Already sent` check so Hermes can
  open a new draft after a prior send. It does **not** skip email
  verify, daily cap, or rate limit. The studio `skipVerify` / “send
  anyway” path is **not** exposed on MCP.

Retrying `send_lead_email` after a network timeout is unsafe until you
`get_lead` and read `draft.status`. If it is `sent`, stop. If it is
`uncertain` or `sending`, stop.

### What a successful send records

On success the outreach row becomes `status: sent`, `deliveryStatus: sent`,
with `sentAt`. The lead is updated:

- `status` → `sent`
- `crmStage` → `contacted` only when it was `new` (later stages stay)
- `contactedStep` → `sent` when the board uses Contacted substages
  (Maileroo tracking boards)
- `email` added to `contactMethods` if missing
- journal line for the send (To + subject)
- `lastEmailAt` (YYYY-MM-DD), `lastEmailSummary` (`Sent: …`), and
  `emailThreadUrl` (Hermes conversation URL, unless a custom http(s)
  URL is already stored)
- first-touch `contactedByName` when leaving `new`
- if board follow-ups are on, one follow-up draft is enqueued
  (`sequenceStep: 1`)

The tool returns `{ sent, queued, messageId, from, to, mailboxId, leadId, subject }`.
`queued: true` means the board pitch has a send window and the row was
scheduled, not delivered yet. MCP cannot drain the schedule
(`Scheduled drain is not available over MCP`).

### `send_test_email`

Requires `email:send`. Args: `board_id`, `to_email`. Sends the board
pitch as a TEST message (or a connectivity check if no pitch is saved).
Does not change a lead. Still hits the per-minute send rate limit.
On a metered workspace with no transport configured, it fails instead of
simulating a send.

---

## 5. Concurrency and the board lock

Current lock (ADR 0030 rev. 2, `acquireBulkLock`): a short-lived lock
taken **only** while an import, Find leads run, or bulk delete is
running. Single-lead create/edit is **not** lock-bound. Overlapping
lead edits use optimistic concurrency (lead `version` + three-way merge)
when the studio sends a concurrency base.

MCP behavior, checked in code:

| MCP action | Board bulk lock | Studio live session / UI disable |
| --- | --- | --- |
| `update_lead`, `save_lead_draft`, `send_lead_email`, most writes | Not checked | Not checked. MCP `userId` is `apikey_<key id>`, so it never matches a human lock holder. |
| `create_lead`, `bulk_create_leads` | Yes — `importLeads` calls `acquireBulkLock(..., "import")`. If another user holds an unexpired bulk lock, the tool error is `"{name} is importing leads on this board — try again in a moment."` | Same lock. |
| Studio exclusive “Live / Take control” presence | MCP does not read or take that presence lock. | A person in the UI can still edit the same lead. Last successful write wins at the row level; MCP does not send a concurrency base, so it does not three-way merge. |

If Alex and Ona share one account, they share one workspace and one set
of MCP keys. MCP will not serialize against whoever has the studio open.

`update_lead` retries the version compare-and-set up to 4 times, then
throws a conflict if the row keeps changing.

---

## 6. Daily limits and throttling

**Per-minute send rate.** Default `SEND_RATE_PER_MINUTE` is **30**.
The window counts recent `sent` + in-flight `sending` rows in the
workspace. Over the limit, send fails with
`Rate limit reached (30/min). Try again shortly.` (`retryAfterMs` is
15000 in the service; MCP only returns the error string). Pace MCP
sends at least ~2 seconds apart.

**Monthly plan send quota.** Metered workspaces can throw a quota error
(`Monthly sends limit reached…`). Insider / unlimited plans skip this.

**Mailbox pool caps.** When the board profile has mailboxes, each
enabled mailbox has a daily cap. `list_mailboxes` returns `dailyCap` and
`sentToday` per mailbox.

**Board `daily_send_cap`.** Default **10**, writable 1–500 via
`update_board`. Enforcement (`dailyCapBlock`) runs **only when
`followupEnabled` is true**. Then:

- Follow-ups and new leads share the cap.
- Due follow-ups reserve slots so new leads cannot fill the whole cap.
- With a mailbox pool, the pool cap wins; otherwise the board cap
  (or 10) is the hard limit.
- Day boundary is midnight **Europe/Madrid**.

When follow-ups are **off**, `dailyCapBlock` returns immediately and
does **not** enforce `daily_send_cap`. The per-minute rate limit and
mailbox caps still apply.

**`get_board_metrics.sentToday` / `dailyCap`.** These are summed from
**workspace mailbox** send counts, not from `countSentSince` for the
board. A board with no mailbox pool reports `dailyCap: 0` and
`sentToday: 0` even after sends. Do **not** treat those two fields as
“sent today vs `daily_send_cap`”. For the cap Hermes actually enforces
when follow-ups are on, read `dailySendCap` from `get_board` /
`list_boards`, `list_due_followups`, and `list_mailboxes`. There is no
MCP field today that returns board-level `countSentSince`.

Recommended pacing: send follow-ups first, then new leads, one
`send_lead_email` at a time, stay under 30/min, stop when a send returns
a daily-cap error.

---

## 7. Lead schema and `update_lead`

Call `get_lead_schema` (or read `leadSchema` on `get_board`). Allowed
values:

- **stage:** `new` \| `contacted` \| `in_conversation` \| `closed` \| `not_interested`
- **substage** when stage is `in_conversation`: `evaluating_pre_demo` \| `waiting_on_demo` \| `evaluating_post_demo` \| `onboarding` \| `unresponsive`
- **substage** when stage is `contacted`: `sent` \| `opened` \| `clicked`
- **contact_methods:** `email` \| `phone` \| `contact_form` \| `instagram` \| `whatsapp` \| `organic`
- **source:** `web` \| `becon` \| `outreach` \| `direct_email`
- **owner:** `Alex` \| `Ona`
- **dates:** `YYYY-MM-DD`
- **email_thread_url:** `http` or `https`

Writable fields also include company, website, emails (first is
primary), phones, contact_name, location, about_blurb, company_type,
country, tags / add_tags / remove_tags, notes, next_action,
next_action_due, last_email_at, last_email_summary, status.

**MCP notes are stored with an `AI:` prefix** (skipped when the text
already starts with `AI:`). Author is `AI (<token name>)`. The same
prefix is applied to new MCP journal notes, follow-ups, and tasks.
`next_action` becomes the soonest pending follow-up; MCP prefixes that
note too.

### Worked `update_lead` example

```json
{
  "name": "update_lead",
  "arguments": {
    "lead_id": "lead_xxx",
    "stage": "in_conversation",
    "substage": "waiting_on_demo",
    "add_tags": ["priority"],
    "remove_tags": ["cold"],
    "next_action": "Send the demo recap",
    "next_action_due": "2027-01-08",
    "email_thread_url": "https://mail.example.com/thread/abc",
    "contact_methods": ["email", "phone"],
    "notes": "Replied asking for Tuesday slots."
  }
}
```

That notes write is stored as `AI: Replied asking for Tuesday slots.`
and appended to the journal.

`tags` **replaces** the list. `add_tags` / `remove_tags` adjust it.
`next_action: null` marks the current next action done.
`email_thread_url` set over MCP wins until the next real email event.

---

## 8. Errors and retries

| Kind | What you see | Retry? |
| --- | --- | --- |
| Missing/invalid key | HTTP **401** `{"error":"Unauthorized"}` | No. Fix the token. |
| Python urllib default UA | HTTP **403** `error code: 1010` (Cloudflare) | No. Set User-Agent. |
| Bad Origin (malformed) | HTTP **403** `Origin not allowed` | No. |
| GET/DELETE | HTTP **405** | No. POST JSON-RPC. |
| Invalid JSON | HTTP **400** JSON-RPC parse error | No. |
| Unknown method | JSON-RPC `-32601` | No. |
| Missing scope | Tool error `API key missing required scope: …` | No. Mint a key with that scope. |
| Validation | Tool error, e.g. `stage must be new \| contacted \| …`, `next_action_due must be YYYY-MM-DD` | No. Fix args. |
| Not found | Tool error `Lead not found` / `Board not found` | No. |
| Already sent | Tool error `Already sent` | No, unless you intend a resend (`force` or a new draft). |
| In-flight / uncertain | Tool error | **No** automatic retry. Inspect the lead. |
| Rate limit | Tool error `Rate limit reached (N/min). Try again shortly.` | Yes, after ~15s. |
| Daily cap | Tool error `Daily send cap reached…` | No until the next Madrid day, or send a due follow-up if the error says slots remain for those. |
| Quota | Tool error with the plan limit message | No until the window resets or the plan changes. |
| Bulk lock | Tool error `… is importing leads on this board — try again in a moment.` | Yes, after a short wait. |
| HTTP **429** | Hermes MCP does not emit 429 today. Rate limit is a tool error on HTTP 200. | If a proxy returns 429, wait and retry. |
| HTTP **5xx** | Worker / upstream failure | Yes, with backoff. After a send timeout, `get_lead` before sending again. |

Safe to retry: 5xx, rate-limit tool errors, bulk-lock tool errors.
Not safe to retry blindly: send after a timeout, `uncertain`, `Already sent`, auth, scope, validation.

---

## 9. Pagination and search (large boards)

`list_leads`:

- `limit` default **50**, max **200**
- `offset` default **0**
- Response: `{ total, limit, offset, leads }`
- Filters: `board_id`, `stage`, `status`, `has_email`, `search`,
  `min_opens`, `min_clicks`, `real_opens_only`, `sort` =
  `opens` \| `clicks` \| `last_opened`

The server loads matching board leads, then filters and slices in
memory. For a board with ~5900 leads (AKADEMO), always pass `board_id`
and page with `limit: 200`. Do not assume one call returns the board.

`search` uses ranked lead search: company, contact name, email, phone,
website. Accent-insensitive, light typo tolerance, stronger matches
first. It does **not** search location, despite an older schema string.

`list_outreach_queue` default limit 50, max 200. It returns leads whose
`crmStage` is `new` **or** `status` is `queued`. It does **not** list
due follow-ups — those are `list_due_followups`.

`list_conversations` default 50, max 200.

Opens/clicks (`min_opens`, `real_opens_only`, …) are Maileroo-only.
Resend/SMTP boards have no tracking counts.

---

## 10. Cheap recipes

### Daily batch send

1. `list_boards` — pick `board_id`, note `dailySendCap` and `followupEnabled`.
2. `list_due_followups` — send due follow-ups first (`send_lead_email` on each `leadId`; the current draft is the follow-up).
3. `list_outreach_queue` with `filter: "email"`.
4. For each lead: `get_lead`, `find_duplicate_leads` with company / emails / website.
5. If the draft is missing or stale: `draft_lead_outreach` or `save_lead_draft`.
6. `send_lead_email`. Wait ~2s. Stop on daily-cap or rate-limit errors.
7. `get_board_metrics` for funnel totals. Do not use its `sentToday` as the board cap counter (see §6).

### Inbox upkeep

1. `list_conversations` / `get_conversation` for replies.
2. `update_lead` with `stage: "in_conversation"`, a substage, `notes` for the reply, `next_action` + `next_action_due`, and `email_thread_url` if you have the webmail link.
3. Move dead leads to `not_interested` or `closed`.

### Dedupe sweep

1. Page `list_leads` (`limit: 200`).
2. For each row, `find_duplicate_leads` with `board_id`, `exclude_lead_id`, company, emails, phones, website.
3. `find_duplicate_leads` is read-only. It never merges or deletes. A human decides `delete_lead`.

### Follow-up run

1. Confirm `followupEnabled` on `get_board`. If false, `list_due_followups` returns `[]`.
2. `list_due_followups`.
3. `get_lead` — skip if stage is `in_conversation`, `closed`, or `not_interested` (send will refuse anyway).
4. `send_lead_email` (no `force` — the follow-up draft is the current open row).
5. Follow-ups share the daily cap with new leads.

---

## Known gaps (do not paper over)

- No MCP client idempotency key.
- `force` is not a verify override.
- MCP does not honor the studio presence lock; only import-style creates take the bulk lock.
- Board `daily_send_cap` is enforced only while follow-ups are enabled.
- `get_board_metrics.sentToday` is mailbox-pool math, not board `daily_send_cap`.
- Token mint is workspace-session scoped, not owner-role scoped.
- `list_leads` search does not include location.
