/**
 * Whether a board can see prospect replies. Follow-ups refuse to turn on
 * until this is true — otherwise a silent reply would still get a nudge.
 */
import { authRequired, env } from "@/lib/config";
import { collectResendWebhookSecrets } from "@/lib/email/profile-send-settings";
import { resolveProfileSendSettings } from "@/lib/email/profile-send-settings";
import type { Board, EasyEmailProvider, Workspace } from "@/lib/types";

export type ReplyDetectionProvider = EasyEmailProvider | "smtp" | "demo";

export interface ReplyDetectionStatus {
  ready: boolean;
  provider: ReplyDetectionProvider;
  reason: string;
  setup: string;
}

export function boardSendProvider(
  ws: Workspace | null,
  board: Pick<Board, "outreachProfileId">,
): ReplyDetectionProvider {
  if (!authRequired()) return "demo";
  if (!ws) return "demo";
  const { settings } = resolveProfileSendSettings(ws, board.outreachProfileId);
  if (settings.smtpHost?.trim() && settings.smtpUser?.trim() && settings.smtpPass) {
    if (
      settings.easyEmailProvider !== "maileroo" &&
      settings.easyEmailProvider !== "resend"
    ) {
      return "smtp";
    }
  }
  if (settings.easyEmailProvider === "maileroo" && settings.mailerooApiKey?.trim()) {
    return "maileroo";
  }
  if (settings.easyEmailProvider === "resend" && settings.resendApiKey?.trim()) {
    return "resend";
  }
  if (settings.mailerooApiKey?.trim()) return "maileroo";
  if (settings.resendApiKey?.trim()) return "resend";
  if (settings.smtpHost?.trim()) return "smtp";
  return "demo";
}

export function replyDetectionStatus(opts: {
  board: Board;
  workspace: Workspace | null;
}): ReplyDetectionStatus {
  const provider = boardSendProvider(opts.workspace, opts.board);
  if (provider === "demo") {
    return {
      ready: true,
      provider,
      reason: "Demo mode records replies locally.",
      setup: "No inbound mail setup is required in demo mode.",
    };
  }
  if (provider === "smtp") {
    return {
      ready: false,
      provider,
      reason:
        "SMTP boards have no reply detection. Hermes does not poll IMAP.",
      setup:
        "Switch this board to Maileroo or Resend and complete inbound setup in docs/reply-detection.md, or mark replies by hand. Follow-ups stay off.",
    };
  }
  if (provider === "maileroo") {
    const secret = Boolean(env.mailerooWebhookSecret());
    if (!secret && authRequired()) {
      return {
        ready: false,
        provider,
        reason:
          "Maileroo webhooks are blocked until MAILEROO_WEBHOOK_SECRET is set.",
        setup:
          "Set MAILEROO_WEBHOOK_SECRET, point Maileroo inbound routing at /api/webhooks/maileroo, then send a test reply so Hermes can record it. See docs/reply-detection.md.",
      };
    }
    if (!opts.board.replyInboundSeenAt) {
      return {
        ready: false,
        provider,
        reason:
          "Hermes has not received a Maileroo inbound reply for this board yet.",
        setup:
          "itsrelify.com MX currently points at Hostinger, so Maileroo cannot receive apex mail. Add a Maileroo inbound subdomain, forward a copy of replies there, and send one test reply. See docs/reply-detection.md.",
      };
    }
    return {
      ready: true,
      provider,
      reason: "Maileroo inbound replies are reaching Hermes.",
      setup: "Inbound routing is working for this board.",
    };
  }
  // Resend
  const secrets = opts.workspace
    ? collectResendWebhookSecrets(opts.workspace)
    : [];
  const platform = Boolean(env.resendWebhookSecret());
  if (authRequired() && secrets.length === 0 && !platform) {
    return {
      ready: false,
      provider,
      reason: "Resend reply webhooks have no signing secret.",
      setup:
        "Save the Resend key so Hermes can register the webhook, enable receiving, and send a test reply. See docs/reply-detection.md.",
    };
  }
  if (!opts.board.replyInboundSeenAt) {
    return {
      ready: false,
      provider,
      reason:
        "Hermes has not received a Resend inbound reply for this board yet.",
      setup:
        "LUMIA and similar domains keep MX on Hostinger or Zoho. Enable Resend receiving on a subdomain or forward replies, then send one test reply. See docs/reply-detection.md.",
    };
  }
  return {
    ready: true,
    provider,
    reason: "Resend inbound replies are reaching Hermes.",
    setup: "Resend email.received is working for this board.",
  };
}
