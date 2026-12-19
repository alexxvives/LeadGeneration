/**
 * Central env access + capability detection.
 *
 * The whole app is designed to run with ZERO keys (demo mode). Each capability
 * is reported independently so the UI can show exactly what is live vs mocked.
 */

export interface Capabilities {
  firecrawl: boolean;
  resend: boolean;
  smtp: boolean;
  canSearchLive: boolean; // Firecrawl key present
  canSendEmail: boolean; // platform resend or smtp configured
  /**
   * Whether authentication is ENFORCED. True only when AUTH_SECRET is set
   * (production / Wrangler secret). When false — local dev / demo with zero
   * keys — the studio is open, no login is required, and usage is unmetered
   * (constitution Art. I.2). This is the switch that keeps zero-key demo mode
   * fully usable while still locking down production.
   */
  authRequired: boolean;
  billing: boolean; // Stripe secret key present
  turnstile: boolean; // Turnstile configured (signup bot check)
  /** MyEmailVerifier API key present (ADR 0016 / 0024). */
  emailVerify: boolean;
  /**
   * Workers AI available for blurbs/pitch (binding on CF, or REST token locally).
   * Sync approximation — UI may still show generate when REST creds exist.
   */
  workersAi: boolean;
}

function has(v: string | undefined | null): boolean {
  return typeof v === "string" && v.trim().length > 0;
}

/** True when Next/OpenNext sets NODE_ENV=production (Workers build). */
function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

export function getCapabilities(): Capabilities {
  const firecrawl = has(process.env.FIRECRAWL_API_KEY);
  const resend = has(process.env.RESEND_API_KEY);
  const smtp = has(process.env.SMTP_HOST) && has(process.env.SMTP_USER);
  return {
    firecrawl,
    resend,
    smtp,
    canSearchLive: firecrawl,
    canSendEmail: resend || smtp,
    authRequired: has(process.env.AUTH_SECRET),
    billing: has(process.env.STRIPE_SECRET_KEY),
    turnstile: has(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY) && has(process.env.TURNSTILE_SECRET_KEY),
    emailVerify: has(process.env.MYEMAILVERIFIER_API_KEY),
    // REST creds OR production (binding may exist at request time — UI enables generate in prod).
    workersAi:
      (has(process.env.CLOUDFLARE_ACCOUNT_ID) && has(process.env.CLOUDFLARE_API_TOKEN)) ||
      isProduction(),
  };
}

/** True when auth is enforced (production). See Capabilities.authRequired. */
export function authRequired(): boolean {
  return has(process.env.AUTH_SECRET);
}

