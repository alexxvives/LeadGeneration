import { env, getCapabilities } from "@/lib/config";
import { sendViaMaileroo } from "@/lib/email/maileroo";
import {
  looksLikeHtml,
  richToPlain,
  toEmailHtmlDocument,
} from "@/lib/outreach/rich-text";
import {
  applySignatureUtmToHtml,
  type SignatureUtmOpts,
} from "@/lib/outreach/signature-utm";
import { formatMailbox } from "@/lib/email/address";
import { SmtpError, smtpSend, type SmtpConnect } from "@/lib/email/smtp-client";
import {
  normalizeEasyEmailProvider,
  type EasyEmailProvider,
} from "@/lib/types";

export interface SendInput {
  to: string;
  subject: string;
  /** Plain or light HTML body (with {{unsubscribe_url}} placeholder). */
  body: string;
  /** Resend tags for webhook → workspace/outreach matching. */
  tags?: Array<{ name: string; value: string }>;
  /** Extra RFC 5322 headers (In-Reply-To / References for follow-ups). */
  headers?: Record<string, string>;
  /**
   * Maileroo open/click tracking. Ignored by Resend / SMTP.
   * Default on when omitted.
   */
  tracking?: boolean;
  /**
   * Per-lead signature UTM. Applied to the HTML part after sanitization.
   * Plain-text bodies are left unchanged.
   */
  signatureUtm?: SignatureUtmOpts | null;
  /**
   * Follow-ups omit List-Unsubscribe, tracking, and HTML so they stay a
   * plain reply in the original thread.
   */
  followUp?: boolean;
}

/**
 * Per-workspace email identity overrides. All fields are optional — they fall
 * back to the platform env vars (OUTREACH_FROM_NAME etc.) when absent.
 * Populated from the workspace row fetched by the service layer at send time.
 */
export interface WorkspaceEmailSettings {
  fromName?: string | null;
  fromEmail?: string | null;
  replyTo?: string | null;
  physicalAddress?: string | null;
  /** User's own Resend API key (custom domain). */
  resendApiKey?: string | null;
  /** User's own Maileroo sending key (custom domain). */
  mailerooApiKey?: string | null;
  /** BYO SMTP (Hostinger / Zoho / etc.) — Easy path. */
  smtpHost?: string | null;
  smtpPort?: number | null;
  smtpUser?: string | null;
  smtpPass?: string | null;
  /** Preferred Easy provider when both keys could exist. */
  easyEmailProvider?: EasyEmailProvider | null;
}

export interface SendResult {
  ok: boolean;
  provider: "resend" | "maileroo" | "smtp" | "demo";
  id?: string;
  error?: string;
}

function finalizeBody(body: string, replyToOrFrom: string): string {
  const mailto = `mailto:${replyToOrFrom}?subject=unsubscribe`;
  return body.replace(/\{\{unsubscribe_url\}\}/g, mailto);
}

function bodyParts(
  body: string,
  utm?: SignatureUtmOpts | null,
): { text: string; html?: string } {
  const text = richToPlain(body);
  if (!looksLikeHtml(body)) return { text };
  let html = toEmailHtmlDocument(body);
  if (utm && html) html = applySignatureUtmToHtml(html, utm);
  return { text, html };
}

async function sendWithResendKey(
  apiKey: string,
  opts: {
    from: string;
    to: string;
    subject: string;
    text: string;
    html?: string;
    replyTo?: string;
    tags?: Array<{ name: string; value: string }>;
    headers?: Record<string, string>;
    skipUnsubscribe?: boolean;
  },
): Promise<SendResult> {
  try {
    const { Resend } = await import("resend");
    const resend = new Resend(apiKey);
    const unsubTarget = opts.replyTo || opts.from;
    const unsubMailto = unsubTarget.includes("<")
      ? unsubTarget.replace(/^.*<([^>]+)>.*$/, "$1")
      : unsubTarget;
    const { data, error } = await resend.emails.send({
      from: opts.from,
      to: opts.to,
      subject: opts.subject,
      text: opts.text,
      ...(opts.html ? { html: opts.html } : {}),
      ...(opts.replyTo ? { replyTo: opts.replyTo } : {}),
      ...(opts.tags ? { tags: opts.tags } : {}),
      headers: {
        ...(opts.skipUnsubscribe
          ? {}
          : { "List-Unsubscribe": `<mailto:${unsubMailto}?subject=unsubscribe>` }),
        ...(opts.headers ?? {}),
      },
    });
    if (error) return { ok: false, provider: "resend", error: error.message };
    return { ok: true, provider: "resend", id: data?.id };
  } catch (err) {
    return { ok: false, provider: "resend", error: errMsg(err) };
  }
}

