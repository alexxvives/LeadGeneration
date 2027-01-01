"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  EmailSettingsForm,
  type EmailSettingsDefaults,
  type EmailSettingsValues,
} from "@/components/studio/EmailSettingsForm";
import { DomainHealthPanel } from "@/components/studio/DomainHealthChecklist";
import { EmailVerifySettings } from "@/components/studio/EmailVerifySettings";
import { OpenTrackingSettings } from "@/components/studio/OpenTrackingSettings";
import { SignatureUtmSettings } from "@/components/studio/SignatureUtmSettings";
import { FollowUpSettings } from "@/components/studio/FollowUpSettings";
import { MailboxPoolPanel } from "@/components/studio/MailboxPoolPanel";
import { Spinner } from "@/components/ui";
import {
  loadOutreachProfiles,
  OUTREACH_PROFILE_CHANGE_EVENT,
} from "@/lib/sender-profile";
import { useSettingsBoard } from "@/components/studio/SettingsBoardScope";
import type { EasyEmailProvider } from "@/lib/types";

type PublicSend = {
  fromName: string | null;
  fromEmail: string | null;
  replyTo: string | null;
  physicalAddress: string | null;
  easyEmailProvider: EasyEmailProvider;
  preferredSendPath: "easy" | null;
  smtpHost: string | null;
  smtpPort: number | null;
  smtpUser: string | null;
  hasResendKey: boolean;
  hasMailerooKey: boolean;
  hasSmtpPass: boolean;
};

function toEmailSettingsValues(send: PublicSend): EmailSettingsValues {
  return {
    fromName: send.fromName,
    fromEmail: send.fromEmail,
    replyTo: send.replyTo,
    physicalAddress: send.physicalAddress,
    easyEmailProvider: send.easyEmailProvider ?? "resend",
    preferredSendPath: "easy",
    smtpHost: send.smtpHost,
    smtpPort: send.smtpPort,
    smtpUser: send.smtpUser,
    hasResendKey: send.hasResendKey,
    hasMailerooKey: send.hasMailerooKey,
    hasSmtpPass: send.hasSmtpPass,
  };
}

/**
 * Easy send setup (Resend / Maileroo / SMTP). From + keys are scoped to the
 * active outreach profile (board-linked).
 */
