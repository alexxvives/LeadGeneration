"use client";

import { useCallback, useEffect, useState } from "react";
import { UsersIcon } from "@/components/icons";
import { Spinner } from "@/components/ui";
import { useSettingsBoard } from "@/components/studio/SettingsBoardScope";
import { useToast } from "@/components/ui/Toaster";
import { api } from "@/lib/client-api";
import type { BoardInvite, BoardMember } from "@/lib/types";

/** Board teammates for the sidebar-selected board. */
export function SettingsTeamPanel() {
  const { ready, boardId, boardName } = useSettingsBoard();
  const { toast } = useToast();
  const [email, setEmail] = useState("");
  const [members, setMembers] = useState<BoardMember[]>([]);
  const [pending, setPending] = useState<BoardInvite[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const loadPeople = useCallback(async () => {
    if (!boardId) {
      setMembers([]);
      setPending([]);
      return;
    }
    const { invites, members: nextMembers } = await api.listBoardInvites(boardId);
    setMembers(nextMembers);
    setPending(invites);
  }, [boardId]);

  useEffect(() => {
    if (!ready) return;
    setLoading(true);
    loadPeople()
      .catch((e) =>
        toast("err", e instanceof Error ? e.message : "Could not load the team"),
      )
      .finally(() => setLoading(false));
  }, [ready, loadPeople, toast]);

  async function handleInvite() {
    if (!boardId) return;
    const trimmed = email.trim();
    if (!trimmed) {
      toast("err", "Enter an email address");
      return;
    }
    setBusy(true);
    try {
      const { emailSent } = await api.inviteToBoard(boardId, trimmed);
      setEmail("");
      toast(
        "ok",
        emailSent
          ? `Invite emailed to ${trimmed}.`
          : `Invite saved for ${trimmed}.`,
      );
      await loadPeople();
    } catch (e) {
      toast("err", e instanceof Error ? e.message : "Invite failed");
    } finally {
      setBusy(false);
    }
  }

  if (!ready) {
    return (
      <div
        className="rounded-xl border border-stroke p-5"
        role="status"
        aria-busy="true"
        aria-label="Loading team"
      >
        <div className="h-10 w-56 max-w-full rounded-lg shimmer" />
      </div>
    );
  }

  if (!boardId) {
    return (
      <div className="rounded-xl border border-stroke p-5">
        <p className="text-sm text-mist-300">
          Select a board from the board picker to manage its team.
        </p>
      </div>
    );
  }

  return (
    <div id="team" className="space-y-4">
      <div className="rounded-xl border border-stroke p-5">
        <h2 className="text-sm font-semibold text-mist-100">
          Team
          {boardName ? (
            <span className="ml-1.5 font-normal text-mist-500">
              for {boardName}
            </span>
          ) : null}
        </h2>
        <p className="mt-1 text-xs text-mist-500">
          Invite collaborators to this board. They can work the same leads,
          notes, and follow-ups.
        </p>
        <label className="mt-4 block">
          <span className="mb-1.5 block text-xs font-medium text-mist-500">
            Invite by email
          </span>
          <div className="flex min-w-0 flex-wrap gap-2">
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleInvite();
                }
              }}
              placeholder="colleague@company.com"
              className="min-w-0 flex-1 rounded-lg border border-stroke bg-ink-900/60 px-3 py-2 text-sm text-mist-100 outline-none placeholder:text-mist-500 focus:border-aurora-400/60 focus-visible:ring-2 focus-visible:ring-aurora-400/70"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleInvite()}
              className="btn-primary shrink-0"
            >
              {busy ? (
                <Spinner className="h-4 w-4" />
              ) : (
                <UsersIcon className="h-4 w-4" />
              )}
              Invite
            </button>
          </div>
        </label>
      </div>

      <div className="rounded-xl border border-stroke p-5">
        <h3 className="kicker">People on this board</h3>
        {loading ? (
          <p className="mt-3 text-sm text-mist-500" role="status">
            Loading team…
          </p>
        ) : (
          <ul className="mt-3 space-y-2">
            <li className="flex items-center justify-between gap-2 rounded-lg border border-stroke bg-ink-950/40 px-3 py-2.5 text-sm">
              <span className="truncate text-mist-100">You</span>
              <span className="shrink-0 rounded-full bg-white/5 px-2 py-0.5 text-[10px] uppercase tracking-wider text-mist-500">
                Owner
              </span>
            </li>
            {members.map((m) => (
              <li
                key={m.userId}
                className="flex items-center justify-between gap-2 rounded-lg border border-stroke bg-ink-950/40 px-3 py-2.5 text-sm"
              >
                <span className="truncate text-mist-100">
                  {m.email ?? m.userId}
                </span>
                <span className="shrink-0 rounded-full bg-white/5 px-2 py-0.5 text-[10px] uppercase tracking-wider text-mist-500">
                  {m.role}
                </span>
              </li>
            ))}
            {pending.map((inv) => (
              <li
                key={inv.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-dashed border-amber-400/30 bg-amber-400/10 px-3 py-2.5 text-sm"
              >
                <span className="truncate text-mist-100">{inv.email}</span>
                <span className="shrink-0 rounded-full bg-amber-400/15 px-2 py-0.5 text-[10px] uppercase tracking-wider text-amber-300">
                  Pending
                </span>
              </li>
            ))}
            {members.length === 0 && pending.length === 0 ? (
              <li className="px-1 py-2 text-xs text-mist-500">
                No collaborators yet — invite someone by email.
              </li>
            ) : null}
          </ul>
        )}
      </div>
    </div>
  );
}