/**
 * Send a single drafted email.
 *
 * Easy path: workspace Resend / Maileroo / SMTP (selected provider; no
 * cross-fallback). Then (no workspace Easy key): platform Resend → SMTP → demo.
 *
 * Workspace identity (fromName, fromEmail etc.) overrides env vars so each
 * workspace's outreach appears to come from its own representative.
 */
export async function sendEmail(
  input: SendInput,
  ws?: WorkspaceEmailSettings,
): Promise<SendResult> {
  const caps = getCapabilities();

  const fromName = ws?.fromName || env.fromName();
  const fromEmail = ws?.fromEmail || env.fromEmail();
  const replyTo = ws?.replyTo || env.replyTo();
  const body = finalizeBody(input.body, replyTo || fromEmail);
  const { text, html } = input.followUp
    ? { text: body, html: undefined }
    : bodyParts(body, input.signatureUtm);
  const from = formatMailbox(fromEmail, fromName);
  const replyToHeader = replyTo || undefined;
  const tags = input.tags?.length ? input.tags : undefined;

  const wsResendKey = ws?.resendApiKey?.trim() || "";
  const wsMailerooKey = ws?.mailerooApiKey?.trim() || "";
  const wsSmtpHost = ws?.smtpHost?.trim() || "";
  const wsSmtpUser = ws?.smtpUser?.trim() || "";
  const wsSmtpPass = ws?.smtpPass ?? "";
  const wsSmtpReady = Boolean(wsSmtpHost && wsSmtpUser && wsSmtpPass);
  const preferred: EasyEmailProvider = normalizeEasyEmailProvider(
    ws?.easyEmailProvider,
  );

  const tryMaileroo = async (): Promise<SendResult | null> => {
    if (!wsMailerooKey) return null;
    const tagMap: Record<string, string> = {};
    for (const t of tags ?? []) {
      if (t.name && t.value) tagMap[t.name] = t.value;
    }
    const result = await sendViaMaileroo({
      apiKey: wsMailerooKey,
      fromName,
      fromEmail,
      to: input.to,
      subject: input.subject,
      body: text,
      html,
      replyTo: replyToHeader,
      tags: Object.keys(tagMap).length ? tagMap : undefined,
      tracking: input.followUp ? false : input.tracking !== false,
      headers: input.headers,
      skipUnsubscribe: input.followUp === true,
    });
    if (!result.ok) return { ok: false, provider: "maileroo", error: result.error };
    return { ok: true, provider: "maileroo", id: result.id };
  };

  const tryResend = async (): Promise<SendResult | null> => {
    if (!wsResendKey) return null;
    return sendWithResendKey(wsResendKey, {
      from,
      to: input.to,
      subject: input.subject,
      text,
      html,
      replyTo: replyToHeader,
      tags,
      headers: input.headers,
      skipUnsubscribe: input.followUp === true,
    });
  };

  const tryWorkspaceSmtp = async (): Promise<SendResult | null> => {
    if (!wsSmtpReady) return null;
    const port =
      typeof ws?.smtpPort === "number" && ws.smtpPort > 0 ? ws.smtpPort : 465;
    return sendWithSmtp({
      host: wsSmtpHost,
      port,
      user: wsSmtpUser,
      pass: wsSmtpPass,
      from,
      to: input.to,
      subject: input.subject,
      text,
      html,
      replyTo: replyToHeader,
      headers: input.headers,
      skipUnsubscribe: input.followUp === true,
    });
  };

  /**
   * Easy BYO: use the selected provider when its credentials exist.
   * Do not cross-fallback on failure — that surfaces the wrong provider's
   * errors. Only try another transport if the preferred one is missing.
   */
  const tryEasyKeys = async (): Promise<SendResult | null> => {
    if (preferred === "smtp") {
      if (wsSmtpReady) return tryWorkspaceSmtp();
      if (wsResendKey) return tryResend();
      if (wsMailerooKey) return tryMaileroo();
      return null;
    }
    if (preferred === "maileroo") {
      if (wsMailerooKey) return tryMaileroo();
      if (wsResendKey) return tryResend();
      if (wsSmtpReady) return tryWorkspaceSmtp();
      return null;
    }
    if (wsResendKey) return tryResend();
    if (wsMailerooKey) return tryMaileroo();
    if (wsSmtpReady) return tryWorkspaceSmtp();
    return null;
  };

  const easy = await tryEasyKeys();
  // Return BYO success or failure — never fall through to platform Resend
  // when the user configured Easy (would show Resend "domain not verified").
  if (easy) return easy;

  // Platform Resend — only when no workspace Easy key is configured.
  if (caps.resend) {
    return sendWithResendKey(env.resendKey(), {
      from,
      to: input.to,
      subject: input.subject,
      text,
      html,
      replyTo: replyToHeader,
      tags,
      headers: input.headers,
      skipUnsubscribe: input.followUp === true,
    });
  }

  // Platform SMTP (self-hosted fallback — Maileroo, SES, Postfix, etc.).
  if (caps.smtp) {
    const { host, port, user, pass } = env.smtp();
    return sendWithSmtp({
      host,
      port,
      user,
      pass,
      from,
      to: input.to,
      subject: input.subject,
      text,
      html,
      replyTo: replyToHeader,
      headers: input.headers,
      skipUnsubscribe: input.followUp === true,
    });
  }

  // Demo mode — no provider configured.
  console.log(
    `[email:demo] Would send to ${input.to} — subject: "${input.subject}" (no provider configured)`,
  );
  return { ok: true, provider: "demo", id: `demo_${Date.now()}` };
}

