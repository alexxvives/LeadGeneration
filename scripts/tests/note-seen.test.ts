/**
 * Unseen notes compare the newest note's createdAt with a per-user last-seen
 * time. The current user's own notes never count. MCP notes get an AI prefix.
 */
import assert from "node:assert/strict";
import type { FollowUp } from "@/lib/types";
import {
  aiNoteAuthor,
  isUnseenNote,
  leadHasUnseenNote,
  withAiNotePrefix,
} from "@/lib/note-seen";

const viewer = { userId: "user_alex", userName: "Alex" };

function note(partial: Partial<FollowUp> & Pick<FollowUp, "id" | "note">): FollowUp {
  return {
    date: "2027-01-01",
    done: true,
    kind: "note",
    ...partial,
  };
}

assert.equal(withAiNotePrefix("Called back"), "AI: Called back");
assert.equal(withAiNotePrefix("  AI: already  "), "AI: already");
assert.equal(withAiNotePrefix("ai: lower"), "ai: lower");
assert.equal(aiNoteAuthor("LUMIA AKADEMO RELIFY"), "AI (LUMIA AKADEMO RELIFY)");
assert.equal(aiNoteAuthor("AI (full)"), "AI (full)");

const agentNote = note({
  id: "n1",
  note: "AI: Called back",
  createdAt: "2027-01-01T10:00:00.000Z",
  authorUserId: "apikey_lumia",
  authorName: "AI (LUMIA AKADEMO RELIFY)",
});
const ownNote = note({
  id: "n2",
  note: "I spoke with them",
  createdAt: "2027-01-01T11:00:00.000Z",
  authorUserId: "user_alex",
  authorName: "Alex",
});
const followUp = note({
  id: "f1",
  note: "Follow up",
  kind: "follow_up",
  done: false,
  createdAt: "2027-01-01T12:00:00.000Z",
  authorUserId: "apikey_lumia",
});

assert.equal(isUnseenNote(agentNote, null, viewer), true);
assert.equal(isUnseenNote(ownNote, null, viewer), false);
assert.equal(isUnseenNote(followUp, null, viewer), false);
assert.equal(isUnseenNote(agentNote, "2027-01-01T10:00:00.000Z", viewer), false);
assert.equal(isUnseenNote(agentNote, "2027-01-01T09:00:00.000Z", viewer), true);
assert.equal(
  leadHasUnseenNote([ownNote, followUp], null, viewer),
  false,
);
assert.equal(
  leadHasUnseenNote([ownNote, agentNote], "2027-01-01T09:00:00.000Z", viewer),
  true,
);
assert.equal(
  leadHasUnseenNote([ownNote, agentNote], "2027-01-01T10:00:00.000Z", viewer),
  false,
);

console.log("note-seen: ok");
