"use client";

import { useCallback, useEffect, useState } from "react";
import { PasswordField } from "@/components/PasswordField";
import { MailIcon } from "@/components/icons";
import { Spinner } from "@/components/ui";
import {
  DEFAULT_RAMP_STEPS,
  DEFAULT_RESEND_CAP,
  DEFAULT_SMTP_HOST,
  DEFAULT_SMTP_PORT,
  type PublicMailbox,
} from "@/lib/email/mailbox-pool";
import { useToast } from "@/components/ui/Toaster";

const SAVED_PASS_MASK = "••••••••••••••••••••••••••••••••••••";

type Capacity = { cap: number; sent: number; remaining: number };

type Draft = {
  fromName: string;
  fromEmail: string;
  host: string;
  port: string;
  password: string;
  enabled: boolean;
  dailyCap: string;
  useRamp: boolean;
  rampStart: string;
  capOverride: string;
};

const emptyDraft = (): Draft => ({
  fromName: "",
  fromEmail: "",
  host: DEFAULT_SMTP_HOST,
  port: String(DEFAULT_SMTP_PORT),
  password: "",
  enabled: true,
  dailyCap: "30",
  useRamp: true,
  rampStart: "",
  capOverride: "",
});

function draftFrom(m: PublicMailbox): Draft {
  return {
    fromName: m.fromName ?? "",
    fromEmail: m.fromEmail,
    host: m.host,
    port: String(m.port),
    password: m.hasPass ? SAVED_PASS_MASK : "",
    enabled: m.enabled,
    dailyCap: String(m.dailyCap),
    useRamp: Boolean(m.rampStart),
    rampStart: m.rampStart ?? "",
    capOverride: m.capOverride != null ? String(m.capOverride) : "",
  };
}

function isNewPass(value: string): boolean {
  return Boolean(value.trim()) && value !== SAVED_PASS_MASK;
}

const inputCls =
  "w-full rounded-lg border border-stroke bg-ink-900/60 px-4 py-2.5 text-sm text-mist-100 outline-none transition-colors placeholder:text-mist-600 focus:border-aurora-400/60 focus-visible:ring-2 focus-visible:ring-aurora-400/70 disabled:opacity-40";

