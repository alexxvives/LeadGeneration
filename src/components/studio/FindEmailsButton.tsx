"use client";

import { useEffect, useRef, useState } from "react";
import { MailIcon } from "@/components/icons";
import { Spinner } from "@/components/ui";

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
 * "Buscar emails": loops bounded server batches of the non-AI email finder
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

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !running) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, running]);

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
  const title = disabled ? "Elige un tablero concreto" : "Buscar emails";

  return (
    <>
      <button
        type="button"
        onClick={openPanel}
        disabled={disabled}
        aria-label="Buscar emails"
        title={title}
        className={
          compact
            ? "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/10 text-mist-300 transition-colors hover:border-white/20 hover:text-mist-100 disabled:opacity-50"
            : "inline-flex items-center gap-2 rounded-full border border-white/10 px-4 py-2 text-sm text-mist-300 transition-colors hover:border-white/20 hover:text-mist-100 disabled:opacity-50"
        }
      >
        {running ? <Spinner className="h-4 w-4" /> : <MailIcon className="h-4 w-4" />}
        {compact ? null : "Buscar emails"}
      </button>

      {open ? (
        <div
          className="fixed inset-0 z-[80] flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4"
          onClick={() => {
            if (!running) setOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="find-emails-title"
            className="glass w-full max-w-md rounded-t-xl2 p-5 sm:rounded-xl2"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="find-emails-title" className="font-display text-lg font-semibold text-mist-100">
              Buscar emails
            </h2>
            <p className="mt-1 text-sm text-mist-400">
              Busca emails en la web, contacto y aviso legal de los leads en New que tienen
              web y no tienen email. Rellena el email y crea el borrador para la cola de
              Outreach. No envía nada.
            </p>

            <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
              {(
                [
                  ["Revisados", counts.scanned],
                  ["Encontrados", counts.found],
                  ["Borradores", counts.drafted],
                  ["Sin email", counts.no_email],
                  ["Omitidos", counts.skipped],
                  ["Pendientes", counts.remaining],
                ] as const
              ).map(([label, n]) => (
                <div key={label} className="rounded-xl border border-white/10 px-2 py-2">
                  <dt className="text-[11px] uppercase tracking-wider text-mist-500">{label}</dt>
                  <dd className="mt-0.5 text-lg font-semibold text-mist-100">{n}</dd>
                </div>
              ))}
            </dl>

            <p className="mt-3 min-h-5 text-sm" aria-live="polite">
              {error ? (
                <span className="text-rose-300">{error}</span>
              ) : running ? (
                <span className="text-mist-300">Buscando… {counts.remaining} pendientes</span>
              ) : done ? (
                <span className="text-aurora-300">
                  {stopRef.current ? "Detenido." : "Terminado."} {counts.found} emails
                  encontrados, {counts.drafted} borradores creados.
                </span>
              ) : (
                <span className="text-mist-500">
                  Lotes de {BATCH}. Puedes parar en cualquier momento.
                </span>
              )}
              {counts.errors > 0 ? (
                <span className="text-amber-300"> · {counts.errors} errores</span>
              ) : null}
            </p>

            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setOpen(false)}
                disabled={running}
                className="glass inline-flex min-h-11 items-center rounded-full px-4 text-sm font-medium text-mist-100 disabled:opacity-50"
              >
                Cerrar
              </button>
              {running ? (
                <button
                  type="button"
                  onClick={stop}
                  className="inline-flex min-h-11 items-center rounded-full border border-rose-400/40 px-5 text-sm font-medium text-rose-200 hover:border-rose-400/70"
                >
                  Parar
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void start()}
                  disabled={disabled}
                  className="inline-flex min-h-11 items-center rounded-full bg-aurora-400 px-5 text-sm font-medium text-on-accent transition-transform hover:scale-[1.02] disabled:opacity-50"
                >
                  {done ? "Buscar otra vez" : "Empezar"}
                </button>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
