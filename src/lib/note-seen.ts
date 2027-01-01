import { resolveFollowUpKind } from "@/lib/follow-ups";
import type { FollowUp } from "@/lib/types";

export interface NoteViewer {
  userId: string | null;
  userName: string | null;
}

/** Instant used to compare a journal note with a last-seen timestamp. */
export function noteCreatedAt(fu: Pick<FollowUp, "createdAt" | "date">): string {
  const stamped = fu.createdAt?.trim();
  if (stamped) return stamped;
  const day = fu.date?.slice(0, 10);
  return day ? `${day}T00:00:00.000Z` : "";
}

export function noteWrittenByViewer(
  fu: Pick<FollowUp, "authorUserId" | "authorName">,
  viewer: NoteViewer,
): boolean {
  if (viewer.userId && fu.authorUserId && fu.authorUserId === viewer.userId) {
    return true;
  }
  const author = fu.authorName?.trim();
  const name = viewer.userName?.trim();
  return Boolean(!fu.authorUserId && author && name && author === name);
}

/** A journal note the viewer has not opened yet. Own notes never count. */
export function isUnseenNote(
  fu: FollowUp,
  lastSeenAt: string | null | undefined,
  viewer: NoteViewer,
): boolean {
  if (resolveFollowUpKind(fu) !== "note") return false;
  if (noteWrittenByViewer(fu, viewer)) return false;
  const created = noteCreatedAt(fu);
  if (!created) return false;
  if (!lastSeenAt) return true;
  return created > lastSeenAt;
}

export function leadHasUnseenNote(
  followUps: FollowUp[] | undefined,
  lastSeenAt: string | null | undefined,
  viewer: NoteViewer,
): boolean {
  return (followUps ?? []).some((fu) => isUnseenNote(fu, lastSeenAt, viewer));
}

export function aiNoteAuthor(keyName: string | null | undefined): string {
  const name = keyName?.trim() || "agent";
  if (/^AI\s*\(/i.test(name)) return name;
  return `AI (${name})`;
}

/** Prefix a new MCP note. Leave text that already starts with AI:. */
export function withAiNotePrefix(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return trimmed;
  if (/^AI:/i.test(trimmed)) return trimmed;
  return `AI: ${trimmed}`;
}

export function isMcpActor(userId: string | null | undefined): boolean {
  return Boolean(userId?.startsWith("apikey_"));
}
