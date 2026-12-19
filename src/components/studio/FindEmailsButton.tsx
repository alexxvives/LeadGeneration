"use client";

import { useRef, useState } from "react";
import { MailIcon } from "@/components/icons";
import { Spinner } from "@/components/ui";
import { Modal } from "@/components/ui/Modal";

interface Counts {
  scanned: number;
  found: number;
  drafted: number;
  no_email: number;
  skipped: number;
  errors: number;
  remaining: number;
}

const ZERO: Counts = {
  scanned: 0,
  found: 0,
  drafted: 0,
  no_email: 0,
  skipped: 0,
  errors: 0,
  remaining: 0,
};

const BATCH = 25;

/**
 * "Find emails": loops bounded server batches of the non-AI email finder
 * for the current board, with live progress and Stop. Never sends email.
 */
export function FindEmailsButton({
  boardId,
  compact = false,
  onFinished,
}: {
  boardId?: string | null;
  compact?: boolean;
  onFinished?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [counts, setCounts] = useState<Counts>(ZERO);
  const stopRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);

  const start = async () => {
    if (!boardId || running) return;
    stopRef.current = false;
    setRunning(true);
    setDone(false);
    setError(null);
    const total = { ...ZERO };
    let prevRemaining = Number.POSITIVE_INFINITY;
    try {
      for (;;) {
        if (stopRef.current) break;
        const ctrl = new AbortController();
        abortRef.current = ctrl;
        const res = await fetch(
          `/api/boards/${encodeURIComponent(boardId)}/find-emails?limit=${BATCH}`,
          { method: "POST", signal: ctrl.signal },
        );
        const data = (await res.json().catch(() => ({}))) as Partial<Counts> & {
          error?: string;
        };
        if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
        total.scanned += data.scanned ?? 0;
        total.found += data.found ?? 0;
        total.drafted += data.drafted ?? 0;
        total.no_email += data.no_email ?? 0;
        total.skipped += data.skipped ?? 0;
        total.errors += data.errors ?? 0;
        total.remaining = data.remaining ?? 0;
        setCounts({ ...total });
        if ((data.scanned ?? 0) === 0 || total.remaining === 0) break;
        // No progress (e.g. repeated errors): stop instead of looping.
        if (total.remaining >= prevRemaining) break;
        prevRemaining = total.remaining;
      }
      setDone(true);
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError")) {
        setError(e instanceof Error ? e.message : "Error");
      }
    } finally {
      abortRef.current = null;
      setRunning(false);
      onFinished?.();
    }
  };

  const stop = () => {
    stopRef.current = true;
    abortRef.current?.abort();
  };

  const openPanel = () => {
    setOpen(true);
    if (!running) {
      setCounts(ZERO);
      setDone(false);
      setError(null);
    }
  };

  const disabled = !boardId;
  const title = disabled ? "Choose a board first" : "Find emails";

  return (
    <>
      <button
        type="button"
        onClick={openPanel}
        disabled={disabled}
        aria-label="Find emails"
        title={title}
        className={
          compact
            ? "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-stroke text-mist-300 transition-colors hover:border-stroke-strong hover:text-mist-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/70 disabled:opacity-50 sm:h-8 sm:w-8"
            : "inline-flex items-center gap-2 rounded-full border border-stroke px-4 py-2 text-sm text-mist-300 transition-colors hover:border-stroke-strong hover:text-mist-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/70 disabled:opacity-50"
        }
      >
        {running ? <Spinner className="h-4 w-4" /> : <MailIcon className="h-4 w-4" />}
        {compact ? null : "Find emails"}
      </button>

      <Modal
        open={open}
        onClose={() => {
          if (!running) setOpen(false);
        }}
        title="Find emails"
        dismissible={!running}
        className="max-w-md"
      >
        <p className="text-sm text-mist-400">
          Looks up emails on the website, contact, and legal pages of New leads
          that have a site and no email. Fills the address and drafts a message
          for the Outreach queue. Nothing is sent.
        </p>

        <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
          {(
            [
              ["Scanned", counts.scanned],
              ["Found", counts.found],
              ["Drafts", counts.drafted],
              ["No email", counts.no_email],
              ["Skipped", counts.skipped],
              ["Remaining", counts.remaining],
            ] as const
          ).map(([label, n]) => (
            <div key={label} className="rounded-xl border border-stroke px-2 py-2">
              <dt className="text-[11px] uppercase tracking-wider text-mist-500">{label}</dt>
              <dd className="mt-0.5 text-lg font-semibold tabular-nums text-mist-100">{n}</dd>
            </div>
          ))}
        </dl>

        <p className="mt-3 min-h-5 text-sm" aria-live="polite">
          {error ? (
            <span className="text-rose-300">{error}</span>
          ) : running ? (
            <span className="text-mist-300">Searching… {counts.remaining} remaining</span>
          ) : done ? (
            <span className="text-aurora-300">
              {stopRef.current ? "Stopped." : "Done."} {counts.found} emails
              found, {counts.drafted} drafts created.
            </span>
          ) : (
            <span className="text-mist-500">
              Batches of {BATCH}. You can stop at any time.
            </span>
          )}
          {counts.errors > 0 ? (
            <span className="text-amber-300"> · {counts.errors} errors</span>
          ) : null}
        </p>

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setOpen(false)}
            disabled={running}
            className="glass inline-flex min-h-11 items-center rounded-full px-4 text-sm font-medium text-mist-100 disabled:opacity-50"
          >
            Close
          </button>
          {running ? (
            <button
              type="button"
              onClick={stop}
              className="inline-flex min-h-11 items-center rounded-full border border-rose-400/40 px-5 text-sm font-medium text-rose-200 hover:border-rose-400/70"
            >
              Stop
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void start()}
              disabled={disabled}
              className="inline-flex min-h-11 items-center rounded-full bg-aurora-400 px-5 text-sm font-medium text-on-accent transition-transform hover:scale-[1.02] disabled:opacity-50"
            >
              {done ? "Search again" : "Start"}
            </button>
          )}
        </div>
      </Modal>
    </>
  );
}
