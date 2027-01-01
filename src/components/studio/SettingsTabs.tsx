"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import { ThemeToggle } from "@/components/ThemeToggle";

export type SettingsTabId = "pitch" | "sending" | "team" | "keys";

const TABS: { id: SettingsTabId; label: string; short: string }[] = [
  { id: "pitch", label: "Pitch & Test Send", short: "Pitch" },
  { id: "sending", label: "Sending & Mailboxes", short: "Sending" },
  { id: "team", label: "Team", short: "Team" },
  { id: "keys", label: "MCP", short: "MCP" },
];

function tabFromHash(hash: string): SettingsTabId | null {
  if (hash === "#sending-setup" || hash === "#sending-identity") return "sending";
  if (hash === "#team") return "team";
  if (hash === "#agent-api-keys" || hash === "#mcp") return "keys";
  if (hash === "#pitch") return "pitch";
  return null;
}

/**
 * Horizontal Settings tabs. Panels stay mounted so board-scoped forms keep
 * their state when the user switches tabs.
 */
export function SettingsTabs({
  pitch,
  sending,
  team,
  keys,
}: {
  pitch: ReactNode;
  sending: ReactNode;
  team: ReactNode;
  keys: ReactNode;
}) {
  const [tab, setTab] = useState<SettingsTabId>("pitch");
  const baseId = useId();

  useEffect(() => {
    const apply = () => {
      const next = tabFromHash(window.location.hash);
      if (next) setTab(next);
    };
    apply();
    window.addEventListener("hashchange", apply);
    return () => window.removeEventListener("hashchange", apply);
  }, []);

  const panels: Record<SettingsTabId, ReactNode> = {
    pitch,
    sending,
    team,
    keys,
  };

  return (
    <div className="mt-3 min-w-0 lg:mt-6">
      <div className="flex min-w-0 items-center gap-2">
        <div
          role="tablist"
          aria-label="Settings sections"
          className="flex min-w-0 flex-1 flex-nowrap gap-1 overflow-x-auto rounded-xl border border-stroke bg-ink-900/60 p-1 [scrollbar-width:none]"
        >
          {TABS.map((item) => {
            const selected = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                id={`${baseId}-${item.id}`}
                aria-selected={selected}
                aria-controls={`${baseId}-${item.id}-panel`}
                tabIndex={selected ? 0 : -1}
                onClick={() => setTab(item.id)}
                className={`min-h-11 min-w-0 flex-1 rounded-lg px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/70 sm:flex-none ${
                  selected
                    ? "bg-aurora-400 text-on-accent"
                    : "text-mist-300 hover:text-mist-100"
                }`}
              >
                <span className="sm:hidden">{item.short}</span>
                <span className="hidden sm:inline">{item.label}</span>
              </button>
            );
          })}
        </div>
        <div className="shrink-0 lg:hidden">
          <ThemeToggle />
        </div>
      </div>

      {TABS.map((item) => (
        <div
          key={item.id}
          role="tabpanel"
          id={`${baseId}-${item.id}-panel`}
          aria-labelledby={`${baseId}-${item.id}`}
          hidden={tab !== item.id}
          className="mt-6 min-w-0"
        >
          {panels[item.id]}
        </div>
      ))}
    </div>
  );
}
