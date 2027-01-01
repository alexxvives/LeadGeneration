# Reply detection — what Alex must configure

Follow-up emails stay **off** until Hermes can see a real reply for that
board. A bounce webhook is not enough. Hermes has **no IMAP** client.

Verified 2027-01-01:

| Domain | Board | MX today | Hermes send path |
| --- | --- | --- | --- |
| `itsrelify.com` | Relify | Hostinger (`mx1`/`mx2.hostinger.com`) | Maileroo |
| `itslumia.com` | LUMIA | Hostinger | Resend |
| `akademo-edu.com` | AKADEMO | Zoho | Resend |

Apex MX already belongs to a mailbox host, so neither Maileroo inbound
routing nor Resend receiving can take the root domain without moving
those mailboxes.

## How Hermes detects replies today

### Maileroo (Relify)

- Delivery events (`delivered`, bounce, complaint, …) arrive at
  `POST /api/webhooks/maileroo` and need `MAILEROO_WEBHOOK_SECRET`.
  Production currently returns **503** until that secret is set.
- Replies to `info@itsrelify.com` land in the **Hostinger** mailbox.
  They do **not** reach Hermes.
- This change adds Maileroo **inbound routing** handling on the same
  webhook URL. Maileroo authenticates inbound posts with a one-time
  `validation_url`, not HMAC. Hermes confirms that URL, then matches
  `In-Reply-To` / `References` to the stored RFC Message-ID, then the
  sender address.

### Resend (LUMIA, AKADEMO)

- Bounce / complaint / delivered events already arrive.
- Replies use Resend `email.received` on `POST /api/webhooks/resend`.
  That event only fires if Resend is the receiver for the domain (or a
  subdomain / forward that Resend receives).
- LUMIA and AKADEMO MX are Hostinger / Zoho, so a reply to the live
  inbox does **not** become `email.received` unless mail is forwarded
  into Resend receiving.

### SMTP

- Hermes sends over SMTP and does not poll IMAP.
- Follow-ups refuse to turn on. Mark replies by hand in the lead drawer.

### Demo (local, no keys)

- Sends are simulated. Follow-ups can be turned on. Mark a lead Replied
  in the drawer to exercise the skip rules.

## Setup per domain

Do not change apex MX unless you intend to move the mailbox off
Hostinger / Zoho.

### Relify — `itsrelify.com` (Maileroo)

1. Set the Worker secret (still missing in production):

```bash
npx wrangler secret put MAILEROO_WEBHOOK_SECRET
```

2. Keep Hostinger MX on `itsrelify.com` so `info@` stays a real inbox.

3. In Maileroo, add a subdomain such as `inbound.itsrelify.com`. Put
   **Maileroo’s MX records** on that subdomain only.

4. In Maileroo → Sending → Inbound Routing for that subdomain, create a
   catch-all (or `replies@inbound.itsrelify.com`) route whose webhook is:

   `https://leadgeneration.alexxvives.workers.dev/api/webhooks/maileroo`

5. In Hostinger, forward a **copy** of mail to `info@itsrelify.com`
   (and any other Relify From address) to that inbound address. Keep
   the original in the Hostinger inbox.

6. Reply once to a real Relify outreach (or send a test message that
   Hermes can match). Settings → Sending shows follow-ups unlocked
   after Hermes records that inbound.

7. Keep the existing Maileroo **event** webhook for opens, bounces, and
   complaints ([`maileroo-open-tracking.md`](maileroo-open-tracking.md)).

### LUMIA — `itslumia.com` (Resend)

1. Keep Hostinger MX on the apex.

2. Enable Resend receiving on a subdomain (for example
   `inbound.itslumia.com`) or forward a copy of `info@` into an address
   Resend receives.

3. Confirm the Resend webhook includes `email.received` and points at
   `https://leadgeneration.alexxvives.workers.dev/api/webhooks/resend`.

4. Send one test reply that Hermes can match. Then turn follow-ups on.

### AKADEMO — `akademo-edu.com` (Resend)

Same as LUMIA, with Zoho instead of Hostinger. Keep Zoho MX on the
apex. Forward a copy into Resend receiving, confirm `email.received`,
then send one test reply.

## What “working” means in the product

Settings → Sending → Follow-up emails stays disabled, with the reason
on screen, until:

- Demo mode, or
- Maileroo: `MAILEROO_WEBHOOK_SECRET` is set **and** this board has
  recorded at least one validated inbound reply, or
- Resend: a webhook signing secret exists **and** this board has
  recorded at least one `email.received` reply.

SMTP boards never unlock follow-ups.
