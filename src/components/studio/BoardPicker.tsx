"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { BoardSummary } from "@/lib/types";
import { BoardsIcon, ChevronDownIcon } from "@/components/icons";
import { readMigratedKey } from "@/lib/browser-storage";
import { loadOutreachProfiles } from "@/lib/sender-profile";
import { Modal } from "@/components/ui/Modal";
import { boardDotColor } from "@/lib/board-color";

const STORAGE_KEY = "hermes_active_board";
const STORAGE_LEGACY = ["leadify_active_board", "lodestar_active_board"];

/** Fired when the sidebar board changes so Settings can follow without a reload. */
export const ACTIVE_BOARD_CHANGE_EVENT = "hermes-active-board-change";

export function loadStoredBoardFilter(): string {
  if (typeof window === "undefined") return "";
  const v = readMigratedKey(STORAGE_KEY, STORAGE_LEGACY) || "";
  // Legacy "all" is no longer a valid selection — force a single board.
  return v === "all" ? "" : v;
}

export function storeBoardFilter(id: string): void {
  if (id === "all") {
    localStorage.removeItem(STORAGE_KEY);
  } else {
    localStorage.setItem(STORAGE_KEY, id);
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(ACTIVE_BOARD_CHANGE_EVENT));
  }
}

/**
 * Compact board picker above the account card — always one board (no "All").
 * Selecting a board activates its linked outreach profile (StudioShell).
 */
export function BoardPicker({
  boards,
  activeBoardId,
  onChange,
}: {
  boards: BoardSummary[];
  activeBoardId: string | null;
  onChange: (boardId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const active =
    activeBoardId && boards.find((b) => b.id === activeBoardId)
      ? boards.find((b) => b.id === activeBoardId)!
      : boards[0] ?? null;
  const label = active ? active.name : "Select board";
  const profileName = (profileId: string | null | undefined) => {
    if (!profileId) return null;
    const p = loadOutreachProfiles().profiles.find((x) => x.id === profileId);
    return p?.name?.trim() || null;
  };

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  return (
    <div ref={wrapRef} className="relative mb-1">
      <p className="mb-1 px-1 text-[11px] font-medium uppercase tracking-[0.08em] text-mist-500">
        Board
      </p>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-10 w-full items-center gap-2 rounded-lg border border-stroke bg-ink-900 px-2.5 py-1.5 text-left transition-colors hover:border-stroke-strong hover:bg-ink-850 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/70"
        aria-expanded={open}
        aria-haspopup="listbox"
      >
        <span
          className="h-2.5 w-2.5 shrink-0 rounded-full"
          style={{ backgroundColor: active ? boardDotColor(active.id, active.name) : "var(--mist-500)" }}
          aria-hidden
        />
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-mist-100">
          {label}
        </span>
        <ChevronDownIcon
          className={`h-3.5 w-3.5 shrink-0 text-mist-500 transition-transform ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      {open && (
        <ul
          role="listbox"
          className="absolute left-0 right-0 z-40 mt-1 max-h-64 overflow-y-auto rounded-xl border border-stroke bg-ink-900 py-1 shadow-xl"
        >
          {boards.length === 0 ? (
            <li className="px-3 py-2 text-sm text-mist-500">No boards yet</li>
          ) : (
            boards.map((b) => (
              <li key={b.id} role="option" aria-selected={active?.id === b.id}>
                <button
                  type="button"
                  className={`flex w-full items-center justify-between px-3 py-2 text-left text-sm ${
                    active?.id === b.id
                      ? "bg-aurora-400/10 text-aurora-300"
                      : "text-mist-200 hover:bg-white/5"
                  }`}
                  onClick={() => {
                    onChange(b.id);
                    setOpen(false);
                  }}
                >
                  <span className="flex min-w-0 items-center gap-2 truncate">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: boardDotColor(b.id, b.name) }}
                      aria-hidden
                    />
                    <span className="min-w-0 truncate">
                    {b.name}
                    {b.shared ? (
                      <span className="ml-1.5 text-xs text-amber-400">Shared</span>
                    ) : null}
                    {profileName(b.outreachProfileId) ? (
                      <span className="ml-1.5 text-xs text-mist-500">
                        · {profileName(b.outreachProfileId)}
                      </span>
                    ) : null}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs text-mist-500">{b.leadCount}</span>
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}

/** Board switcher for the phone top bar (icon or named pill). */
export function MobileBoardButton({
  boards,
  activeBoardId,
  onChange,
  variant = "icon",
}: {
  boards: BoardSummary[];
  activeBoardId: string | null;
  onChange: (boardId: string) => void;
  variant?: "icon" | "bar";
}) {
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const active =
    activeBoardId && boards.find((b) => b.id === activeBoardId)
      ? boards.find((b) => b.id === activeBoardId)!
      : boards[0] ?? null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={
          variant === "bar"
            ? "inline-flex h-11 max-w-[11rem] items-center gap-1.5 rounded-xl border border-stroke bg-white/[0.03] px-2.5 text-aurora-300 transition-colors hover:border-stroke-strong hover:bg-white/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/70"
            : "mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-stroke bg-white/[0.03] text-aurora-300 transition-colors hover:border-stroke-strong hover:bg-white/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/70"
        }
        aria-label={active ? `Board: ${active.name}` : "Select board"}
        title={active?.name ?? "Select board"}
      >
        <span
          className="h-2.5 w-2.5 shrink-0 rounded-full"
          style={{ backgroundColor: active ? boardDotColor(active.id, active.name) : "var(--mist-500)" }}
          aria-hidden
        />
        {variant === "bar" ? (
          <span className="min-w-0 truncate text-sm font-medium text-mist-100">
            {active?.name ?? "Board"}
          </span>
        ) : (
          <BoardsIcon className="sr-only" />
        )}
      </button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Board"
        titleId={titleId}
        className="max-w-sm"
      >
        <ul className="max-h-72 space-y-1 overflow-y-auto">
          {boards.length === 0 ? (
            <li className="px-1 py-2 text-sm text-mist-500">No boards yet</li>
          ) : (
            boards.map((b) => (
              <li key={b.id}>
                <button
                  type="button"
                  className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-sm ${
                    active?.id === b.id
                      ? "bg-aurora-400/10 text-aurora-300"
                      : "text-mist-200 hover:bg-white/5"
                  }`}
                  onClick={() => {
                    onChange(b.id);
                    setOpen(false);
                  }}
                >
                  <span className="flex min-w-0 items-center gap-2 truncate">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: boardDotColor(b.id, b.name) }}
                      aria-hidden
                    />
                    {b.name}
                  </span>
                  <span className="shrink-0 text-xs text-mist-500">{b.leadCount}</span>
                </button>
              </li>
            ))
          )}
        </ul>
      </Modal>
    </>
  );
}
