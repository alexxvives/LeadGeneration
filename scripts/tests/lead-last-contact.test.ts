/**
 * Pipeline card days counter uses the newest journal note.
 * With no note, it falls back to the lead created date.
 */
import assert from "node:assert/strict";
import { daysSinceLastNote } from "@/lib/lead-fields";

const today = "2027-01-01";

assert.equal(
  daysSinceLastNote(
    {
      createdAt: "2026-12-01T12:00:00.000Z",
      followUps: [
        {
          id: "n1",
          date: "2026-12-28",
          note: "Asked for pricing",
          done: true,
          kind: "note",
        },
        {
          id: "n0",
          date: "2026-12-20",
          note: "Intro call notes",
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
        {
          id: "c1",
          date: "2026-12-30",
          note: "Phone call",
          done: true,
          kind: "phone",
        },
      ],
    },
    today,
  ),
  4,
);

assert.equal(
  daysSinceLastNote(
    {
      createdAt: "2026-12-29T08:00:00.000Z",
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
  3,
);

assert.equal(
  daysSinceLastNote(
    {
      createdAt: "2027-01-01T08:00:00.000Z",
      followUps: [],
    },
    today,
  ),
  0,
);

console.log("lead-last-contact: ok");
