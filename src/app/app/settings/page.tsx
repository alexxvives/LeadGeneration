import { formatDateTimeEu } from "@/lib/date-format";
import { env, getCapabilities, authRequired } from "@/lib/config";
import { HelpIcon, SparkIcon } from "@/components/icons";
import { ThemeToggle } from "@/components/ThemeToggle";
import { getCtx, getWorkspaceSummary } from "@/lib/request-context";
import { getPlan, isPaidPlan } from "@/lib/plans";
import type { Workspace } from "@/lib/types";
import { UsageBar } from "@/components/studio/UpgradeModal";
import { BillingActions } from "@/components/studio/BillingActions";
import { SenderProfileForm } from "@/components/studio/SenderProfileForm";
import { ApiKeysPanel } from "@/components/studio/ApiKeysPanel";
import { SendSetupPanel } from "@/components/studio/SendSetupPanel";
import { DeleteAccountPanel } from "@/components/studio/DeleteAccountPanel";
import { SettingsBoardScope } from "@/components/studio/SettingsBoardScope";
import { SettingsTabs } from "@/components/studio/SettingsTabs";
import { SettingsTeamPanel } from "@/components/studio/SettingsTeamPanel";
import { TestSendPanel } from "@/components/studio/TestSendPanel";
import { isAdminSession } from "@/lib/admin";
import { auth } from "@/auth";
import Link from "next/link";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Settings: editable outreach profile + capability status.
// API keys are never rendered — only has* flags reach the client.
// Platform admins see the full studio settings plus an Admin tools card.
export default async function SettingsPage() {
  const caps = getCapabilities();

  let ctx: Awaited<ReturnType<typeof getCtx>>;
  let usage: Awaited<ReturnType<typeof getWorkspaceSummary>>;
  let ws: Workspace | null = null;
  try {
    ctx = await getCtx();
    usage = await getWorkspaceSummary(ctx);
    ws = await ctx.db.getWorkspace(ctx.workspaceId);
  } catch (err) {
    const { isAuthError } = await import("@/lib/errors");
    if (isAuthError(err)) throw err;
    console.error("[settings] getCtx failed", err);
    const { getDb, LOCAL_WORKSPACE_ID } = await import("@/lib/db");
    ctx = {
      db: getDb(undefined, LOCAL_WORKSPACE_ID),
      workspaceId: LOCAL_WORKSPACE_ID,
      metered: false,
      userId: "local",
      userEmail: "local@demo.hermes",
      userName: "Local",
      scopeToWorkspace: (wsId) => getDb(undefined, wsId),
    };
    usage = await getWorkspaceSummary(ctx);
    ws = await ctx.db.getWorkspace(ctx.workspaceId);
  }
  const plan = getPlan(usage.planId);
  const {
    resolveProfileSendSettings,
    workspaceHasEasySendKey,
  } = await import("@/lib/email/profile-send-settings");
  const activeSend = ws
    ? resolveProfileSendSettings(ws).settings
    : null;
  const session = await auth().catch(() => null);
  // Local demo: tools stay available. Production: users.is_admin via JWT.
  const showAdminTools = isAdminSession(session);
  const isAdmin = showAdminTools;
  const userEmail =
    (session?.user?.email as string | undefined) ?? ctx.userEmail ?? null;

  const canSendEmail =
    caps.canSendEmail || (ws ? workspaceHasEasySendKey(ws) : false);

  const easyProvider =
    activeSend?.easyEmailProvider ?? ws?.easyEmailProvider ?? "resend";

  const adminTools = isAdmin ? (
    <section className="mt-8">
      <h2 className="kicker mb-3">Admin tools</h2>
      <div className="rounded-xl border border-stroke p-5">
        <p className="font-medium text-mist-100">{userEmail ?? "Admin"}</p>
        <div className="mt-3 flex flex-wrap gap-3 text-sm">
          <Link href="/app?view=admin" className="inline-flex min-h-10 items-center text-aurora-300 hover:underline">
            Platform dashboard
          </Link>
          <Link href="/app?view=admin-users" className="inline-flex min-h-10 items-center text-aurora-300 hover:underline">
            Users
          </Link>
        </div>
      </div>
    </section>
  ) : null;

  return (
    <main className="studio-root relative mx-auto h-full min-w-0 max-w-7xl overflow-x-hidden overflow-y-auto px-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-4 sm:px-5 sm:pt-8">
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="hidden font-display text-[1.75rem] font-semibold tracking-tight lg:block lg:text-[2rem]">Settings</h1>
          <p className="mt-0.5 hidden text-sm text-mist-500 lg:block">
            Sending setup and workspace preferences for the selected board.
          </p>
        </div>
        <div className="shrink-0">
          <ThemeToggle />
        </div>
      </div>

      <SettingsBoardScope>
      {adminTools}

      <SettingsTabs
        pitch={
          <section id="pitch" className="space-y-6">
            <h2 className="kicker">Pitch &amp; Test Send</h2>
            <SenderProfileForm />
            <TestSendPanel canEdit={true} />
          </section>
        }
        sending={
          <section data-tour="sending-setup" id="sending-setup">
            <h2 className="kicker mb-3">Sending &amp; Mailboxes</h2>
            <SendSetupPanel
              canSendEmail={canSendEmail}
              canEdit={true}
              canVerifyEmail={caps.emailVerify}
              emailVerifyEnabled={ws?.emailVerifyEnabled !== false}
              initial={{
                fromName: activeSend?.fromName ?? ws?.fromName ?? null,
                fromEmail: activeSend?.fromEmail ?? ws?.fromEmail ?? null,
                replyTo: activeSend?.replyTo ?? ws?.replyTo ?? null,
                physicalAddress:
                  activeSend?.physicalAddress ?? ws?.physicalAddress ?? null,
                easyEmailProvider: easyProvider,
                preferredSendPath: "easy",
                hasResendKey: !!(
                  activeSend?.resendApiKey?.trim() || ws?.resendApiKey?.trim()
                ),
                hasMailerooKey: !!(
                  activeSend?.mailerooApiKey?.trim() || ws?.mailerooApiKey?.trim()
                ),
                hasSmtpPass: !!(
                  activeSend?.smtpPass?.trim() || ws?.smtpPass?.trim()
                ),
                smtpHost: activeSend?.smtpHost ?? ws?.smtpHost ?? null,
                smtpPort: activeSend?.smtpPort ?? ws?.smtpPort ?? null,
                smtpUser: activeSend?.smtpUser ?? ws?.smtpUser ?? null,
              }}
              defaults={{
                fromName: env.fromName(),
                fromEmail: env.fromEmail(),
                replyTo: env.replyTo(),
                physicalAddress: env.physicalAddress(),
              }}
            />
          </section>
        }
        team={<SettingsTeamPanel />}
        keys={
          <section id="agent-api-keys">
            <h2 className="kicker mb-3">Agent API Keys</h2>
            <ApiKeysPanel />
          </section>
        }
      />

      <section className="mt-8">
        <h2 className="kicker mb-3">
          Plan &amp; usage
        </h2>
        <div className="rounded-xl border border-stroke p-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="font-display text-xl font-semibold">{plan.name} plan</p>
              <p className="text-sm text-mist-500">
                {usage.planId === "insider"
                  ? "Shared lead pool powers live search for all Insiders. Sends are unlimited (your own mailbox)."
                  : usage.metered
                    ? "Usage resets on the 1st of each month."
                    : "You’re on the local preview — open the live app to save sending details and use your plan."}
              </p>
            </div>
            {usage.metered && <BillingActions paid={isPaidPlan(usage.planId)} />}
          </div>
          {usage && (
            <div className="mt-5">
              <div
                className={`grid gap-4 ${
                  caps.emailVerify && usage.emailVerifyEnabled
                    ? "min-[520px]:grid-cols-3"
                    : "min-[520px]:grid-cols-2"
                }`}
              >
                {usage.planId === "insider" ? (
                  <UsageBar
                    label="Leads"
                    title="Firecrawl credits"
                    unavailable={usage.firecrawlCreditsRemaining == null}
                    remaining={usage.firecrawlCreditsRemaining ?? undefined}
                  />
                ) : (
                  <UsageBar
                    label="Leads"
                    used={usage.leadsUsed}
                    limit={usage.leadsLimit}
                  />
                )}
                <UsageBar
                  label="Sends"
                  used={usage.unlimitedSends ? 0 : usage.sendsUsed}
                  limit={usage.unlimitedSends ? 0 : usage.sendsLimit}
                />
                {caps.emailVerify && usage.emailVerifyEnabled ? (
                  <UsageBar
                    label="Verifies / day"
                    used={usage.verifiesUsed}
                    limit={usage.verifiesLimit}
                  />
                ) : null}
              </div>
              {caps.emailVerify && usage.emailVerifyEnabled ? (
                <p className="mt-2 text-xs text-mist-500">
                  Email checks reset daily (midnight Europe/Madrid)
                  {usage.verifiesResetsAt
                    ? ` · next reset ${formatDateTimeEu(usage.verifiesResetsAt)}`
                    : ""}
                  .
                </p>
              ) : null}
              {!usage.metered && (
                <p className="mt-2 text-xs text-mist-500">
                  Local preview tracks usage for UX; hard caps apply on the live app.
                </p>
              )}
            </div>
          )}
        </div>
      </section>

      <section className="mt-8">
        <h2 className="kicker mb-3">
          Resources
        </h2>
        <div className="overflow-hidden rounded-xl border border-stroke">
          <Link
            href="/how-it-works"
            className="flex items-center gap-4 p-5 transition-colors hover:bg-white/[0.03]"
          >
            <HelpIcon className="h-5 w-5 shrink-0 text-mist-500" />
            <div className="min-w-0 flex-1">
              <p className="font-medium">How it works</p>
              <p className="text-sm text-mist-500">Search, enrich, draft, send — the full walkthrough.</p>
            </div>
            <span className="text-mist-500">→</span>
          </Link>
          <Link
            href="/pricing"
            className="flex items-center gap-4 border-t border-white/5 p-5 transition-colors hover:bg-white/[0.03]"
          >
            <SparkIcon className="h-5 w-5 shrink-0 text-mist-500" />
            <div className="min-w-0 flex-1">
              <p className="font-medium">Plans &amp; pricing</p>
              <p className="text-sm text-mist-500">Compare plans, upgrade, or manage your subscription.</p>
            </div>
            <span className="text-mist-500">→</span>
          </Link>
          <Link
            href="/deliverability"
            className="flex items-center gap-4 border-t border-white/5 p-5 transition-colors hover:bg-white/[0.03]"
          >
            <HelpIcon className="h-5 w-5 shrink-0 text-mist-500" />
            <div className="min-w-0 flex-1">
              <p className="font-medium">Deliverability guide</p>
              <p className="text-sm text-mist-500">DNS, warmup, and keeping mail out of spam.</p>
            </div>
            <span className="text-mist-500">→</span>
          </Link>
        </div>
      </section>

      <section className="mt-8">
        <h2 className="kicker mb-3">
          Danger zone
        </h2>
        <DeleteAccountPanel email={userEmail} liveApp={authRequired()} />
      </section>
      </SettingsBoardScope>
    </main>
  );
}
