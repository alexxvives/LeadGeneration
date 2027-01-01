"use client";

import { useRef, useState } from "react";
import type { LeadWithOutreach } from "@/lib/types";
import { CrmStagePill } from "@/components/ui";
import { MailIcon, PhoneIcon, TrashIcon } from "@/components/icons";
import { shortLocation } from "@/lib/format-location";

const ACTION_PX = 88;
const SWIPE_PX = 36;

export function MobileLeadList({
  leads,
  selectMode,
  selected,
  onToggleSelect,
  onEnterSelect,
  onOpen,
  onDelete,
}: {
  leads: LeadWithOutreach[];
  selectMode: boolean;
  selected: Set<string>;
  onToggleSelect: (id: string) => void;
  onEnterSelect: (id: string) => void;
  onOpen: (id: string) => void;
  onDelete?: (id: string) => void;
}) {
  const [openSwipe, setOpenSwipe] = useState<{
    id: string;
    side: "left" | "right";
  } | null>(null);

  return (
    <ul className="divide-y divide-[color:var(--row-divider)]" data-testid="mobile-lead-list">
      {leads.map((lead) => (
        <MobileLeadRow
          key={lead.id}
          lead={lead}
          selectMode={selectMode}
          checked={selected.has(lead.id)}
          swipe={openSwipe?.id === lead.id ? openSwipe.side : null}
          onSwipe={(side) =>
            setOpenSwipe(side ? { id: lead.id, side } : null)
          }
          onToggleSelect={() => onToggleSelect(lead.id)}
          onEnterSelect={() => onEnterSelect(lead.id)}
          onOpen={() => onOpen(lead.id)}
          onDelete={onDelete ? () => onDelete(lead.id) : undefined}
        />
      ))}
    </ul>
  );
}

function MobileLeadRow({
  lead,
  selectMode,
  checked,
  swipe,
  onSwipe,
  onToggleSelect,
  onEnterSelect,
  onOpen,
  onDelete,
}: {
  lead: LeadWithOutreach;
  selectMode: boolean;
  checked: boolean;
  swipe: "left" | "right" | null;
  onSwipe: (side: "left" | "right" | null) => void;
  onToggleSelect: () => void;
  onEnterSelect: () => void;
  onOpen: () => void;
  onDelete?: () => void;
}) {
  const stage = lead.crmStage ?? "new";
  const email = lead.emails.find((e) => e.trim()) ?? null;
  const phone = lead.phones.find((p) => p.trim()) ?? null;
  const city = shortLocation(lead.location);
  const type = lead.companyType?.trim() || null;
  const meta = [type, city].filter(Boolean).join(" · ") || "No details yet";
  const startX = useRef<number | null>(null);
  const startY = useRef<number | null>(null);
  const dx = useRef(0);
  const moved = useRef(false);
  const pressTimer = useRef<number | null>(null);
  const [dragX, setDragX] = useState(0);

  const clearPress = () => {
    if (pressTimer.current != null) {
      window.clearTimeout(pressTimer.current);
      pressTimer.current = null;
    }
  };

  const rightOpen = Math.max(1, (phone ? 1 : 0) + (email ? 1 : 0)) * ACTION_PX;
  const offset = selectMode
    ? 0
    : dragX !== 0
      ? dragX
      : swipe === "left"
        ? -ACTION_PX
        : swipe === "right"
          ? rightOpen
          : 0;

  return (
    <li className="relative overflow-hidden bg-ink-950">
      {!selectMode ? (
        <>
          <div
            className="absolute inset-y-0 left-0 flex items-stretch"
            style={{ width: rightOpen }}
          >
            {phone ? (
              <a
                href={`tel:${phone}`}
                className="flex min-h-11 flex-1 flex-col items-center justify-center bg-aurora-400 text-[12px] font-medium text-on-accent"
                aria-label={`Call ${lead.company}`}
              >
                <PhoneIcon className="h-5 w-5" />
                Call
              </a>
            ) : null}
            {email ? (
              <a
                href={`mailto:${email}`}
                className="flex min-h-11 flex-1 flex-col items-center justify-center bg-aurora-500 text-[12px] font-medium text-on-accent"
                aria-label={`Email ${lead.company}`}
              >
                <MailIcon className="h-5 w-5" />
                Email
              </a>
            ) : null}
            {!phone && !email ? (
              <span className="flex flex-1 items-center justify-center bg-ink-800 px-2 text-center text-[12px] text-mist-400">
                No contact
              </span>
            ) : null}
          </div>
          {onDelete ? (
            <button
              type="button"
              onClick={onDelete}
              className="absolute inset-y-0 right-0 flex w-[5.5rem] flex-col items-center justify-center bg-rose-500 text-[12px] font-medium text-white"
              aria-label={`Delete ${lead.company}`}
            >
              <TrashIcon className="h-5 w-5" />
              Delete
            </button>
          ) : null}
        </>
      ) : null}
      <div
        className="relative bg-ink-950 transition-transform duration-200 ease-out active:bg-white/[0.04]"
        style={{ transform: `translateX(${offset}px)` }}
        onPointerDown={(e) => {
          if (selectMode) return;
          startX.current = e.clientX;
          startY.current = e.clientY;
          dx.current = 0;
          moved.current = false;
          clearPress();
          pressTimer.current = window.setTimeout(() => {
            if (!moved.current) onEnterSelect();
          }, 480);
        }}
        onPointerMove={(e) => {
          if (selectMode || startX.current == null || startY.current == null) return;
          const nextX = e.clientX - startX.current;
          const nextY = e.clientY - startY.current;
          if (Math.abs(nextX) > 8 || Math.abs(nextY) > 8) {
            moved.current = true;
            clearPress();
          }
          if (Math.abs(nextX) > Math.abs(nextY) && Math.abs(nextX) > 8) {
            const clamped = Math.max(-ACTION_PX, Math.min(rightOpen, nextX));
            dx.current = clamped;
            setDragX(clamped);
          }
        }}
        onPointerUp={() => {
          clearPress();
          const travel = dx.current;
          startX.current = null;
          startY.current = null;
          setDragX(0);
          if (selectMode) return;
          if (travel <= -SWIPE_PX) onSwipe("left");
          else if (travel >= SWIPE_PX) onSwipe("right");
          else if (swipe) onSwipe(null);
          dx.current = 0;
        }}
        onPointerCancel={() => {
          clearPress();
          startX.current = null;
          setDragX(0);
          dx.current = 0;
        }}
      >
        <button
          type="button"
          data-testid="mobile-lead-row"
          onClick={() => {
            if (moved.current) return;
            if (swipe) {
              onSwipe(null);
              return;
            }
            if (selectMode) onToggleSelect();
            else onOpen();
          }}
          className="flex min-h-[4.25rem] w-full items-center gap-3 px-4 py-2.5 text-left"
        >
          {selectMode ? (
            <span
              className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border ${
                checked
                  ? "border-aurora-400 bg-aurora-400 text-on-accent"
                  : "border-white/25"
              }`}
              aria-hidden
            >
              {checked ? "✓" : ""}
            </span>
          ) : null}
          <span className="min-w-0 flex-1">
            <span className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate text-base font-semibold text-mist-100">
                {lead.company}
              </span>
              <CrmStagePill stage={stage} />
            </span>
            <span className="mt-0.5 flex items-center justify-between gap-2">
              <span className="min-w-0 truncate text-sm text-mist-500">{meta}</span>
              <span className="shrink-0 text-xs tabular-nums text-mist-400">
                Fit {lead.fitScore}
              </span>
            </span>
          </span>
        </button>
      </div>
    </li>
  );
}
