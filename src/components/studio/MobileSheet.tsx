"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { XIcon } from "@/components/icons";

export function MobileSheet({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const prevFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    prevFocus.current = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    const first = panel?.querySelector<HTMLElement>(
      "button, [href], input, select, textarea",
    );
    first?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      prevFocus.current?.focus();
    };
  }, [open, onClose]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-[1600] lg:hidden">
      <button
        type="button"
        className="absolute inset-0 bg-ink-950/55"
        aria-label="Close sheet"
        onClick={onClose}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="absolute inset-x-0 bottom-0 flex max-h-[min(40rem,88dvh)] flex-col rounded-t-2xl border-t border-stroke bg-ink-900 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl"
      >
        <div className="flex shrink-0 flex-col items-center px-4 pt-2">
          <span className="mb-2 h-1 w-9 rounded-full bg-white/20" aria-hidden />
          <div className="flex w-full items-center justify-between gap-2 pb-2">
            <h2 id={titleId} className="text-base font-semibold text-mist-100">
              {title}
            </h2>
            <button
              type="button"
              onClick={onClose}
              className="studio-icon-btn text-mist-400"
              aria-label="Close"
            >
              <XIcon className="h-5 w-5" />
            </button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-2">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

export function SheetChoice({
  label,
  selected,
  onClick,
}: {
  label: string;
  selected?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex min-h-11 w-full items-center justify-between rounded-xl px-3 text-left text-base ${
        selected
          ? "bg-aurora-400/15 font-medium text-aurora-200"
          : "text-mist-100 active:bg-white/5"
      }`}
    >
      <span>{label}</span>
      {selected ? <span aria-hidden>✓</span> : null}
    </button>
  );
}
