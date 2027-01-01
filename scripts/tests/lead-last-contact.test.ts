/**
 * Pipeline card days counter uses last contact, not notes alone.
 */
import assert from "node:assert/strict";
import { daysSinceLastContact } from "@/lib/lead-fields";

const today = "2027-01-01";

assert.equal(
  daysSinceLastContact(
    {
      followUps: [
        {
          id: "n1",
          date: "2026-12-28",
          note: "Called",
          done: true,
          kind: "note",
        },
        {
          id: "f1",
          date: "2026-12-31",
          note: "Follow up",
          done: false,
          kind: "follow_up",
        },
      ],
      conversationStepAt: null,
      lastEmailAt: null,
      outreach: null,
    },
    today,
  ),
  4,
);

assert.equal(
  daysSinceLastContact(
    {
      followUps: [],
      conversationStepAt: null,
      lastEmailAt: "2026-12-30",
      outreach: null,
    },
    today,
  ),
  2,
);

assert.equal(
  daysSinceLastContact(
    {
      followUps: [],
      conversationStepAt: "2026-12-20T12:00:00.000Z",
      lastEmailAt: null,
      outreach: { sentAt: "2026-12-29T09:00:00.000Z" },
    },
    today,
  ),
  3,
);

console.log("lead-last-contact: ok");
