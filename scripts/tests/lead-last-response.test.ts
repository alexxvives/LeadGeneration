/**
 * Pipeline card days are days since the lead's last inbound reply.
 * No reply falls back to the first outreach send, then the created date.
 */
import assert from "node:assert/strict";
import { daysSinceLastResponse } from "@/lib/lead-fields";

const today = "2027-01-01";

assert.equal(
  daysSinceLastResponse(
    {
      createdAt: "2026-12-01T12:00:00.000Z",
      firstOutreachSentAt: "2026-12-10T09:00:00.000Z",
      lastReplyAt: null,
      lastEmailAt: null,
      followUps: [
        {
          id: "r1",
          date: "2026-12-20",
          note: "Reply received",
          done: false,
          kind: "follow_up",
        },
        {
          id: "r2",
          date: "2026-12-28",
          note: "Reply received",
          done: false,
          kind: "follow_up",
        },
        {
          id: "n1",
          date: "2026-12-31",
          note: "AI: internal note",
          done: true,
          kind: "note",
        },
      ],
    },
    today,
  ),
  4,
);

assert.equal(
  daysSinceLastResponse(
    {
      createdAt: "2026-12-01T12:00:00.000Z",
      firstOutreachSentAt: "2026-12-18T09:00:00.000Z",
      followUps: [
        {
          id: "f1",
          date: "2026-12-31",
          note: "Follow up",
          done: false,
          kind: "follow_up",
        },
      ],
    },
    today,
  ),
  14,
);

assert.equal(
  daysSinceLastResponse(
    {
      createdAt: "2026-12-22T08:00:00.000Z",
      followUps: [],
    },
    today,
  ),
  10,
);

assert.equal(
  daysSinceLastResponse(
    {
      createdAt: "2026-12-01T08:00:00.000Z",
      lastEmailAt: "2026-12-30",
      outreach: { deliveryStatus: "replied", sentAt: "2026-12-15T08:00:00.000Z" },
      followUps: [],
    },
    today,
  ),
  2,
);

console.log("lead-last-response: ok");