async function sendWithSmtp(opts: {
  host: string;
  port: number;
  user: string;
  pass: string;
  from: string;
  to: string;
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
  headers?: Record<string, string>;
  skipUnsubscribe?: boolean;
}): Promise<SendResult> {
  try {
    const nodemailer = await import("nodemailer");
    const transport = nodemailer.createTransport({
      host: opts.host,
      port: opts.port,
      secure: opts.port === 465,
      auth: { user: opts.user, pass: opts.pass },
    });
    const info = await transport.sendMail({
      from: opts.from,
      to: opts.to,
      subject: opts.subject,
      text: opts.text,
      ...(opts.html ? { html: opts.html } : {}),
      ...(opts.replyTo ? { replyTo: opts.replyTo } : {}),
      headers: {
        ...(opts.skipUnsubscribe
          ? {}
          : {
              "List-Unsubscribe": `<mailto:${opts.replyTo || opts.from.replace(/^.*<([^>]+)>.*$/, "$1")}?subject=unsubscribe>`,
            }),
        ...(opts.headers ?? {}),
      },
    });
    return { ok: true, provider: "smtp", id: info.messageId };
  } catch (err) {
    return { ok: false, provider: "smtp", error: errMsg(err) };
  }
}

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export interface MailboxSendInput {
  fromName: string | null;
  fromEmail: string;
  host: string;
  port: number;
  user: string;
  pass: string;
}

/**
 * Send one email through a pooled SMTP mailbox (Workers sockets, no Resend).
 * Reply-To (and the unsubscribe mailto) point at `replyTo` when set.
 * `maybeDelivered` is true only when the server never confirmed after DATA.
 */
export async function sendViaMailbox(
  input: SendInput,
  mb: MailboxSendInput,
  replyTo: string | null,
  connect?: SmtpConnect,
  timeouts?: { timeoutMs?: number; totalTimeoutMs?: number },
): Promise<SendResult & { maybeDelivered?: boolean }> {
  try {
    const body = finalizeBody(input.body, replyTo || mb.fromEmail);
    const { text, html } = input.followUp
      ? { text: body, html: undefined }
      : bodyParts(body, input.signatureUtm);
    const nodemailer = await import("nodemailer");
    const builder = nodemailer.createTransport({
      streamTransport: true,
      buffer: true,
      newline: "windows",
    });
    const unsub = `mailto:${replyTo || mb.fromEmail}?subject=unsubscribe`;
    const built = (await builder.sendMail({
      from: formatMailbox(mb.fromEmail, mb.fromName),
      to: input.to,
      subject: input.subject,
      text,
      ...(html ? { html } : {}),
      ...(replyTo ? { replyTo } : {}),
      headers: {
        ...(input.followUp ? {} : { "List-Unsubscribe": `<${unsub}>` }),
        ...(input.headers ?? {}),
      },
    })) as unknown as { message: Buffer; messageId: string };
    await smtpSend({
      host: mb.host,
      port: mb.port,
      user: mb.user,
      pass: mb.pass,
      mailFrom: mb.fromEmail,
      rcptTo: input.to,
      message: new Uint8Array(built.message),
      heloName: mb.fromEmail.split("@")[1],
      connect,
      timeoutMs: timeouts?.timeoutMs,
      totalTimeoutMs: timeouts?.totalTimeoutMs,
    });
    return { ok: true, provider: "smtp", id: built.messageId };
  } catch (err) {
    return {
      ok: false,
      provider: "smtp",
      error: errMsg(err),
      maybeDelivered: err instanceof SmtpError && err.phase === "data-end",
    };
  }
}