export function MailboxPoolPanel({
  profileId,
  canEdit,
}: {
  profileId: string | null;
  canEdit: boolean;
}) {
  const { toast } = useToast();
  const [mailboxes, setMailboxes] = useState<PublicMailbox[]>([]);
  const [capacity, setCapacity] = useState<Capacity | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editor, setEditor] = useState<"new" | string | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testTo, setTestTo] = useState<Record<string, string>>({});
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!profileId) {
      setMailboxes([]);
      setCapacity(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/mailboxes?profileId=${encodeURIComponent(profileId)}`,
        { cache: "no-store" },
      );
      const data = (await res.json()) as {
        mailboxes?: PublicMailbox[];
        capacity?: Capacity;
        error?: string;
      };
      if (!res.ok) {
        const message = data.error ?? "Could not load mailboxes";
        setError(message);
        toast("err", message);
        return;
      }
      setMailboxes(data.mailboxes ?? []);
      setCapacity(data.capacity ?? null);
    } catch {
      setError("Network error");
      toast("err", "Network error");
    } finally {
      setLoading(false);
    }
  }, [profileId, toast]);

  useEffect(() => {
    void load();
    setEditor(null);
    setConfirmDelete(null);
  }, [load]);

  const openNew = () => {
    setDraft(emptyDraft());
    setEditor("new");
    setError(null);
  };

  const addResend = async () => {
    if (!profileId || !canEdit) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/mailboxes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          profileId,
          kind: "resend",
          dailyCap: DEFAULT_RESEND_CAP,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        const message = data.error ?? "Could not add Resend to the pool";
        setError(message);
        toast("err", message);
        return;
      }
      toast("ok", "Resend added to the mailbox pool.");
      await load();
    } catch {
      setError("Network error");
      toast("err", "Network error");
    } finally {
      setSaving(false);
    }
  };

  const openEdit = (m: PublicMailbox) => {
    setDraft(draftFrom(m));
    setEditor(m.id);
    setError(null);
  };

  const payloadFromDraft = (requirePass: boolean) => {
    const fromEmail = draft.fromEmail.trim();
    if (!fromEmail) throw new Error("Enter the mailbox email");
    if (requirePass && !isNewPass(draft.password)) {
      throw new Error("Password is required");
    }
    if (draft.useRamp && !draft.rampStart) {
      throw new Error("Set a ramp start date, or turn the ramp off and use a fixed cap");
    }
    const port = Number.parseInt(draft.port.trim(), 10);
    const dailyCap = Number.parseInt(draft.dailyCap.trim(), 10);
    const overrideRaw = draft.capOverride.trim();
    const capOverride =
      overrideRaw === "" ? null : Number.parseInt(overrideRaw, 10);
    return {
      profileId,
      fromName: draft.fromName.trim() || null,
      fromEmail,
      username: fromEmail,
      host: draft.host.trim() || DEFAULT_SMTP_HOST,
      port: Number.isFinite(port) ? port : DEFAULT_SMTP_PORT,
      enabled: draft.enabled,
      dailyCap: Number.isFinite(dailyCap) ? dailyCap : 30,
      rampStart: draft.useRamp ? draft.rampStart : null,
      rampSteps: draft.useRamp ? DEFAULT_RAMP_STEPS : null,
      capOverride: capOverride != null && Number.isFinite(capOverride) ? capOverride : null,
      ...(isNewPass(draft.password) ? { password: draft.password.trim() } : {}),
    };
  };

  const save = async () => {
    if (!profileId || !canEdit) return;
    setSaving(true);
    setError(null);
    try {
      const body = payloadFromDraft(editor === "new");
      const url = editor === "new" ? "/api/mailboxes" : `/api/mailboxes/${editor}`;
      const res = await fetch(url, {
        method: editor === "new" ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        const message = data.error ?? "Could not save mailbox";
        setError(message);
        toast("err", message);
        return;
      }
      toast("ok", "Mailbox saved.");
      setEditor(null);
      await load();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not save mailbox";
      setError(message);
    } finally {
      setSaving(false);
    }
  };

  const unpause = async (id: string) => {
    if (!canEdit) return;
    setError(null);
    const res = await fetch(`/api/mailboxes/${id}`, { method: "POST" });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      const message = data.error ?? "Could not unpause mailbox";
      setError(message);
      toast("err", message);
      return;
    }
    toast("ok", "Mailbox unpaused.");
    await load();
  };

  const patchEnabled = async (m: PublicMailbox, enabled: boolean) => {
    if (!canEdit) return;
    setError(null);
    const res = await fetch(`/api/mailboxes/${m.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      const message = data.error ?? "Could not update mailbox";
      setError(message);
      toast("err", message);
      return;
    }
    toast("ok", enabled ? "Mailbox enabled." : "Mailbox paused.");
    await load();
  };

  const remove = async (id: string) => {
    if (!canEdit) return;
    setError(null);
    const res = await fetch(`/api/mailboxes/${id}`, { method: "DELETE" });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      const message = data.error ?? "Could not delete mailbox";
      setError(message);
      toast("err", message);
      return;
    }
    toast("ok", "Mailbox deleted.");
    setConfirmDelete(null);
    if (editor === id) setEditor(null);
    await load();
  };

  const sendTest = async (id: string) => {
    const to = (testTo[id] ?? "").trim();
    if (!to) return;
    setTestingId(id);
    try {
      const res = await fetch(`/api/mailboxes/${id}/test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string; from?: string };
      if (!res.ok || !data.ok) {
        toast("err", data.error ?? "Test send failed");
        return;
      }
      toast("ok", `Test sent from ${data.from ?? "the mailbox"}. Check ${to}.`);
    } catch {
      toast("err", "Network error");
    } finally {
      setTestingId(null);
    }
  };

  if (!profileId) {
    return (
      <div className="rounded-xl2 border border-stroke p-5">
        <h3 className="text-sm font-semibold text-mist-100">Mailbox pool</h3>
        <p className="mt-1 text-xs text-mist-500">
          Select an outreach profile first. Mailboxes belong to the profile
          linked to the board.
        </p>
      </div>
    );
  }

  const hasPool = mailboxes.length > 0;
  const capFull = (capacity?.remaining ?? 0) === 0 && hasPool;

  return (
    <div className="rounded-xl2 border border-stroke p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-mist-100">Mailbox pool</h3>
          <p className="mt-1 max-w-xl text-xs leading-relaxed text-mist-500">
            Rotate this profile&apos;s senders, with a hard daily cap
            (Madrid time). Include the existing Resend inbox alongside SMTP
            mailboxes so they can warm up in parallel. There is no automatic
            fallback between members.
          </p>
        </div>
        {hasPool && capacity ? (
          <p
            className={`shrink-0 rounded-full border px-3 py-1 text-xs font-medium ${
              capFull
                ? "border-amber-400/30 bg-amber-400/10 text-amber-200"
                : "border-stroke bg-ink-900/60 text-mist-200"
            }`}
          >
            {capacity.remaining} of {capacity.cap} left today
          </p>
        ) : null}
      </div>

      {loading && mailboxes.length === 0 ? (
        <div className="mt-4 space-y-2" aria-hidden>
          <div className="h-20 animate-pulse rounded-lg bg-white/5" />
          <div className="h-20 animate-pulse rounded-lg bg-white/5" />
        </div>
      ) : null}

      {!loading && !hasPool && editor !== "new" ? (
        <p className="mt-4 rounded-lg border border-dashed border-stroke px-4 py-3 text-sm text-mist-400">
          No mailboxes yet. This profile still sends through the provider above
          (Resend, Maileroo, or a single SMTP). Add the Resend inbox to the
          pool before the first SMTP mailbox if you want them to run in
          parallel.
        </p>
      ) : null}

      <ul className="mt-4 space-y-3">
        {mailboxes.map((m) => (
          <li
            key={m.id}
            className={`rounded-xl border px-4 py-3 ${
              m.enabled ? "border-stroke bg-ink-900/40" : "border-stroke bg-ink-950/40 opacity-80"
            }`}
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-mist-100">
                  {m.kind === "resend" ? (
                    <>Resend · {m.fromEmail}</>
                  ) : (
                    <>
                      {m.fromName ? `${m.fromName} ` : null}
                      <span className="text-mist-200">{m.fromEmail}</span>
                    </>
                  )}
                  {!m.enabled ? (
                    <span className="ml-2 rounded-full border border-stroke px-2 py-0.5 text-[11px] font-normal text-mist-500">
                      Disabled
                    </span>
                  ) : null}
                </p>
                <p className="mt-0.5 text-[11px] text-mist-500">
                  {m.kind === "resend" ? "Profile Resend inbox" : `${m.host}:${m.port}`}
                  {" · "}today {m.sentToday}/{m.effectiveCap}
                  {m.capSource === "ramp"
                    ? " (ramp)"
                    : m.capSource === "override"
                      ? " (override)"
                      : ""}
                  {m.remainingToday === 0 && m.enabled ? " · at cap" : ""}
                  {m.paused ? " · paused after send errors" : ""}
                  {m.lastError ? ` · ${m.lastError}` : ""}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {m.paused ? (
                  <button
                    type="button"
                    disabled={!canEdit}
                    onClick={() => void unpause(m.id)}
                    className="rounded-full border border-amber-400/40 px-3 py-1 text-[11px] text-amber-200 hover:bg-amber-400/10 disabled:opacity-50"
                  >
                    Unpause
                  </button>
                ) : null}
                <button
                  type="button"
                  disabled={!canEdit}
                  onClick={() => void patchEnabled(m, !m.enabled)}
                  className="rounded-full border border-stroke px-3 py-1 text-[11px] text-mist-300 hover:border-aurora-400/40 hover:text-mist-100 disabled:opacity-50"
                >
                  {m.enabled ? "Disable" : "Enable"}
                </button>
                <button
                  type="button"
                  disabled={!canEdit}
                  onClick={() => openEdit(m)}
                  className="rounded-full border border-stroke px-3 py-1 text-[11px] text-mist-300 hover:border-aurora-400/40 hover:text-mist-100 disabled:opacity-50"
                >
                  Edit
                </button>
                {confirmDelete === m.id ? (
                  <span className="flex items-center gap-1.5 text-[11px]">
                    <button
                      type="button"
                      disabled={!canEdit}
                      onClick={() => void remove(m.id)}
                      className="rounded-full border border-rose-400/40 px-3 py-1 text-rose-300 hover:bg-rose-400/10"
                    >
                      Delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(null)}
                      className="rounded-full px-2 py-1 text-mist-500 hover:text-mist-200"
                    >
                      Cancel
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={!canEdit}
                    onClick={() => setConfirmDelete(m.id)}
                    className="rounded-full border border-stroke px-3 py-1 text-[11px] text-mist-400 hover:border-rose-400/40 hover:text-rose-300 disabled:opacity-50"
                  >
                    Delete
                  </button>
                )}
              </div>
            </div>

            {editor === m.id ? (
              <MailboxForm
                draft={draft}
                setDraft={setDraft}
                saving={saving}
                canEdit={canEdit}
                isNew={false}
                isResend={m.kind === "resend"}
                onCancel={() => setEditor(null)}
                onSave={() => void save()}
              />
            ) : (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <input
                  type="email"
                  value={testTo[m.id] ?? ""}
                  onChange={(e) =>
                    setTestTo((prev) => ({ ...prev, [m.id]: e.target.value }))
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (testTo[m.id] ?? "").trim() && testingId !== m.id) {
                      void sendTest(m.id);
                    }
                  }}
                  placeholder="Test address"
                  disabled={!canEdit || testingId === m.id}
                  className="min-w-0 flex-1 rounded-lg border border-stroke bg-ink-900/60 px-3 py-1.5 text-sm text-mist-100 outline-none placeholder:text-mist-600 focus:border-aurora-400/60 disabled:opacity-50"
                />
                <button
                  type="button"
                  disabled={!canEdit || testingId === m.id || !(testTo[m.id] ?? "").trim()}
                  onClick={() => void sendTest(m.id)}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-stroke px-3 py-1.5 text-xs font-medium text-mist-200 hover:border-aurora-400/40 disabled:opacity-50"
                >
                  {testingId === m.id ? <Spinner className="h-3.5 w-3.5" /> : <MailIcon className="h-3.5 w-3.5" />}
                  Test
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>

      {editor === "new" ? (
        <div className="mt-3 rounded-xl border border-stroke bg-ink-900/40 px-4 py-3">
          <p className="text-sm font-medium text-mist-100">New mailbox</p>
          <MailboxForm
            draft={draft}
            setDraft={setDraft}
            saving={saving}
            canEdit={canEdit}
            isNew
            isResend={false}
            onCancel={() => setEditor(null)}
            onSave={() => void save()}
          />
        </div>
      ) : (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {!mailboxes.some((m) => m.kind === "resend") ? (
            <button
              type="button"
              disabled={!canEdit || saving}
              onClick={() => void addResend()}
              className="inline-flex min-h-9 items-center rounded-full border border-stroke px-4 py-2 text-sm font-medium text-mist-200 hover:border-aurora-400/40 hover:text-mist-100 disabled:opacity-50"
            >
              Add Resend to pool
            </button>
          ) : null}
          <button
            type="button"
            disabled={!canEdit}
            onClick={openNew}
            className="inline-flex min-h-9 items-center rounded-full bg-aurora-400 px-4 py-2 text-sm font-medium text-on-accent transition-transform hover:scale-[1.02] disabled:opacity-50 disabled:hover:scale-100"
          >
            Add SMTP mailbox
          </button>
        </div>
      )}

      {error ? <p className="mt-3 text-sm text-rose-300">{error}</p> : null}
    </div>
  );
}

function MailboxForm({
  draft,
  setDraft,
  saving,
  canEdit,
  isNew,
  isResend = false,
  onCancel,
  onSave,
}: {
  draft: Draft;
  setDraft: (d: Draft | ((prev: Draft) => Draft)) => void;
  saving: boolean;
  canEdit: boolean;
  isNew: boolean;
  isResend?: boolean;
  onCancel: () => void;
  onSave: () => void;
}) {
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((prev) => ({ ...prev, [key]: value }));

  return (
    <div className="mt-3 space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium text-mist-100">From name</span>
          <input
            value={draft.fromName}
            onChange={(e) => set("fromName", e.target.value)}
            placeholder="Alex Vives"
            disabled={!canEdit}
            className={inputCls}
          />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium text-mist-100">
            Mailbox email
          </span>
          <input
            type="email"
            value={draft.fromEmail}
            onChange={(e) => set("fromEmail", e.target.value)}
            placeholder="alex@lumiascanner.com"
            disabled={!canEdit}
            className={inputCls}
            autoComplete="off"
          />
          <span className="mt-1 block text-[11px] leading-snug text-mist-500">
            {isResend
              ? "Uses this profile’s Resend API key and From address."
              : "Used as both the From address and the SMTP username. Zoho rejects sends when they differ."}
          </span>
        </label>
        {isResend ? null : (
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium text-mist-100">Password</span>
          <PasswordField
            value={draft.password}
            savedMask={isNew ? undefined : SAVED_PASS_MASK}
            onChange={(e) => {
              const raw = e.target.value;
              if (!isNew && draft.password === SAVED_PASS_MASK && raw !== SAVED_PASS_MASK) {
                set("password", raw.replace(/•/g, ""));
                return;
              }
              set("password", raw);
            }}
            placeholder={isNew ? "Mailbox password" : "Leave blank to keep the saved password"}
            disabled={!canEdit}
            inputClassName={`${inputCls} pr-11`}
            autoComplete="new-password"
          />
        </label>
        )}
        <label className="flex items-end gap-2 pb-1">
          <input
            type="checkbox"
            checked={draft.enabled}
            onChange={(e) => set("enabled", e.target.checked)}
            disabled={!canEdit}
            className="h-4 w-4 rounded border-stroke-strong bg-ink-900 accent-aurora-400"
          />
          <span className="text-sm text-mist-200">Enabled for sending</span>
        </label>
        {isResend ? null : (
        <>
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium text-mist-100">SMTP host</span>
          <input
            value={draft.host}
            onChange={(e) => set("host", e.target.value)}
            placeholder={DEFAULT_SMTP_HOST}
            disabled={!canEdit}
            className={inputCls}
            autoComplete="off"
          />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium text-mist-100">Port</span>
          <input
            value={draft.port}
            onChange={(e) => set("port", e.target.value)}
            placeholder="465"
            inputMode="numeric"
            disabled={!canEdit}
            className={inputCls}
            autoComplete="off"
          />
          <span className="mt-1 block text-[11px] text-mist-500">
            465 SSL (recommended) or 587 STARTTLS.
          </span>
        </label>
        </>
        )}
      </div>

      <div className="rounded-lg border border-stroke bg-ink-950/40 px-3 py-3">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={draft.useRamp}
            onChange={(e) => set("useRamp", e.target.checked)}
            disabled={!canEdit}
            className="h-4 w-4 rounded border-stroke-strong bg-ink-900 accent-aurora-400"
          />
          <span className="text-sm font-medium text-mist-100">
            Warm-up ramp · 5 → 10 → 20 → 30 per day, one step a week
          </span>
        </label>
        {draft.useRamp ? (
          <label className="mt-3 block max-w-xs">
            <span className="mb-1.5 block text-sm font-medium text-mist-100">
              Ramp start date
            </span>
            <input
              type="date"
              value={draft.rampStart}
              onChange={(e) => set("rampStart", e.target.value)}
              disabled={!canEdit}
              className={inputCls}
            />
          </label>
        ) : (
          <label className="mt-3 block max-w-xs">
            <span className="mb-1.5 block text-sm font-medium text-mist-100">
              Fixed daily cap
            </span>
            <input
              inputMode="numeric"
              value={draft.dailyCap}
              onChange={(e) => set("dailyCap", e.target.value)}
              disabled={!canEdit}
              className={inputCls}
            />
          </label>
        )}
        <label className="mt-3 block max-w-xs">
          <span className="mb-1.5 block text-sm font-medium text-mist-100">
            Manual cap override
          </span>
          <input
            inputMode="numeric"
            value={draft.capOverride}
            onChange={(e) => set("capOverride", e.target.value)}
            placeholder="Leave empty to use the ramp or fixed cap"
            disabled={!canEdit}
            className={inputCls}
          />
          <span className="mt-1 block text-[11px] text-mist-500">
            Overrides the ramp or fixed cap for today onward. Use 0 to pause this mailbox.
          </span>
        </label>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-full px-3 py-1.5 text-sm text-mist-400 hover:text-mist-100"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={!canEdit || saving}
          onClick={onSave}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-aurora-400 px-4 py-2 text-sm font-medium text-on-accent disabled:opacity-50"
        >
          {saving ? <Spinner className="h-3.5 w-3.5" /> : null}
          {isNew ? "Add mailbox" : "Save changes"}
        </button>
      </div>
    </div>
  );
}
