"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { CheckIcon, XIcon } from "@/components/icons";

export type ToastKind = "ok" | "err";

export type ToastInput = {
  kind: ToastKind;
  text: string;
  ms?: number;
  key?: string;
  actionLabel?: string;
  onAction?: () => void;
};

type ToastItem = {
  id: string;
  kind: ToastKind;
  text: string;
  actionLabel?: string;
  onAction?: () => void;
};

type ToastApi = {
  toast: (
    kind: ToastKind,
    text: string,
    ms?: number,
    key?: string,
    action?: { label: string; onClick: () => void },
  ) => void;
  dismissToast: (key: string) => void;
};

const ToastContext = createContext<ToastApi | null>(null);

const DEFAULT_MS = 4500;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const timers = useRef(new Map<string, number>());

  useEffect(() => {
    setHost(document.body);
  }, []);

  const dismissToast = useCallback((key: string) => {
    const prev = timers.current.get(key);
    if (prev) window.clearTimeout(prev);
    timers.current.delete(key);
    setToasts((cur) => cur.filter((t) => t.id !== key));
  }, []);

  const toast = useCallback(
    (
      kind: ToastKind,
      text: string,
      ms = DEFAULT_MS,
      key?: string,
      action?: { label: string; onClick: () => void },
    ) => {
      const id = key ?? `t-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const prev = timers.current.get(id);
      if (prev) window.clearTimeout(prev);
      setToasts((cur) => [
        ...cur.filter((t) => t.id !== id),
        {
          id,
          kind,
          text,
          actionLabel: action?.label,
          onAction: action?.onClick,
        },
      ]);
      const timer = window.setTimeout(() => {
        timers.current.delete(id);
        setToasts((cur) => cur.filter((t) => t.id !== id));
      }, ms);
      timers.current.set(id, timer);
    },
    [],
  );

  useEffect(
    () => () => {
      for (const timer of timers.current.values()) window.clearTimeout(timer);
      timers.current.clear();
    },
    [],
  );

  const api = useMemo(() => ({ toast, dismissToast }), [toast, dismissToast]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      {host
        ? createPortal(
            <div
              className="pointer-events-none fixed inset-x-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-[2000] flex flex-col items-center gap-2 sm:inset-x-auto sm:bottom-6 sm:right-6 sm:items-end"
              role="status"
              aria-live="polite"
              aria-relevant="additions"
            >
              {toasts.map((t) => (
                <div
                  key={t.id}
                  className={`animate-float-up pointer-events-auto flex w-full max-w-md items-start gap-3 rounded-xl px-4 py-3 text-sm shadow-xl ring-1 sm:w-auto sm:min-w-[18rem] ${
                    t.kind === "ok"
                      ? "bg-ink-800 text-aurora-200 ring-aurora-400/25"
                      : "bg-ink-800 text-rose-200 ring-rose-400/30"
                  }`}
                >
                  {t.kind === "ok" ? (
                    <CheckIcon className="mt-0.5 h-4 w-4 shrink-0" />
                  ) : (
                    <span className="mt-0.5 shrink-0" aria-hidden>
                      ⚠
                    </span>
                  )}
                  <span className="min-w-0 flex-1">{t.text}</span>
                  {t.actionLabel && t.onAction ? (
                    <button
                      type="button"
                      className="shrink-0 rounded-full bg-aurora-400/20 px-2.5 py-1 text-xs font-medium text-aurora-100 hover:bg-aurora-400/30"
                      onClick={() => {
                        t.onAction?.();
                        dismissToast(t.id);
                      }}
                    >
                      {t.actionLabel}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    aria-label="Dismiss notification"
                    className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-mist-400 hover:bg-white/10 hover:text-mist-100"
                    onClick={() => dismissToast(t.id)}
                  >
                    <XIcon className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>,
            host,
          )
        : null}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToast must be used within ToastProvider");
  }
  return ctx;
}
