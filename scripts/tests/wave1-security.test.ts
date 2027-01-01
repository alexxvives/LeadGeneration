/**
 * Wave 1 security + send-hygiene regressions.
 * Run via `npm test`.
 */
import assert from "node:assert/strict";
import { sanitizePitchHtml, normalizePitchHtml } from "@/lib/outreach/rich-text";
import { openSecret, sealSecret, SECRET_AT_REST_PREFIX } from "@/lib/email/secret-at-rest";
import { verifySvixSignature } from "@/lib/email/svix";
import { assertPublicHttpUrl } from "@/lib/ai/fetch-page";
import { UnsafeUrlError } from "@/lib/email-finder/ssrf";
import { SmtpError, smtpSend, type SmtpConnect, type SmtpSocket } from "@/lib/email/smtp-client";
import { sendViaMailbox } from "@/lib/email/sender";
import { isAmbiguousProviderSent } from "@/lib/outreach/subject-guard";
import { nextMadridMidnightIso } from "@/lib/workspace";
import { madridDay } from "@/lib/email/mailbox-pool";
import { generateDraft } from "@/lib/outreach/draft";
import { canonicalTemplateSource, type OutreachProfile } from "@/lib/sender-profile";
import { skipMonthlySendMeter } from "@/lib/email/mailbox-pool";
import { outreachToAfterLeadEmailEdit } from "@/lib/outreach-recipient";
import { normalizeLookupEmail } from "@/lib/email/address";
import type { Lead, Run } from "@/lib/types";

process.env.AUTH_SECRET = process.env.AUTH_SECRET || "test-secret-for-wave1";

function check(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(() => console.log("PASS", name))
    .catch((err) => {
      console.error("FAIL", name);
      throw err;
    });
}

await check("sanitize strips svg/iframe/img/js href", () => {
  const dirty = [
    `<p>Hello</p>`,
    `<svg onload="alert(1)"><circle /></svg>`,
    `<iframe src="https://evil.test"></iframe>`,
    `<img src=x onerror="alert(1)">`,
    `<a href="javascript:alert(1)">click</a>`,
    `<script>alert(1)</script>`,
    `<b>Safe</b>`,
  ].join("");
  const clean = sanitizePitchHtml(dirty);
  assert.equal(clean.includes("<svg"), false);
  assert.equal(clean.includes("<iframe"), false);
  assert.equal(clean.includes("<img"), false);
  assert.equal(clean.includes("javascript:"), false);
  assert.equal(clean.includes("<script"), false);
  assert.equal(clean.includes("onload"), false);
  assert.equal(clean.includes("onerror"), false);
  assert.match(clean, /<b>Safe<\/b>/);
  assert.match(clean, /Hello/);
});

await check("normalizePitchHtml uses allowlist on Workers path", () => {
  const out = normalizePitchHtml(`<div>Hi</div><img src=x onerror=alert(1)>`);
  assert.equal(out.includes("<img"), false);
  assert.equal(out.includes("onerror"), false);
});

await check("seal/open secrets round-trip and plaintext compat", () => {
  const sealed = sealSecret("re_live_example");
  assert.ok(sealed?.startsWith(SECRET_AT_REST_PREFIX));
  assert.equal(openSecret(sealed), "re_live_example");
  assert.equal(openSecret("legacy-plaintext-key"), "legacy-plaintext-key");
  assert.equal(sealSecret(sealed), sealed);
});

await check("Svix verify accepts a matching signature and rejects a mismatch", async () => {
  const secret = "whsec_" + Buffer.from("super-secret-key-bytes!!").toString("base64");
  const raw = `{"type":"email.received"}`;
  const id = "msg_123";
  const ts = String(Math.floor(Date.now() / 1000));
  const { createHmac } = await import("node:crypto");
  const key = Buffer.from(secret.slice(6), "base64");
  const sig = createHmac("sha256", key).update(`${id}.${ts}.${raw}`).digest("base64");
  const headers = new Headers({
    "svix-id": id,
    "svix-timestamp": ts,
    "svix-signature": `v1,${sig}`,
  });
  assert.equal(await verifySvixSignature(raw, headers, secret), true);
  const bad = new Headers(headers);
  bad.set("svix-signature", `v1,${sig.slice(0, -2)}aa`);
  assert.equal(await verifySvixSignature(raw, bad, secret), false);
});

await check("fetch-page SSRF blocks decimal IP and localhost", () => {
  assert.throws(() => assertPublicHttpUrl("http://2130706433/"), UnsafeUrlError);
  assert.throws(() => assertPublicHttpUrl("http://127.0.0.1/"), UnsafeUrlError);
  assert.throws(() => assertPublicHttpUrl("http://[::1]/"), UnsafeUrlError);
  const ok = assertPublicHttpUrl("https://example.com/about");
  assert.equal(ok.hostname, "example.com");
});

await check("BYO SMTP pool skips the monthly Resend send meter", () => {
  assert.equal(skipMonthlySendMeter({ kind: "smtp" }), true);
  assert.equal(skipMonthlySendMeter({ kind: "resend" }), false);
  assert.equal(skipMonthlySendMeter(null), false);
});

await check("re-draft / lead email edits refresh open To addresses", () => {
  assert.equal(
    outreachToAfterLeadEmailEdit("old@ex.com", "draft", ["old@ex.com"], ["new@ex.com"]),
    "new@ex.com",
  );
  assert.equal(
    outreachToAfterLeadEmailEdit("keep@ex.com", "uncertain", ["keep@ex.com"], ["new@ex.com"]),
    undefined,
  );
});

