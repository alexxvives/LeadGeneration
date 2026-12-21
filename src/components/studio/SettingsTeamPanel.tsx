"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/client-api";
import type { BoardInvite, BoardMember } from "@/lib/types";
import { useSettingsBoard } from "@/components/studio/SettingsBoardScope";
import { useToast } from "@/components/ui/Toaster";
import { Spinner } from "@/components/ui";

export function SettingsTeamPanel() {
  const { ready, boardId, boardName } = useSettingsBoard();
  const { toast } = useToast();
  const [members, setMembers] = useState<BoardMember[]>([]);
  const [pending, setPending] = useState<BoardInvite[]>([]);
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!boardId) {
      setMembers([]);
      setPending([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const { invites, members: next } = await api.listBoardInvites(boardId);
      setMembers(next);
      setPending(invites);
    } catch (e) {
      toast("err", e instanceof Error ? e.message : "Could not load team");
    } finally {
      setLoading(false);
    }
  }, [boardId, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const invite = async () => {
    if (!boardId || !email.trim()) return;
    setBusy(true);
    try {
      await api.inviteToBoard(boardId, email.trim());
      setEmail("");
      toast("ok", "Invite sent");
      await load();
    } catch (e) {
      toast("err", e instanceof Error ? e.message : "Invite failed");
    } finally {
      setBusy(false);
    }
  };

  if (!ready) {
    return <p className="text-sm text-mist-500">Loading board…</p>;
  }
  if (!boardId) {
    return (
      <p className="text-sm text-mist-500">
        Select a board in the sidebar to manage its team.
      </p>
    );
  }

  return (
    <div className="studio-surface p-5">
      <h2 className="text-sm font-semibold text-mist-100">
        Team{boardName ? ` · ${boardName}` : ""}
      </h2>
      <p className="mt-1 text-xs text-mist-500">
        Invite collaborators to this board. They can work the same leads with you.
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="teammate@company.com"
          className="input-ink min-w-0 flex-1"
        />
        <button
          type="button"
          disabled={busy || !email.trim()}
          onClick={() => void invite()}
          className="btn-primary"
        >
          {busy ? <Spinner className="h-3.5 w-3.5" /> : null}
          Invite
        </button>
      </div>
      {loading ? (
        <p className="mt-4 text-sm text-mist-500">Loading members…</p>
      ) : (
        <ul className="mt-4 divide-y divide-stroke">
          {members.map((m) => (
            <li key={m.userId ?? m.email ?? m.role} className="flex items-center justify-between py-2 text-sm">
              <span className="truncate text-mist-100">{m.email ?? m.userId ?? "Member"}</span>
              <span className="text-xs text-mist-500">{m.role}</span>
            </li>
          ))}
          {pending.map((inv) => (
            <li key={inv.id} className="flex items-center justify-between py-2 text-sm">
              <span className="truncate text-mist-300">{inv.email}</span>
              <span className="text-xs text-amber-600">Pending</span>
            </li>
          ))}
          {members.length === 0 && pending.length === 0 ? (
            <li className="py-3 text-sm text-mist-500">No collaborators yet.</li>
          ) : null}
        </ul>
      )}
    </div>
  );
}