export function SendSetupPanel({
  initial,
  defaults,
  canEdit,
  canSendEmail: _canSendEmail,
  canVerifyEmail = false,
  emailVerifyEnabled = true,
}: {
  initial: EmailSettingsValues;
  defaults: EmailSettingsDefaults;
  canEdit: boolean;
  canSendEmail: boolean;
  /** Server has MYEMAILVERIFIER_API_KEY. */
  canVerifyEmail?: boolean;
  emailVerifyEnabled?: boolean;
}) {
  void _canSendEmail;
  const { ready, boardName, profileId: boundProfileId } = useSettingsBoard();
  const [profileId, setProfileId] = useState<string | null>(null);
  const [profileName, setProfileName] = useState<string>("");
  const [sendValues, setSendValues] = useState<EmailSettingsValues>(() => ({
    ...initial,
    preferredSendPath: "easy",
  }));
  const [easyProvider, setEasyProvider] = useState<EasyEmailProvider>(
    initial.easyEmailProvider ?? "resend",
  );
  const [loadingSend, setLoadingSend] = useState(false);
  const loadSeq = useRef(0);
  const loadedProfileId = useRef<string | null>(null);

  const applyBoundProfile = useCallback(() => {
    const store = loadOutreachProfiles();
    const nextId = boundProfileId;
    const active = nextId
      ? store.profiles.find((p) => p.id === nextId)
      : undefined;
    const nextName = boardName?.trim() || active?.name?.trim() || "";
    setProfileId((prev) => (prev === nextId ? prev : nextId));
    setProfileName((prev) => (prev === nextName ? prev : nextName));
    return nextId;
  }, [boundProfileId, boardName]);

  const loadSendForProfile = useCallback(
    async (id: string | null) => {
      const seq = ++loadSeq.current;
      if (!id) {
        setSendValues({ ...initial, preferredSendPath: "easy" });
        setEasyProvider(initial.easyEmailProvider ?? "resend");
        return;
      }
      setLoadingSend(true);
      try {
        const res = await fetch(
          `/api/workspace/settings?profileId=${encodeURIComponent(id)}`,
          { cache: "no-store" },
        );
        if (seq !== loadSeq.current) return;
        if (!res.ok) return;
        const data = (await res.json()) as {
          send?: PublicSend;
          profileId?: string | null;
        };
        if (seq !== loadSeq.current) return;
        if (!data.send) return;
        const next = toEmailSettingsValues(data.send);
        setSendValues(next);
        setEasyProvider(next.easyEmailProvider ?? "resend");
      } catch {
        /* keep current */
      } finally {
        if (seq === loadSeq.current) setLoadingSend(false);
      }
    },
    [initial],
  );

  useEffect(() => {
    if (!ready) return;
    const id = applyBoundProfile();
    if (id === loadedProfileId.current && loadedProfileId.current) return;
    loadedProfileId.current = id;
    void loadSendForProfile(id);
    // Ensure workspace prefers Easy (Pro mailbox path removed from product UI).
    void fetch("/api/workspace/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        preferredSendPath: "easy",
        ...(id ? { profileId: id } : {}),
      }),
    }).catch(() => undefined);
  }, [ready, applyBoundProfile, loadSendForProfile]);

  useEffect(() => {
    const onChange = () => {
      const id = applyBoundProfile();
      // Template keystrokes persist the profile store and fire this event.
      // Reloading send settings on every save flashed "Loading send settings…".
      if (id === loadedProfileId.current) return;
      loadedProfileId.current = id;
      void loadSendForProfile(id);
    };
    window.addEventListener(OUTREACH_PROFILE_CHANGE_EVENT, onChange);
    return () => {
      window.removeEventListener(OUTREACH_PROFILE_CHANGE_EVENT, onChange);
    };
  }, [applyBoundProfile, loadSendForProfile]);

  const showResendDns = easyProvider === "resend";

  return (
    <div className="space-y-6">
      <div>
        <div
          id="sending-identity"
          className="scroll-mt-8 rounded-xl border border-stroke p-5"
          data-tour="sending-identity"
        >
          <h3 className="mb-1 text-sm font-semibold text-mist-100">
            Sending identity
            {profileName ? (
              <span className="ml-1.5 font-normal text-mist-500">
                for {profileName}
              </span>
            ) : null}
          </h3>
          <p className="mb-4 text-xs text-mist-500">
            From address and keys for this board&apos;s outreach profile. Switch
            boards from the board picker to change brands.
          </p>
          {loadingSend ? (
            <div className="flex items-center gap-2 py-6 text-sm text-mist-500">
              <Spinner className="h-4 w-4" />
              Loading send settings…
            </div>
          ) : (
            <EmailSettingsForm
              key={profileId ?? "legacy"}
              initial={sendValues}
              defaults={defaults}
              canEdit={canEdit}
              easyProvider={easyProvider}
              onEasyProviderChange={setEasyProvider}
              profileId={profileId}
            />
          )}
          {showResendDns ? (
            <div className="mt-4">
              <DomainHealthPanel compact />
            </div>
          ) : null}
          <EmailVerifySettings
            canVerify={canVerifyEmail}
            initialEnabled={emailVerifyEnabled}
            canEdit={canEdit}
          />
          <OpenTrackingSettings canEdit={canEdit} />
          <SignatureUtmSettings canEdit={canEdit} />
          <FollowUpSettings canEdit={canEdit} />
        </div>
      </div>

      <MailboxPoolPanel profileId={profileId} canEdit={canEdit} />
    </div>
  );
}