await check("webhook from-header display names resolve to a bare email", () => {
  assert.equal(normalizeLookupEmail("Maria Lopez <maria@clinic.test>"), "maria@clinic.test");
  assert.equal(normalizeLookupEmail("maria@clinic.test"), "maria@clinic.test");
});

await check("uncertain outreach is ambiguous and must not auto-retry", () => {
  assert.equal(
    isAmbiguousProviderSent({ status: "uncertain", deliveryStatus: "unknown", sentAt: null }),
    true,
  );
});

await check("Madrid midnight is after the current Madrid day", () => {
  const now = new Date("2026-12-06T23:30:00Z"); // 2026-12-07 in Madrid
  const next = nextMadridMidnightIso(now);
  assert.ok(Date.parse(next) > now.getTime());
  assert.equal(madridDay(new Date(Date.parse(next) - 1000)), madridDay(now));
});

await check("Settings subject editor keeps typed spaces", () => {
  const base: OutreachProfile = {
    id: "p1",
    name: "Profile 1",
    displayName: "",
    company: "",
    title: "",
    website: "",
    signature: "",
    subjectTemplate: "Quick note for {company}",
    subjects: { en: "Quick note for {company}" },
    pitches: { en: "Hello" },
    aiPersonalize: false,
  };
  assert.equal(canonicalTemplateSource(base).subject, "Quick note for {company}");
  assert.equal(
    canonicalTemplateSource({ ...base, subjectTemplate: "Quick ", subjects: { en: "Quick " } }).subject,
    "Quick ",
  );
});

await check("test pitch fills placeholders from sample lead", () => {
  const lead = {
    id: "t",
    workspaceId: "w",
    boardId: "b",
    runId: "r",
    company: "Bright Dental",
    website: "https://brightdental.com",
    contactName: "Maria",
    emails: [],
    phones: [],
    location: "Austin, TX",
    aboutBlurb: null,
    companyType: null,
    country: null,
    leadSource: null,
    ownerName: null,
    emailThreadUrl: null,
    lastEmailAt: null,
    lastEmailSummary: null,
    tags: [],
    fitScore: 1,
    fitReasons: [],
    sourceUrl: "https://brightdental.com",
    status: "new",
    crmStage: "new",
    contactMethods: [],
    contactedByUserId: null,
    contactedByName: null,
    notes: null,
    followUps: [],
    customFields: {},
    waitingOnUs: false,
    demoDone: false,
    conversationStep: null,
    conversationStepAt: null,
    contactedStep: null,
    createdAt: new Date(0).toISOString(),
  } as Lead;
  const run = {
    id: "r",
    workspaceId: "w",
    boardId: "b",
    niche: "dental clinics",
    location: "Austin, TX",
    offerNotes: null,
    senderName: null,
    status: "complete",
    mode: "demo",
    provider: "demo",
    leadCount: 1,
    error: null,
    createdAt: new Date(0).toISOString(),
    completedAt: new Date(0).toISOString(),
  } as Run;
  const draft = generateDraft(lead, run, {
    forceLang: "en",
    signOff: "Alex",
    offerNotes: "Hello {lead_name} at {company} in {location}.",
    subjectTemplate: "Note for {company}",
    staticBody: true,
    aiPersonalize: false,
  });
  assert.equal(draft.subject, "Note for Bright Dental");
  assert.match(draft.body, /Maria/);
  assert.match(draft.body, /Bright Dental/);
  assert.match(draft.body, /Austin/);
});

function fakeSocket(script: string[], hangAfter = Infinity): SmtpSocket {
  let i = 0;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let pending = "";
  const readable = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (pending) {
        controller.enqueue(encoder.encode(pending));
        pending = "";
        return;
      }
      if (i >= hangAfter) {
        return new Promise(() => undefined);
      }
      const line = script[i++];
      if (line == null) {
        controller.close();
        return;
      }
      controller.enqueue(encoder.encode(line));
    },
  });
  const writable = new WritableStream<Uint8Array>({
    write(chunk) {
      decoder.decode(chunk);
    },
  });
  return {
    readable,
    writable,
    close: () => undefined,
  };
}

await check("SMTP outer timeout after DATA keeps data-end / maybeDelivered", async () => {
  const connect: SmtpConnect = async () =>
    fakeSocket(
      [
        "220 ready\r\n",
        "250 AUTH PLAIN\r\n",
        "235 ok\r\n",
        "250 sender ok\r\n",
        "250 rcpt ok\r\n",
        "354 go\r\n",
      ],
      6,
    );
  await assert.rejects(
    () =>
      smtpSend({
        host: "smtp.test",
        port: 465,
        user: "u",
        pass: "p",
        mailFrom: "a@test.dev",
        rcptTo: "b@test.dev",
        message: new TextEncoder().encode("Subject: x\r\n\r\nHi\r\n"),
        connect,
        timeoutMs: 200,
        totalTimeoutMs: 400,
      }),
    (err: unknown) => {
      assert.ok(err instanceof SmtpError);
      assert.equal(err.phase, "data-end");
      return true;
    },
  );

  const result = await sendViaMailbox(
    { to: "b@test.dev", subject: "x", body: "Hi" },
    {
      fromName: "A",
      fromEmail: "a@test.dev",
      host: "smtp.test",
      port: 465,
      user: "u",
      pass: "p",
    },
    null,
    connect,
    { timeoutMs: 200, totalTimeoutMs: 400 },
  );
  assert.equal(result.ok, false);
  assert.equal(result.maybeDelivered, true);
});

console.log("wave1-security.test.ts ok");
