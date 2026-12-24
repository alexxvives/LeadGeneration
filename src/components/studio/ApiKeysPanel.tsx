"use client";

import { useCallback, useEffect, useState } from "react";
import { API_KEY_SCOPES, type ApiKeyScope, type PublicApiKey } from "@/lib/api-keys";
import { useToast } from "@/components/ui/Toaster";

const MCP_ENDPOINT = "https://leadgeneration.alexxvives.workers.dev/api/mcp";
const MCP_AUTH_HEADER = "Authorization: Bearer <your-api-key>";

export function ApiKeysPanel() {
  const { toast } = useToast();
  const [keys, setKeys] = useState<PublicApiKey[]>([]);
  const [name, setName] = useState("Agent");
  const [scopes, setScopes] = useState<ApiKeyScope[]>(["leads:read", "metrics:read"]);
  const [secret, setSecret] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    const res = await fetch("/api/workspace/api-keys");
    const data = (await res.json()) as { keys?: PublicApiKey[]; error?: string };
    if (!res.ok) {
      toast("err", data.error ?? "Could not load API keys");
      return;
    }
    setKeys(data.keys ?? []);
  }, [toast]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const toggle = (scope: ApiKeyScope) => {
    setScopes((cur) =>
      cur.includes(scope) ? cur.filter((s) => s !== scope) : [...cur, scope],
    );
  };

  const copy = async (value: string, ok: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast("ok", ok);
    } catch {
      toast("err", "Could not copy");
    }
  };

  const create = async () => {
    setBusy(true);
    setSecret(null);
    try {
      const res = await fetch("/api/workspace/api-keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, scopes }),
      });
      const data = (await res.json()) as {
        secret?: string;
        error?: string;
      };
      if (!res.ok) {
        toast("err", data.error ?? "Could not create key");
        return;
      }
      setSecret(data.secret ?? null);
      toast("ok", "API key created. Copy it now — it is shown once.");
      await reload();
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (id: string) => {
    const res = await fetch(`/api/workspace/api-keys/${id}`, { method: "DELETE" });
    if (!res.ok) {
      const data = (await res.json()) as { error?: string };
      toast("err", data.error ?? "Could not revoke key");
      return;
    }
    toast("ok", "API key revoked.");
    await reload();
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl2 border border-stroke p-5">
        <p className="text-sm font-medium text-mist-100">MCP Server Connection</p>
        <p className="mt-1 text-sm text-mist-400">
          Point Grok Bot, Cursor, or Claude at this Streamable HTTP endpoint.
          Sending email stays a human click in Outreach.
        </p>
        <div className="mt-3 space-y-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded-lg border border-stroke bg-ink-950/40 px-3 py-2 text-xs text-mist-100">
              {MCP_ENDPOINT}
            </code>
            <button
              type="button"
              onClick={() => void copy(MCP_ENDPOINT, "MCP endpoint copied.")}
              className="inline-flex min-h-11 items-center rounded-lg border border-stroke px-3 py-2 text-xs text-mist-300 hover:text-mist-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-aurora-400/70 lg:min-h-10"
            >
              Copy URL
            </button>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded-lg border border-stroke bg-ink-950/40 px-3 py-2 text-xs text-mist-100">
              {MCP_AUTH_HEADER}
            </code>
            <button
              type="button"
              onClick={() =>
                void copy(MCP_AUTH_HEADER, "Authorization header format copied.")
              }
              className="inline-flex min-h-11 items-center rounded-lg border border-stroke px-3 py-2 text-xs text-mist-300 hover:text-mist-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-aurora-400/70 lg:min-h-10"
            >
              Copy header
            </button>
          </div>
        </div>
      </div>

      <div className="rounded-xl2 border border-stroke p-5">
        <p className="text-sm text-mist-400">
          Agent keys can import leads, run enrichment, and read funnel stats.
          Sending email is permanently excluded.
        </p>
        <div className="mt-4 flex min-w-0 flex-wrap gap-2">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-label="API key name"
            className="min-w-0 flex-1 rounded-lg border border-stroke bg-ink-950/40 px-3 py-2 text-sm text-mist-100 outline-none"
          />
          <button
            type="button"
            disabled={busy || scopes.length === 0}
            onClick={() => void create()}
            className="btn-primary"
          >
            Create key
          </button>
        </div>
        <fieldset className="mt-3 flex min-w-0 flex-wrap gap-2">
          <legend className="sr-only">Scopes</legend>
          {API_KEY_SCOPES.map((scope) => (
            <label
              key={scope}
              className="inline-flex items-center gap-1.5 rounded-full border border-stroke px-2.5 py-1 text-xs text-mist-300"
            >
              <input
                type="checkbox"
                checked={scopes.includes(scope)}
                onChange={() => toggle(scope)}
              />
              {scope}
            </label>
          ))}
        </fieldset>
        {secret ? (
          <p className="mt-3 break-all rounded-lg border border-aurora-400/30 bg-aurora-400/10 px-3 py-2 text-xs text-mist-100">
            Copy now — shown once: <code>{secret}</code>
          </p>
        ) : null}
        <ul className="mt-4 space-y-2">
          {keys.map((k) => (
            <li
              key={k.id}
              className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-sm"
            >
              <span className="min-w-0 truncate text-mist-200">
                {k.name}{" "}
                <span className="text-mist-500">
                  {k.prefix}… · {k.scopes.join(", ")}
                </span>
              </span>
              <button
                type="button"
                onClick={() => void revoke(k.id)}
                className="rounded-full border border-stroke px-3 py-1 text-[11px] text-mist-300 hover:text-mist-100"
              >
                Revoke
              </button>
            </li>
          ))}
          {keys.length === 0 ? (
            <li className="text-sm text-mist-500">No agent keys yet.</li>
          ) : null}
        </ul>
      </div>
    </div>
  );
}
