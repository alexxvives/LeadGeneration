"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Spinner } from "@/components/ui";
import { api } from "@/lib/client-api";
import { useSettingsBoard } from "@/components/studio/SettingsBoardScope";
import { useToast } from "@/components/ui/Toaster";

const DELAYS = [5, 6, 7] as const;

/**
 * Per-board one-shot follow-up. Off by default. Refuses to turn on until
 * reply detection has recorded an inbound reply for this board.
 */
export function FollowUpSettings({ canEdit }: { canEdit: boolean }) {
  const router = useRouter();
  const { boardId } = useSettingsBoard();
  const { toast } = useToast();
  const [enabled, setEnabled] = useState(false);
  const [delay, setDelay] = useState(6);
  const [template, setTemplate] = useState("");
  const [cap, setCap] = useState(10);
  const [ready, setReady] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (!boardId) return;
    void api
      .listBoards()
      .then(({ boards }) => {
        if (cancelled) return;
        const b = boards.find((x) => x.id === boardId);
        if (!b) return;
        setEnabled(b.followupEnabled === true);
        setDelay(b.followupDelayDays ?? 6);
        setTemplate(b.followupTemplate ?? "");
        setCap(b.dailySendCap ?? 10);
        setReady(b.replyDetectionReady === true);
        setReason(b.replyDetectionReason ?? "");
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [boardId]);

  async function save(patch: {
    followupEnabled?: boolean;
    followupDelayDays?: number;
    followupTemplate?: string;
    dailySendCap?: number;
  }) {
    if (!canEdit || !boardId || busy) return;
    setBusy(true);
    try {
      const { board } = await api.updateBoard(boardId, patch);
      setEnabled(board.followupEnabled === true);
      setDelay(board.followupDelayDays ?? 6);
      setTemplate(board.followupTemplate ?? "");
      setCap(board.dailySendCap ?? 10);
      router.refresh();
    } catch (e) {
      toast("err", e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }

  if (!boardId) return null;

  return (
    <div className="mt-4 rounded-xl border border-white/10 bg-ink-950/40 px-4 py-3">
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        disabled={!canEdit || busy || (!enabled && !ready)}
        onClick={() => void save({ followupEnabled: !enabled })}
        className="flex w-full items-center justify-between gap-3 rounded-lg px-1 py-1 text-left transition-colors disabled:opacity-50"
      >
        <span className="flex min-w-0 items-center gap-2 text-sm font-medium text-mist-100">
          Follow-up emails
          {busy ? <Spinner className="h-3.5 w-3.5 text-mist-500" /> : null}
        </span>
        <span
          className={`switch-track relative h-6 w-11 shrink-0 rounded-full transition-colors ${
            enabled ? "bg-aurora-400" : ""
          }`}
          data-on={enabled ? "true" : "false"}
        >
          <span
            className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow-md ring-1 ring-black/10 transition-transform ${
              enabled ? "left-5" : "left-0.5"
            }`}
          />
        </span>
      </button>
      <p className="mt-1 px-1 text-xs leading-relaxed text-mist-500">
        One follow-up per lead, in the same thread, after the delay below.
        Nothing sends until you click Send. Follow-ups share this board&apos;s
        daily cap with new leads.
      </p>
      {!ready ? (
        <p className="mt-2 px-1 text-xs leading-relaxed text-amber-300/90">
          {reason ||
            "Follow-ups stay off until Hermes can see replies for this board."}
        </p>
      ) : null}
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="block px-1 text-xs text-mist-500">
          Days after first email
          <select
            className="mt-1 w-full rounded-lg border border-stroke bg-ink-900 px-2 py-1.5 text-sm text-mist-100"
            value={delay}
            disabled={!canEdit || busy}
            onChange={(e) => {
              const next = Number(e.target.value);
              setDelay(next);
              void save({ followupDelayDays: next });
            }}
          >
            {DELAYS.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>
        <label className="block px-1 text-xs text-mist-500">
          Daily send cap
          <input
            type="number"
            min={1}
            max={500}
            className="mt-1 w-full rounded-lg border border-stroke bg-ink-900 px-2 py-1.5 text-sm text-mist-100"
            value={cap}
            disabled={!canEdit || busy}
            onChange={(e) => setCap(Number(e.target.value))}
            onBlur={() => {
              if (cap !== undefined) void save({ dailySendCap: cap });
            }}
          />
        </label>
      </div>
      <label className="mt-3 block px-1 text-xs text-mist-500">
        Follow-up text
        <textarea
          className="mt-1 min-h-[5.5rem] w-full rounded-lg border border-stroke bg-ink-900 px-2 py-1.5 text-sm text-mist-100"
          value={template}
          disabled={!canEdit || busy}
          onChange={(e) => setTemplate(e.target.value)}
          onBlur={() => {
            if (template.trim()) void save({ followupTemplate: template });
          }}
        />
      </label>
      <p className="mt-1 px-1 text-xs text-mist-500">
        Two or three lines. Use {"{{company}}"} or {"{{contact}}"}. No links.
      </p>
    </div>
  );
}
