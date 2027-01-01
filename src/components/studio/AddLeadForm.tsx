"use client";

import { useEffect, useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { api } from "@/lib/client-api";
import type { LeadWithOutreach } from "@/lib/types";

export function AddLeadForm({
  open,
  boardId,
  onClose,
  onCreated,
  onOpenLead,
}: {
  open: boolean;
  boardId: string | null;
  onClose: () => void;
  onCreated: (lead: LeadWithOutreach) => void;
  onOpenLead?: (leadId: string) => void;
}) {
  const [company, setCompany] = useState("");
  const [website, setWebsite] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [location, setLocation] = useState("");
  const [companyType, setCompanyType] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [duplicateMatches, setDuplicateMatches] = useState<
    Array<{ id: string; company: string; reasons: string[] }>
  >([]);

  useEffect(() => {
    if (!open) return;
    setCompany("");
    setWebsite("");
    setEmail("");
    setPhone("");
    setLocation("");
    setCompanyType("");
    setSaving(false);
    setError(null);
    setDuplicateMatches([]);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const companyQ = company.trim();
    const emails = email.trim() ? [email.trim()] : [];
    const phones = phone.trim() ? [phone.trim()] : [];
    const site = website.trim();
    if (!companyQ && emails.length === 0 && phones.length === 0 && !site) {
      setDuplicateMatches([]);
      return;
    }
    const handle = window.setTimeout(() => {
      void api
        .findDuplicateLeads({
          boardId,
          company: companyQ || null,
          emails,
          phones,
          website: site || null,
        })
        .then((data) => setDuplicateMatches(data.matches))
        .catch(() => setDuplicateMatches([]));
    }, 200);
    return () => window.clearTimeout(handle);
  }, [open, boardId, company, email, phone, website]);

  const save = async () => {
    const name = company.trim();
    if (!name) {
      setError("Company name is required.");
      return;
    }
    if (!boardId) {
      setError("Pick a board before adding a lead.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const { lead } = await api.createLead({
        boardId,
        company: name,
        website: website.trim() || null,
        emails: email.trim() ? [email.trim()] : [],
        phones: phone.trim() ? [phone.trim()] : [],
        location: location.trim() || null,
        companyType: companyType.trim() || null,
      });
      onCreated(lead);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the lead.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add lead"
      className="max-w-lg"
    >
      <form
        data-testid="add-lead-form"
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label className="block text-sm text-mist-300">
          Company
          <input
            value={company}
            onChange={(e) => setCompany(e.target.value)}
            data-testid="add-lead-company"
            autoComplete="organization"
            className="mt-1 h-11 w-full rounded-lg border border-stroke bg-ink-950/60 px-3 text-sm text-mist-100 outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/70"
          />
        </label>
        <label className="block text-sm text-mist-300">
          Website
          <input
            value={website}
            onChange={(e) => setWebsite(e.target.value)}
            data-testid="add-lead-website"
            autoComplete="url"
            className="mt-1 h-11 w-full rounded-lg border border-stroke bg-ink-950/60 px-3 text-sm text-mist-100 outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/70"
          />
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm text-mist-300">
            Email
            <input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              data-testid="add-lead-email"
              autoComplete="email"
              className="mt-1 h-11 w-full rounded-lg border border-stroke bg-ink-950/60 px-3 text-sm text-mist-100 outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/70"
            />
          </label>
          <label className="block text-sm text-mist-300">
            Phone
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              data-testid="add-lead-phone"
              autoComplete="tel"
              className="mt-1 h-11 w-full rounded-lg border border-stroke bg-ink-950/60 px-3 text-sm text-mist-100 outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/70"
            />
          </label>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm text-mist-300">
            Location
            <input
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              className="mt-1 h-11 w-full rounded-lg border border-stroke bg-ink-950/60 px-3 text-sm text-mist-100 outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/70"
            />
          </label>
          <label className="block text-sm text-mist-300">
            Business type
            <input
              value={companyType}
              onChange={(e) => setCompanyType(e.target.value)}
              className="mt-1 h-11 w-full rounded-lg border border-stroke bg-ink-950/60 px-3 text-sm text-mist-100 outline-none focus-visible:ring-2 focus-visible:ring-aurora-400/70"
            />
          </label>
        </div>
        {duplicateMatches.length > 0 ? (
          <div
            className="rounded-lg border border-amber-400/25 bg-amber-400/10 px-3 py-2"
            role="status"
            data-testid="lead-duplicate-warning"
          >
            <p className="text-xs font-medium text-amber-200">
              Possible duplicate. You can keep editing and save anyway.
            </p>
            <ul className="mt-1 space-y-1">
              {duplicateMatches.map((match) => (
                <li key={match.id}>
                  <button
                    type="button"
                    className="text-left text-xs text-aurora-300 underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-aurora-400/70"
                    onClick={() => onOpenLead?.(match.id)}
                  >
                    {match.company || "Existing lead"} ({match.reasons.join(", ")})
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {error ? (
          <p className="text-sm text-rose-300" role="alert">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            data-testid="add-lead-cancel"
            onClick={onClose}
            className="btn-secondary"
          >
            Cancel
          </button>
          <button
            type="submit"
            data-testid="add-lead-save"
            disabled={saving}
            className="btn-primary disabled:opacity-50"
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
