/**
 * Board follow-ups: cap sharing, skip rules, threading, no tracking.
 */
import assert from "node:assert/strict";
import {
  boardDailyCap,
  canSendFollowUpToday,
  canSendNewLeadToday,
  clampFollowupDelayDays,
  followUpHasTrackingOrLinks,
  followUpSkipReason,
  followUpSubject,
  followUpThreadHeaders,
  followupTemplateIssue,
  remainingSlotsForNewLeads,
  renderFollowupTemplate,
  rfcMessageIdForSend,
  DEFAULT_FOLLOWUP_TEMPLATE,
} from "@/lib/outreach/board-followup";
import {
  inboundThreadIds,
  isMailerooInboundPayload,
  mailerooValidationUrlAllowed,
} from "@/lib/email/maileroo-inbound";
import { sendViaMaileroo } from "@/lib/email/maileroo";

assert.equal(clampFollowupDelayDays(4), 5);
assert.equal(clampFollowupDelayDays(8), 7);
assert.equal(clampFollowupDelayDays(undefined), 6);
assert.equal(clampFollowupDelayDays(6), 6);

assert.equal(
  remainingSlotsForNewLeads({ cap: 10, sentToday: 0, dueFollowUps: 3 }),
  7,
);
assert.equal(
  remainingSlotsForNewLeads({ cap: 10, sentToday: 8, dueFollowUps: 3 }),
  0,
);
assert.equal(
  remainingSlotsForNewLeads({ cap: 10, sentToday: 10, dueFollowUps: 0 }),
  0,
);
assert.equal(canSendFollowUpToday({ cap: 10, sentToday: 9 }), true);
assert.equal(canSendFollowUpToday({ cap: 10, sentToday: 10 }), false);
assert.equal(
  canSendNewLeadToday({ cap: 10, sentToday: 7, dueFollowUps: 3 }),
  false,
);
assert.equal(
  canSendNewLeadToday({ cap: 10, sentToday: 6, dueFollowUps: 3 }),
  true,
);
assert.equal(boardDailyCap({ poolCap: 25, boardDailySendCap: 10 }), 25);
assert.equal(boardDailyCap({ poolCap: null, boardDailySendCap: 10 }), 10);
assert.equal(boardDailyCap({ poolCap: null, boardDailySendCap: null }), 10);

assert.equal(
  followUpSkipReason({
    followupEnabled: true,
    deliveryStatus: "replied",
    crmStage: "contacted",
    alreadyFollowedUp: false,
  }),
  "replied",
);
assert.equal(
  followUpSkipReason({
    followupEnabled: true,
    deliveryStatus: "bounced",
    crmStage: "contacted",
    alreadyFollowedUp: false,
  }),
  "bounced",
);
assert.equal(
  followUpSkipReason({
    followupEnabled: true,
    deliveryStatus: "delivered",
    complainedAt: "2027-01-01T00:00:00.000Z",
    crmStage: "contacted",
    alreadyFollowedUp: false,
  }),
  "complained",
);
assert.equal(
  followUpSkipReason({
    followupEnabled: true,
    deliveryStatus: "sent",
    crmStage: "in_conversation",
    alreadyFollowedUp: false,
  }),
  "stage",
);
assert.equal(
  followUpSkipReason({
    followupEnabled: true,
    deliveryStatus: "sent",
    crmStage: "not_interested",
    alreadyFollowedUp: false,
  }),
  "stage",
);
assert.equal(
  followUpSkipReason({
    followupEnabled: true,
    deliveryStatus: "sent",
    crmStage: "closed",
    alreadyFollowedUp: false,
  }),
  "stage",
);
assert.equal(
  followUpSkipReason({
    followupEnabled: true,
    deliveryStatus: "sent",
    crmStage: "contacted",
    alreadyFollowedUp: true,
  }),
  "already_followed_up",
);
assert.equal(
  followUpSkipReason({
    followupEnabled: true,
    deliveryStatus: "sent",
    crmStage: "contacted",
    alreadyFollowedUp: false,
    dueAt: "2099-01-01T00:00:00.000Z",
    nowIso: "2027-01-01T00:00:00.000Z",
  }),
  "not_due",
);
assert.equal(
  followUpSkipReason({
    followupEnabled: true,
    deliveryStatus: "delivered",
    crmStage: "contacted",
    alreadyFollowedUp: false,
    dueAt: "2026-12-01T00:00:00.000Z",
    nowIso: "2027-01-01T00:00:00.000Z",
  }),
  null,
);

