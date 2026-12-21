"use client";

import { useState, type ReactNode } from "react";
import { SenderProfileForm } from "@/components/studio/SenderProfileForm";
import { SendSetupPanel } from "@/components/studio/SendSetupPanel";
import { ApiKeysPanel } from "@/components/studio/ApiKeysPanel";
import { SettingsTeamPanel } from "@/components/studio/SettingsTeamPanel";
import { SettingsBoardScope } from "@/components/studio/SettingsBoardScope";
import { SettingsContextHeader } from "@/components/studio/SettingsContextHeader";
import type { EmailSettingsDefaults, EmailSettingsValues } from "@/components/studio/EmailSettingsForm";

const TABS = [
  { id: "pitch", label: "Pitch & Test Send" },
  { id: "sending", label: "Sending & Mailboxes" },
  { id: "team", label: "Team" },
  { id: "keys", label: "Agent API Keys" },
] as const;

type TabId = (typeof TABS)[number]["id"];

export function SettingsStudio({
  send,
  extras,
}: {
  send: {
    canSendEmail: boolean;
    canVerifyEmail: boolean;
    emailVerifyEnabled: boolean;
    initial: EmailSettingsValues;
    defaults: EmailSettingsDefaults;
  };
  extras?: ReactNode;
}) {
  const [tab, setTab] = useState<TabId>("pitch");

  return (
    <SettingsBoardScope>
      <SettingsContextHeader />
      <div
        role="tablist"
        aria-label="Settings sections"
        className="mb-5 flex flex-nowrap gap-1 overflow-x-auto rounded-lg border border-stroke bg-ink-900 p-1"
      >
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
            className={`min-h-10 shrink-0 rounded-lg px-3 text-sm font-medium ${
              tab === item.id
                ? "bg-ink-800 text-mist-100"
                : "text-mist-400 hover:text-mist-100"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === "pitch" ? (
        <div className="space-y-6">
          <SenderProfileForm />
          <SendSetupPanel
            pane="test"
            canSendEmail={send.canSendEmail}
            canEdit
            canVerifyEmail={send.canVerifyEmail}
            emailVerifyEnabled={send.emailVerifyEnabled}
            initial={send.initial}
            defaults={send.defaults}
          />
        </div>
      ) : null}

      {tab === "sending" ? (
        <div className="space-y-6">
          <SendSetupPanel
            pane="sending"
            canSendEmail={send.canSendEmail}
            canEdit
            canVerifyEmail={send.canVerifyEmail}
            emailVerifyEnabled={send.emailVerifyEnabled}
            initial={send.initial}
            defaults={send.defaults}
          />
          {extras}
        </div>
      ) : null}

      {tab === "team" ? <SettingsTeamPanel /> : null}

      {tab === "keys" ? <ApiKeysPanel /> : null}
    </SettingsBoardScope>
  );
}
