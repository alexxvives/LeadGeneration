"use client";

import { useEffect, useState } from "react";
import {
  loadOutreachProfiles,
  OUTREACH_PROFILE_CHANGE_EVENT,
} from "@/lib/sender-profile";
import { loadStoredBoardFilter } from "@/components/studio/BoardPicker";
import { api } from "@/lib/client-api";

/**
 * Sticky Settings context: which outreach profile is being edited and which
 * board it is linked to — unifies SenderProfileForm and SendSetupPanel.
 */
export function SettingsContextHeader() {
  const [profileName, setProfileName] = useState("Active profile");
  const [boardName, setBoardName] = useState<string | null>(null);

  useEffect(() => {
    const sync = () => {
      const store = loadOutreachProfiles();
      const active =
        store.profiles.find((p) => p.id === store.activeId) ??
        store.profiles[0] ??
        null;
      setProfileName(active?.name?.trim() || "Active profile");
    };
    sync();
    window.addEventListener(OUTREACH_PROFILE_CHANGE_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(OUTREACH_PROFILE_CHANGE_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const boardId = loadStoredBoardFilter();
    api
      .listBoards()
      .then((data) => {
        if (cancelled) return;
        const boards = data.boards ?? [];
        const match =
          (boardId && boards.find((b) => b.id === boardId)) || boards[0] || null;
        setBoardName(match?.name ?? null);
      })
      .catch(() => {
        if (!cancelled) setBoardName(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="sticky top-0 z-20 -mx-3 mb-6 border-b border-stroke bg-ink-950/90 px-3 py-3 backdrop-blur-xl sm:-mx-5 sm:px-5">
      <p className="text-sm text-mist-300">
        Editing profile:{" "}
        <span className="font-medium text-mist-100">{profileName}</span>
        {boardName ? (
          <>
            {" "}
            <span className="text-mist-500">(linked to board:</span>{" "}
            <span className="font-medium text-mist-100">{boardName}</span>
            <span className="text-mist-500">)</span>
          </>
        ) : null}
      </p>
    </div>
  );
}
