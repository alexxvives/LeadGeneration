"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Spinner } from "@/components/ui";
import { api } from "@/lib/client-api";
import { useSettingsBoard } from "@/components/studio/SettingsBoardScope";
import { useToast } from "@/components/ui/Toaster";

/**
 * Per-board signature website + UTM on/off. Default off.
 * Visible signature text stays the host; HTML href carries the UTMs.
 */
export function SignatureUtmSettings({ canEdit }: { canEdit: boolean }) {
  const router = useRouter();
  const { boardId } = useSettingsBoard();
  const { toast } = useToast();
  const [url, setUrl] = useState("");
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (!boardId) {
      setReady(false);
      return;
    }
    void api
      .listBoards()
      .then(({ boards }) => {
        if (cancelled) return;
        const b = boards.find((x) => x.id === boardId);
        if (!b) return;
        setUrl(b.signatureWebsiteUrl ?? "");
        setEnabled(b.signatureUtmEnabled === true);
        setReady(true);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [boardId]);

  async function save(next: { url?: string; enabled?: boolean }) {
    if (!canEdit || !boardId || busy) return;
    setBusy(true);
    try {
      const { board } = await api.updateBoard(boardId, {
        signatureWebsiteUrl: next.url !== undefined ? next.url : url,
        signatureUtmEnabled: next.enabled !== undefined ? next.enabled : enabled,
      });
      setUrl(board.signatureWebsiteUrl ?? "");
      setEnabled(board.signatureUtmEnabled === true);
      router.refresh();
    } catch (e) {
      toast("err", e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }

  if (!boardId || !ready) return null;

  return (
    <div className="mt-4 rounded-xl border border-white/10 bg-ink-950/40 px-4 py-3">
      <label className="block text-sm font-medium text-mist-100" htmlFor="signature-website-url">
        Signature website
      </label>
      <input
        id="signature-website-url"
        type="url"
        value={url}
        disabled={!canEdit || busy}
        placeholder="https://www.example.com"
        onChange={(e) => setUrl(e.target.value)}
        onBlur={() => {
          if ((url.trim() || "") !== "") void save({ url });
          else if (url.trim() === "") void save({ url: "" });
        }}
        className="mt-2 w-full rounded-lg border border-stroke bg-ink-900/60 px-3 py-2 text-sm text-mist-100 outline-none placeholder:text-mist-500 focus:border-aurora-400/60 focus-visible:ring-2 focus-visible:ring-aurora-400/70"
      />
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        disabled={!canEdit || busy || !url.trim()}
        onClick={() => void save({ enabled: !enabled })}
        className="mt-3 flex w-full items-center justify-between gap-3 rounded-lg px-1 py-1 text-left transition-colors disabled:opacity-50"
      >
        <span className="flex min-w-0 items-center gap-2 text-sm font-medium text-mist-100">
          UTM on signature link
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
        HTML mail keeps the visible host and adds per-lead UTMs on the link.
        Plain-text signatures stay unchanged.
      </p>
    </div>
  );
}
