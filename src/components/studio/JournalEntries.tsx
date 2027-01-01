"use client";

import type { FollowUp } from "@/lib/types";
import { isUnseenNote, type NoteViewer } from "@/lib/note-seen";
import {
  authorInitials,
  canonicalizeFollowUp,
  followUpAuthorName,
  followUpIsDone,
  formatNoteDate,
  isMissedCallNote,
  resolveFollowUpKind,
  sortFollowUpsNewestFirst,
} from "@/lib/follow-ups";
import { PencilIcon, XIcon } from "@/components/icons";
import { DatePicker } from "@/components/ui/DatePicker";

export function AuthorAvatar({
  name,
  size = "md",
}: {
  name: string | null | undefined;
  size?: "sm" | "md";
}) {
  const label = name?.trim();
  if (!label) return null;
  const dim = size === "sm" ? "h-5 w-5" : "h-[1.125rem] w-[1.125rem]";
  return (
    <span
      title={label}
      aria-label={label}
      className={`inline-flex ${dim} shrink-0 items-center justify-center rounded-full bg-mist-100 text-[0px] text-ink-950`}
    >
      {/* Parent text-[0] kills the font strut so two letters sit in the geometric center. */}
      <span className="text-[8px] font-semibold leading-none tracking-normal">
        {authorInitials(label)}
      </span>
    </span>
  );
}

export function JournalEntries({
  followUps,
  editingId,
  editDate,
  editText,
  onEditDate,
  onEditText,
  onStartEdit,
  onSaveEdit,
  onCancelEdit,
  onDelete,
  onToggleDone,
  disabled,
  notesLastSeenAt,
  viewer,
}: {
  followUps: FollowUp[];
  editingId: string | null;
  editDate: string;
  editText: string;
  onEditDate: (v: string) => void;
  onEditText: (v: string) => void;
  onStartEdit: (fu: FollowUp) => void;
  onSaveEdit: () => void;
  onCancelEdit: () => void;
  onDelete: (id: string) => void;
  onToggleDone: (fu: FollowUp) => void;
  disabled?: boolean;
  notesLastSeenAt?: string | null;
  viewer?: NoteViewer;
}) {
  return (
    <ul className="space-y-2">
      {sortFollowUpsNewestFirst(followUps).map((fu) => {
        const canon = canonicalizeFollowUp(fu);
        const unseen = viewer
          ? isUnseenNote(canon, notesLastSeenAt, viewer)
          : false;
        const kind = resolveFollowUpKind(canon);
        const isFollow = kind === "follow_up";
        const isTask = kind === "task";
        const missed = isMissedCallNote(canon.note);
        const author = followUpAuthorName(canon);
        const tagClass =
          kind === "email"
            ? "bg-aurora-400/15 text-aurora-200"
            : kind === "phone"
              ? missed
                ? "bg-white/10 text-mist-400"
                : "bg-sky-400/15 text-sky-200"
              : kind === "follow_up"
                ? "bg-violet-400/15 text-violet-200"
                : kind === "task"
                  ? "bg-aurora-400/20 text-aurora-200 ring-1 ring-aurora-400/35"
                  : "bg-amber-400/15 text-amber-200";
        const tagText =
          kind === "email"
            ? "Email"
            : kind === "phone"
              ? missed
                ? "Missed"
                : "Call"
              : kind === "follow_up"
                ? "Follow up"
                : kind === "task"
                  ? "Task"
                  : "Note";
        const lineClass =
          (isFollow || isTask) && followUpIsDone(canon.done)
            ? "text-mist-500 line-through"
            : "";
        const canToggle = isFollow || isTask;
        return (
          <li
            key={fu.id}
            className={`flex items-start gap-2 ${unseen ? "border-l-2 border-rose-400 pl-2" : ""}`}
            data-unseen-note={unseen ? "true" : undefined}
          >
            {canToggle ? (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onToggleDone(canon)}
                  aria-pressed={followUpIsDone(canon.done)}
                  title={
                    followUpIsDone(canon.done)
                        ? isTask
                          ? "Mark task not done"
                          : "Mark not done"
                        : isTask
                          ? "Mark task done"
                          : "Mark done"
                  }
                  aria-label={
                    isTask
                      ? followUpIsDone(canon.done)
                        ? "Mark task not done"
                        : "Mark task done"
                      : undefined
                  }
                  className={`mt-0.5 inline-flex min-h-11 w-[5.25rem] shrink-0 items-center justify-center whitespace-nowrap rounded-full px-1.5 text-[12px] font-medium disabled:opacity-50 md:min-h-0 md:py-0.5 md:text-[10px] ${tagClass}`}
                >
                  {tagText}
                </button>
            ) : (
              <span
                className={`mt-0.5 inline-flex min-h-11 w-[5.25rem] shrink-0 items-center justify-center whitespace-nowrap rounded-full px-1.5 text-[12px] font-medium md:min-h-0 md:py-0.5 md:text-[10px] ${tagClass}`}
              >
                {tagText}
              </span>
            )}
            {editingId === fu.id ? (
              <div className="min-w-0 flex-1 space-y-2">
                <DatePicker
                  value={editDate}
                  onChange={onEditDate}
                  disabled={disabled}
                />
                <textarea
                  value={editText}
                  onChange={(e) => onEditText(e.target.value)}
                  rows={3}
                  className="w-full resize-y rounded-lg border border-white/10 bg-ink-950/60 px-3 py-2 text-base text-mist-100 outline-none focus:border-aurora-400/60 md:text-sm"
                />
                <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={onSaveEdit}
                      disabled={disabled || !editDate}
                      className="inline-flex min-h-11 items-center rounded-full bg-aurora-400 px-4 text-sm font-medium text-on-accent disabled:opacity-40 md:min-h-0 md:px-3 md:py-1 md:text-xs"
                    >
                      Save
                    </button>
                  <button
                    type="button"
                    onClick={onCancelEdit}
                    className="inline-flex min-h-11 items-center rounded-full border border-white/10 px-4 text-sm text-mist-500 hover:text-mist-300 md:min-h-0 md:px-3 md:py-1 md:text-xs"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <p className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-base leading-relaxed text-mist-300 md:text-sm">
                <span className="font-semibold text-mist-100">
                  {formatNoteDate(canon.date)}
                </span>
                <AuthorAvatar name={author} size="sm" />
                {canon.note ? (
                  <span className={lineClass}>{canon.note}</span>
                ) : null}
              </p>
            )}
            {editingId === fu.id ? null : (
              <div className="flex shrink-0 items-center">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onStartEdit(canon)}
                    className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-mist-500 hover:bg-white/5 hover:text-mist-200 disabled:opacity-50 md:h-8 md:w-8"
                    aria-label="Edit note"
                    title="Edit note"
                  >
                    <PencilIcon className="h-4 w-4 md:h-3 md:w-3" />
                  </button>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onDelete(fu.id)}
                    className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-mist-500 hover:bg-rose-400/10 hover:text-rose-400 disabled:opacity-50 md:h-8 md:w-8"
                    aria-label="Delete note"
                    title="Delete note"
                  >
                    <XIcon className="h-4 w-4 md:h-3 md:w-3" />
                  </button>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
