/**
 * Automatic email-thread summaries, reply protection, and backfill rules.
 */
import assert from "node:assert/strict";
import {
  backfillEmailThreadPatch,
  emailThreadPatchForEvent,
  emailThreadSummary,
  isAutomaticEmailSummary,
  leadConversationUrl,
  shouldReplaceEmailSummary,
} from "@/lib/email-thread";
import type { Lead, Outreach } from "@/lib/types";

const lead = {
  id: "lead_1",
  boardId: "board_1",
  emailThreadUrl: null,
  lastEmailAt: null,
  lastEmailSummary: null,
} satisfies Pick<
  Lead,
  "id" | "boardId" | "emailThreadUrl" | "lastEmailAt" | "lastEmailSummary"
>;

assert.equal(emailThreadSummary("sent", "Quick note"), "Sent: Quick note");
assert.equal(
  emailThreadSummary("replied", "Thanks, Tuesday works"),
  "Replied: Thanks, Tuesday works",
);
assert.equal(emailThreadSummary("bounced", "550 mailbox unavailable"), "Bounced: 550 mailbox unavailable");
assert.equal(isAutomaticEmailSummary("Sent: Quick note"), true);
assert.equal(isAutomaticEmailSummary("Called Maria"), false);

assert.equal(shouldReplaceEmailSummary("Replied: yes", "opened"), false);
assert.equal(shouldReplaceEmailSummary("Opened", "bounced"), true);
assert.equal(shouldReplaceEmailSummary("Called Maria", "opened"), true);
assert.equal(
  shouldReplaceEmailSummary("Called Maria", "opened", { backfill: true }),
  false,
);

const sent = emailThreadPatchForEvent(lead, {
  kind: "sent",
  at: "2026-12-20T10:00:00.000Z",
  detail: "Quick note",
  appUrl: "http://localhost:3000",
});
assert.equal(sent?.lastEmailAt, "2026-12-20");
assert.equal(sent?.lastEmailSummary, "Sent: Quick note");
assert.equal(
  sent?.emailThreadUrl,
  leadConversationUrl("http://localhost:3000", "lead_1", "board_1"),
);

const afterReply = emailThreadPatchForEvent(
  { ...lead, lastEmailSummary: "Replied: yes", lastEmailAt: "2026-12-21" },
  {
    kind: "opened",
    at: "2026-12-22T10:00:00.000Z",
    appUrl: "http://localhost:3000",
  },
);
assert.equal(afterReply?.lastEmailSummary, undefined);

const customUrl = emailThreadPatchForEvent(
  {
    ...lead,
    emailThreadUrl: "https://mail.hostinger.com/thread/1",
    lastEmailSummary: "Manual note",
  },
  {
    kind: "sent",
    at: "2026-12-23T10:00:00.000Z",
    detail: "Follow up",
    appUrl: "http://localhost:3000",
  },
);
assert.equal(customUrl?.emailThreadUrl, undefined);
assert.equal(customUrl?.lastEmailSummary, "Sent: Follow up");

const outreach = {
  id: "out_1",
  leadId: "lead_1",
  status: "sent",
  sentAt: "2026-11-02T09:00:00.000Z",
  updatedAt: "2026-11-02T09:00:00.000Z",
  subject: "Relify intro",
  deliveryStatus: "sent",
} as Outreach;

const filled = backfillEmailThreadPatch(lead, [outreach], "https://leadgeneration.alexxvives.workers.dev");
assert.equal(filled?.lastEmailAt, "2026-11-02");
assert.equal(filled?.lastEmailSummary, "Sent: Relify intro");

const keptManual = backfillEmailThreadPatch(
  { ...lead, lastEmailSummary: "Alex wrote this", lastEmailAt: "2026-10-01" },
  [outreach],
  "http://localhost:3000",
);
assert.equal(keptManual?.lastEmailSummary, undefined);
assert.equal(keptManual?.lastEmailAt, undefined);

console.log("email-thread tests passed");
