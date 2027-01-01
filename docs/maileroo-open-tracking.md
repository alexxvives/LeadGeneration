# Maileroo open tracking — dashboard setup

Hermes can record Maileroo **delivered**, **opened**, and **clicked** events
for boards that send through Maileroo (Relify / `itsrelify.com`). Resend and
SMTP boards stay **not tracked**.

This page is the checklist for Alex. Do not invent a webhook secret.

## Why Relify sends stayed at `sent`

Verified 2027-01-01 against production (`lodestar-prod`) and the live Worker:

1. All **59** Relify sends (`board_75c0bce8afd79f3225ce`, 2026-12-21 →
   2026-12-30) are still `deliveryStatus: "sent"`. Relify has **zero**
   bounced or replied rows. LUMIA and AKADEMO (Resend) **do** have bounce
   rows, so Resend webhooks are arriving.
2. `POST https://leadgeneration.alexxvives.workers.dev/api/webhooks/maileroo`
   currently returns **503** `{ "error": "MAILEROO_WEBHOOK_SECRET is required" }`.
   Production auth is on, and that secret is **not set**. Hermes rejects every
   Maileroo webhook before it can update a row.
3. Even after the secret exists, the previous handler only accepted
   `x-maileroo-secret` / `Authorization: Bearer`. Maileroo signs the raw body
   with HMAC-SHA256 in **`x-maileroo-signature`**. That mismatch would 401
   real Maileroo deliveries.
4. The previous `mapEvent` ignored `opened` / `clicked`, and mapped
   `delivered` to `"sent"`, so a successful delivery webhook would not change
   the stored status.

Open tracking also needs Maileroo to send those events (webhook URL + event
types) and `tracking: true` on send (now the Maileroo default in Hermes,
unless the board toggle is off).

## What Alex must do in Maileroo

Hermes cannot read the Maileroo dashboard from this repo. After this change
is deployed:

### 1. Set the Worker secret (required — currently missing)

Copy the **shared secret** Maileroo shows for the webhook (Events /
Webhooks). Put that same value on the `leadgeneration` Worker:

```bash
npx wrangler secret put MAILEROO_WEBHOOK_SECRET
```

Do **not** guess a value. If Maileroo has not created a webhook yet, create
it first and copy the secret it shows.

Local `.env.local` uses the same env var name.

### 2. Create the webhook

In the Maileroo dashboard open **Events** (webhooks) and add:

| Field | Value |
| --- | --- |
| Callback URL | `https://leadgeneration.alexxvives.workers.dev/api/webhooks/maileroo` |
| Shared secret | the value stored as Wrangler `MAILEROO_WEBHOOK_SECRET` |

Enable at least:

- `delivered`
- `opened`
- `clicked`
- `failed` (bounce)
- `rejected`
- `complained`
- `deferred`
- `accepted` (optional; Hermes keeps the row at `sent`)

Maileroo signs each POST with `x-maileroo-signature` (HMAC-SHA256 of the raw
body). Hermes verifies that header with `MAILEROO_WEBHOOK_SECRET`. The older
`x-maileroo-secret` / Bearer check is still accepted for manual tests.

### 3. Domains

Maileroo webhooks can be account-wide or scoped to domain IDs.

- **`itsrelify.com`** must be covered (Relify / `info@itsrelify.com`).
- If another Hermes board sends through the **same** Maileroo account, one
  webhook is enough **as long as** that domain is included (or the webhook
  is not domain-scoped).
- A **separate** Maileroo account needs its own webhook to the same Hermes
  URL. If that account has a different shared secret, Hermes today has only
  the platform `MAILEROO_WEBHOOK_SECRET` — use one Maileroo account, or the
  same secret, until per-account secrets exist.

LUMIA (`itslumia.com`) and AKADEMO (`akademo-edu.com`) send through **Resend**,
not Maileroo. They do not need this Maileroo webhook. Resend opens are still
not tracked in Hermes.

### 4. Tracking toggle

Maileroo help: open/click tracking is on by default per domain (Domain →
DNS Records → Settings). Hermes now also sends the API field **`tracking`**
(`true` unless the board setting is off).

In Hermes: **Settings → Sending**, sidebar board **Relify**, switch
**Track opens and clicks**. Default on. Tracking pixels can hurt cold-email
deliverability.

Each Maileroo **domain** can still disable tracking in Maileroo. Leave it on
for `itsrelify.com` if you want opens. Other Maileroo sending domains need
the same domain setting if you add them later.

### 5. After deploy

1. Merge/deploy this change (migration **0053** + runtime `ensureWave3Schema`).
2. Set `MAILEROO_WEBHOOK_SECRET`.
3. Save the Maileroo webhook.
4. New Relify sends can move `sent` → `delivered` and record opens/clicks.
   The existing 59 rows stay `sent` until a **new** event arrives; Maileroo
   does not replay historical opens.
5. For per-lead click attribution: **Settings → Sending**, Relify board,
   set **Signature website** to `https://www.itsrelify.com` and turn on
   **UTM on signature link**. HTML mail keeps the visible text
   `www.itsrelify.com`; the href becomes
   `https://www.itsrelify.com/?utm_source=hermes&utm_medium=email&utm_campaign=relify&utm_content=<lead_id>`.
   Maileroo click tracking then records which lead clicked. Plain-text
   signatures stay unchanged so wrapping does not break.

## Automatic opens

Hermes stores Maileroo `event_data.ip` and `event_data.user_agent` only
when the webhook includes them. An open is **automatic** only with
positive evidence:

- User-agent contains `GoogleImageProxy`
- Client IP is in Apple `17.0.0.0/8` (Mail Privacy Protection)
- Open arrives within 10 seconds of `delivered` (or `sent` if delivery
  is unknown)

Missing IP and user-agent is treated as a real open unless the 10-second
rule matches. `real_open_count` counts only non-automatic opens.
`open_count` still counts every open event.

## Google Postmaster Tools (`itsrelify.com`)

Use this to watch Gmail spam rate and reputation for Relify mail. Data
covers messages sent to personal `@gmail.com` / `@googlemail.com` inboxes.

1. Sign in at [https://postmaster.google.com](https://postmaster.google.com)
   with a Google account.
2. Click **Add new domain**. Enter the DKIM or SPF domain used for Relify
   send: `itsrelify.com`.
3. Open **Verify domain**. Copy the TXT record Google shows. It looks like
   `google-site-verification=…`.
4. In the DNS host for `itsrelify.com`, add:
   - Type: `TXT`
   - Host / name: `@` (apex)
   - Value: the exact `google-site-verification=…` string from Postmaster
5. Return to Postmaster and click **Verify**. Google usually confirms
   within a few minutes (up to about 10).
6. Optional: **Manage users** to share the dashboards.

Do not invent a verification string. Copy the one Postmaster generates
for that Google account.

## Open-rate math

- **Open rate** = unique opens ÷ **delivered** when any delivery webhook
  exists for the board; otherwise unique opens ÷ **sent** (bounced excluded).
- **Click rate** uses the same denominator.
- Dashboard tooltip / hint and MCP `get_board_metrics` state which basis
  (`openRateBasis`: `delivered` | `sent`).
- Resend / SMTP: Dashboard and MCP return `null` / UI **—** / **Not tracked**,
  never 0%.
