"use client";

import { useSettingsBoard } from "@/components/studio/SettingsBoardScope";

/**
 * Read-only Settings context: which sidebar board is being edited.
 */
export function SettingsContextHeader() {
  const { ready, boardName } = useSettingsBoard();

  return (
    <div className="sticky top-0 z-20 -mx-3 mb-6 border-b border-stroke bg-ink-950/90 px-3 py-3 backdrop-blur-xl sm:-mx-5 sm:px-5">
      <p className="text-sm text-mist-300">
        {ready && boardName ? (
          <>
            Settings for{" "}
            <span className="font-medium text-mist-100">{boardName}</span>
          </>
        ) : ready ? (
          "Select a board in the sidebar to edit its settings."
        ) : (
          "Loading board settings…"
        )}
      </p>
    </div>
  );
}
