"use client";

import { useState } from "react";
import { MailIcon } from "@/components/icons";
import { Spinner } from "@/components/ui";
import { useSettingsBoard } from "@/components/studio/SettingsBoardScope";
import { useToast } from "@/components/ui/Toaster";

/** Test Send for the sidebar-selected board. Company placeholder is TEST. */
export function TestSendPanel({ canEdit = true }: { canEdit?: boolean }) {
  const { ready, boardId, boardName, profileId } = useSettingsBoard();
  const { toast } = useToast();
  const [testTo, setTestTo] = useState("");
  const [testBusy, setTestBusy] = useState(false);

  async function sendTest() {
    const to = testTo.trim();
    if (!to) return;
    setTestBusy(true);
    try {
      const res = await fetch("/api/send/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          to,
          ...(boardId ? { boardId } : {}),
          ...(profileId ? { profileId } : {}),
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        provider?: string;
        demo?: boolean;
      };
      if (!res.ok || !data.ok) {
        toast("err", data.error ?? "Could not send test email");
        return;
      }
      if (data.demo) {
        toast(
          "ok",
          "Demo mode — no provider configured. Send was simulated (check server logs).",
        );
      } else {
        const via = data.provider ? ` via ${data.provider}` : "";
        toast("ok", `Test email sent${via}. Check ${to}.`);
      }
    } catch {
      toast("err", "Network error");
    } finally {
      setTestBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-stroke p-5">
      <h3 className="text-sm font-semibold text-mist-100">Send a test email</h3>
      <p className="mt-1 text-xs text-mist-500">
        Sends this board&apos;s real pitch (subject, body, signature) with
        TEST as the company name
        {boardName ? ` · ${boardName}` : ""}. Falls back to a short
        connectivity check only when no pitch is saved yet.
      </p>
      <div className="mt-4 flex min-w-0 flex-wrap items-center gap-2">
        <input
          type="email"
          value={testTo}
          onChange={(e) => {
            setTestTo(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && testTo.trim() && !testBusy && canEdit) {
              void sendTest();
            }
          }}
          placeholder="you@example.com"
          disabled={!canEdit || testBusy}
          className="min-w-0 flex-1 rounded-lg border border-stroke bg-ink-900/60 px-3 py-2 text-sm text-mist-100 outline-none placeholder:text-mist-500 focus:border-aurora-400/60 disabled:opacity-50"
        />
        <button
          type="button"
          disabled={!canEdit || testBusy || !testTo.trim() || !ready || !boardId}
          onClick={() => void sendTest()}
          className="btn-primary"
        >
          {testBusy ? (
            <Spinner className="h-3.5 w-3.5" />
          ) : (
            <MailIcon className="h-4 w-4" />
          )}
          {testBusy ? "Sending…" : "Send test"}
        </button>
      </div>
    </div>
  );
}