assert.equal(followUpSubject("Hello there"), "Re: Hello there");
assert.equal(followUpSubject("Re: Hello there"), "Re: Hello there");
const thread = followUpThreadHeaders({
  rfcMessageId: "abc@mail.maileroo.com",
  messageId: "ref_123",
});
assert.equal(thread.inReplyTo, "<abc@mail.maileroo.com>");
assert.equal(thread.references, "<abc@mail.maileroo.com>");
const rfc = rfcMessageIdForSend({
  outreachId: "out_1",
  fromEmail: "info@itsrelify.com",
});
assert.equal(rfc, "<out_1@itsrelify.com>");

assert.equal(followupTemplateIssue(DEFAULT_FOLLOWUP_TEMPLATE), null);
assert.ok(followupTemplateIssue("See https://example.com\nThanks"));
assert.equal(
  renderFollowupTemplate(DEFAULT_FOLLOWUP_TEMPLATE, {
    company: "Relify",
    contact: "Ada",
  }).includes("Ada"),
  true,
);

assert.equal(
  followUpHasTrackingOrLinks({
    tracking: false,
    signatureUtm: null,
    body: renderFollowupTemplate(DEFAULT_FOLLOWUP_TEMPLATE, {
      company: "Acme",
      contact: "Ada",
    }),
  }),
  false,
);
assert.equal(
  followUpHasTrackingOrLinks({
    tracking: true,
    body: "Hi",
  }),
  true,
);
assert.equal(
  followUpHasTrackingOrLinks({
    tracking: false,
    body: "See https://itsrelify.com",
  }),
  true,
);

assert.equal(
  isMailerooInboundPayload({
    envelope_sender: "lead@example.com",
    validation_url: "https://smtp.maileroo.com/validate/abc",
  }),
  true,
);
assert.equal(
  isMailerooInboundPayload({ event_type: "delivered", envelope_sender: "x" }),
  false,
);
assert.equal(
  mailerooValidationUrlAllowed("https://smtp.maileroo.com/v/1"),
  true,
);
assert.equal(mailerooValidationUrlAllowed("https://evil.example/v/1"), false);
assert.deepEqual(
  inboundThreadIds({
    headers: {
      "In-Reply-To": ["<abc@mail.maileroo.com>"],
      References: ["<abc@mail.maileroo.com>"],
    },
  }),
  ["<abc@mail.maileroo.com>"],
);

const captured: { body?: string } = {};
const originalFetch = globalThis.fetch;
globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
  captured.body = String(init?.body ?? "");
  return new Response(JSON.stringify({ data: { reference_id: "ref_fu" } }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}) as typeof fetch;
try {
  const sent = await sendViaMaileroo({
    apiKey: "test",
    fromName: "Relify",
    fromEmail: "info@itsrelify.com",
    to: "lead@example.com",
    subject: "Re: Hello",
    body: "Just checking in.",
    tracking: false,
    skipUnsubscribe: true,
    headers: {
      "Message-ID": "<out_fu@itsrelify.com>",
      "In-Reply-To": "<abc@mail.maileroo.com>",
      References: "<abc@mail.maileroo.com>",
    },
  });
  assert.equal(sent.ok, true);
  const payload = JSON.parse(captured.body ?? "{}") as {
    tracking?: boolean;
    html?: string;
    headers?: Record<string, string>;
  };
  assert.equal(payload.tracking, false);
  assert.equal(payload.html, undefined);
  assert.equal(payload.headers?.["In-Reply-To"], "<abc@mail.maileroo.com>");
  assert.equal(payload.headers?.References, "<abc@mail.maileroo.com>");
  assert.equal(payload.headers?.["List-Unsubscribe"], undefined);
} finally {
  globalThis.fetch = originalFetch;
}

console.log("board-followup tests passed");
