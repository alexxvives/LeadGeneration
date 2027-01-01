"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Spinner } from "@/components/ui";
import { api } from "@/lib/client-api";
import { useSettingsBoard } from "@/components/studio/SettingsBoardScope";
import { useToast } from "@/components/ui/Toaster";

/**
 * Per-board Maileroo open/click tracking. Default on.
 * Tracking pixels can hurt cold-email deliverability.
 */
export function OpenTrackingSettings({ canEdit }: { canEdit: boolean }) {
  const router = useRouter();
  const { boardId } = useSettingsBoard();
  const { toast } = useToast();
  const [enabled, setEnabled] = useState(true);
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (!boardId) {
      setAvailable(false);
      return;
    }
    void api
      .listBoards()
      .then(({ boards }) => {
        if (cancelled) return;
        const b = boards.find((x) => x.id === boardId);
        if (!b) return;
        setEnabled(b.openTrackingEnabled !== false);
        setAvailable(b.openTrackingAvailable === true);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [boardId]);

  async function toggle() {
    if (!canEdit || !boardId || !available || busy) return;
    const next = !enabled;
    setBusy(true);
    try {
      const { board } = await api.updateBoard(boardId, {
        openTrackingEnabled: next,
      });
      setEnabled(board.openTrackingEnabled !== false);
      router.refresh();
    } catch (e) {
      toast("err", e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }

  if (!boardId || !available) return null;

  return (
    <div className="mt-4 rounded-xl border border-white/10 bg-ink-950/40 px-4 py-3">
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        disabled={!canEdit || busy}
        onClick={() => void toggle()}
        className="flex w-full items-center justify-between gap-3 rounded-lg px-1 py-1 text-left transition-colors disabled:opacity-50"
      >
        <span className="flex min-w-0 items-center gap-2 text-sm font-medium text-mist-100">
          Track opens and clicks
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
        Tracking pixels can hurt cold-email deliverability.
      </p>
    </div>
  );
}