export const env = {
  firecrawlKey: () => process.env.FIRECRAWL_API_KEY?.trim() ?? "",
  resendKey: () => process.env.RESEND_API_KEY?.trim() ?? "",
  fromEmail: () => process.env.OUTREACH_FROM_EMAIL?.trim() || "you@example.com",
  fromName: () => process.env.OUTREACH_FROM_NAME?.trim() || "HERMES mail",
  replyTo: () => process.env.OUTREACH_REPLY_TO?.trim() || "",
  physicalAddress: () =>
    process.env.OUTREACH_PHYSICAL_ADDRESS?.trim() ||
    "123 Placeholder St, Your City, ST 00000",
  /**
   * From-address for Auth.js magic links. Resend rejects unverified domains —
   * placeholder OUTREACH_FROM_EMAIL values must NOT be used here or sign-in
   * mail silently fails. Falls back to Resend's onboarding sender until a real
   * domain is configured.
   */
  authFromEmail: () => {
    const raw = process.env.OUTREACH_FROM_EMAIL?.trim() || "";
    const lower = raw.toLowerCase();
    if (
      !raw ||
      lower === "you@example.com" ||
      lower === "you@yourdomain.com" ||
      lower.endsWith("@example.com")
    ) {
      return "HERMES mail <onboarding@resend.dev>";
    }
    const name = process.env.OUTREACH_FROM_NAME?.trim() || "HERMES mail";
    return `${name} <${raw}>`;
  },
  // HITL batches: enough for ~20 quick sends; still caps stampeding.
  // Override with SEND_RATE_PER_MINUTE (env / Wrangler var).
  sendRatePerMinute: () => {
    const n = Number(process.env.SEND_RATE_PER_MINUTE);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 30;
  },
  smtp: () => ({
    host: process.env.SMTP_HOST?.trim() ?? "",
    port: Number(process.env.SMTP_PORT) || 587,
    user: process.env.SMTP_USER?.trim() ?? "",
    pass: process.env.SMTP_PASS?.trim() ?? "",
  }),
  /** MyEmailVerifier — sole verify provider (~100 free credits/day). */
  myEmailVerifierKey: () => process.env.MYEMAILVERIFIER_API_KEY?.trim() || "",
  /** Alias of myEmailVerifierKey (capability / legacy callers). */
  emailVerifyKey: () => process.env.MYEMAILVERIFIER_API_KEY?.trim() || "",
  // Feature flag: contact-form automation. OFF by default and demo-only.
  contactFormAutomationEnabled: () =>
    process.env.ENABLE_CONTACT_FORM_AUTOMATION === "true",
  /**
   * Hard cap per synchronous search request (Workers CPU/duration).
   * TODO(queue): raise via Cloudflare Queues / Durable Objects for >50 runs.
   */
  maxLeadsPerRun: () => {
    const n = Number(process.env.MAX_LEADS_PER_RUN);
    return Number.isFinite(n) && n > 0 ? Math.min(50, Math.floor(n)) : 50;
  },

  // ── Auth (Auth.js) ──
  // A dev fallback keeps `npm run dev` working with zero keys; it is NEVER
  // used in production because AUTH_SECRET is always set there (a Wrangler
  // secret). authRequired() distinguishes the two.
  authSecret: () =>
    process.env.AUTH_SECRET?.trim() ||
    "hermes-dev-insecure-secret-change-me-in-production",
  /**
   * Optional first-boot admin password. When unset, `ensureBootstrapAdmin`
   * generates a random value and logs it once (never a hardcoded default).
   */
  bootstrapAdminPassword: () =>
    process.env.BOOTSTRAP_ADMIN_PASSWORD?.trim() || "",
  authResendKey: () => process.env.RESEND_API_KEY?.trim() || "",
  /**
   * Platform Maileroo *sending* key for transactional product mail
   * (board invites, etc.). Distinct from workspace BYO keys in Settings.
   */
  platformMailerooKey: () => process.env.MAILEROO_API_KEY?.trim() || "",
  appUrl: () =>
    process.env.NEXTAUTH_URL?.trim() ||
    process.env.AUTH_URL?.trim() ||
    "http://localhost:3000",

  isProduction,

  // ── Billing (Stripe) ──
  stripeSecretKey: () => process.env.STRIPE_SECRET_KEY?.trim() ?? "",
  stripeWebhookSecret: () => process.env.STRIPE_WEBHOOK_SECRET?.trim() ?? "",
  /** Map of planId → Stripe monthly Price ID, read from env (never hard-coded). */
  stripePriceIds: () => ({
    starter: process.env.STRIPE_STARTER_PRICE_ID?.trim() || undefined,
    pro: process.env.STRIPE_PRO_PRICE_ID?.trim() || undefined,
    agency: process.env.STRIPE_AGENCY_PRICE_ID?.trim() || undefined,
  }),

  // ── Turnstile (Cloudflare bot check, production signup only) ──
  turnstileSiteKey: () => process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() ?? "",
  turnstileSecretKey: () => process.env.TURNSTILE_SECRET_KEY?.trim() ?? "",

  /**
   * Optional Workers AI REST (local/dev). Production uses the `AI` binding in
   * wrangler.jsonc — no token needed on the Worker.
   */
  cfAccountId: () => process.env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? "",
  cfApiToken: () => process.env.CLOUDFLARE_API_TOKEN?.trim() ?? "",
  /** Optional free-tier LLMs when Workers AI isn’t available (local/dev). */
  groqApiKey: () => process.env.GROQ_API_KEY?.trim() ?? "",
  geminiApiKey: () => process.env.GEMINI_API_KEY?.trim() ?? "",

  // ── Smoke test bypass ──
  // When set, requests carrying `x-smoke-key: <value>` skip auth enforcement so
  // the headless smoke test can exercise the API even with auth enabled.
  // Ignored whenever a D1 binding is present (never against production data).
  smokeApiKey: () => process.env.SMOKE_API_KEY?.trim() ?? "",

  /** Resend delivery webhooks (Svix signing secret). */
  resendWebhookSecret: () => process.env.RESEND_WEBHOOK_SECRET?.trim() ?? "",
  /** Maileroo delivery/inbound webhooks (shared header secret). */
  mailerooWebhookSecret: () =>
    process.env.MAILEROO_WEBHOOK_SECRET?.trim() ?? "",
  /**
   * Bearer token for routine `POST /api/boards/:id/find-emails`.
   * Pair with EMAIL_FINDER_WORKSPACE_ID to scope the token to one workspace.
   */
  emailFinderToken: () => process.env.EMAIL_FINDER_TOKEN?.trim() ?? "",
  /** Optional workspace scope for EMAIL_FINDER_TOKEN. Empty = any board (legacy). */
  emailFinderWorkspaceId: () =>
    process.env.EMAIL_FINDER_WORKSPACE_ID?.trim() ?? "",
  /**
   * Bearer token for `POST /api/outreach/drain-scheduled`.
   * Pair with a Cron Worker or routine. Admin session also accepted.
   */
  cronDrainToken: () => process.env.CRON_DRAIN_TOKEN?.trim() ?? "",
};
