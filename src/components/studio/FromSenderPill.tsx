"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

type PoolCapacity = { cap: number; sent: number; remaining: number };

type SendIdentity = {
  fromEmail: string | null;
  fromName: string | null;
  provider: string | null;
  pool: PoolCapacity | null;
  ready: boolean;
};

/**
 * Read-only From identity for composers. Links to Settings so the sender
 * is visible before Send (wrong-brand sends across profiles).
 */
export function FromSenderPill({
  profileId,
  pool,
}: {
  profileId?: string | null;
  pool?: PoolCapacity | null;
}) {
  const identity = useSendIdentity(profileId ?? null);
  const from =
    identity.fromEmail?.trim() ||
    identity.fromName?.trim() ||
    (identity.ready
      ? identity.provider
        ? "Demo sender"
        : "Set sender"
      : "Loading sender…");
  const poolView = pool ?? identity.pool;
  const poolLabel = poolView
    ? `Pool ${poolView.remaining}/${poolView.cap} left`
    : null;

  return (
    <Link
      href="/app/settings"
      className="inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-full border border-stroke bg-ink-900/60 px-3 py-1.5 text-xs text-mist-200 transition-colors hover:border-aurora-400/40 hover:text-mist-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/70 sm:min-h-8"
      title="Open sending identity in Settings"
    >
      <span className="shrink-0 font-medium text-mist-500">From:</span>
      <span className="min-w-0 truncate font-medium text-mist-100">{from}</span>
      {poolLabel ? (
        <span className="shrink-0 tabular-nums text-mist-400">· {poolLabel}</span>
      ) : identity.provider ? (
        <span className="shrink-0 capitalize text-mist-400">
          · {identity.provider}
        </span>
      ) : null}
    </Link>
  );
}

function useSendIdentity(profileId: string | null): SendIdentity {
  const [identity, setIdentity] = useState<SendIdentity>({
    fromEmail: null,
    fromName: null,
    provider: null,
    pool: null,
    ready: false,
  });

  useEffect(() => {
    let cancelled = false;
    const q = profileId
      ? `?profileId=${encodeURIComponent(profileId)}`
      : "";
    Promise.all([
      fetch(`/api/workspace/settings${q}`, { cache: "no-store" }).then((r) =>
        r.ok ? r.json() : null,
      ),
      profileId
        ? fetch(`/api/mailboxes?profileId=${encodeURIComponent(profileId)}`, {
            cache: "no-store",
          }).then((r) => (r.ok ? r.json() : null))
        : Promise.resolve(null),
    ])
      .then(([settings, mailboxes]) => {
        if (cancelled) return;
        const send = settings?.send as
          | {
              fromEmail?: string | null;
              fromName?: string | null;
              easyEmailProvider?: string | null;
            }
          | undefined;
        const cap = mailboxes?.capacity as PoolCapacity | undefined;
        const hasPool =
          Array.isArray(mailboxes?.mailboxes) &&
          mailboxes.mailboxes.length > 0 &&
          cap;
        setIdentity({
          fromEmail: send?.fromEmail ?? null,
          fromName: send?.fromName ?? null,
          provider: send?.easyEmailProvider ?? null,
          pool: hasPool ? cap! : null,
          ready: true,
        });
      })
      .catch(() => {
        if (!cancelled) {
          setIdentity({
            fromEmail: null,
            fromName: null,
            provider: null,
            pool: null,
            ready: true,
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [profileId]);

  return identity;
}
