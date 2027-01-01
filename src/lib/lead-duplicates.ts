/**
 * Duplicate probes for create/edit. Never merges or deletes.
 * Email, phone, and website/domain are normalized; names are accent-folded
 * and allow a small edit distance.
 */
import { companyKey, domainKey, emailKey } from "@/lib/import-dedupe";
import { editDistance, foldSearchText, phoneDigits } from "@/lib/lead-search";

export type DuplicateReason = "email" | "phone" | "website" | "name";

export interface DuplicateProbe {
  company?: string | null;
  emails?: string[] | null;
  phones?: string[] | null;
  website?: string | null;
}

export interface DuplicateCandidate extends DuplicateProbe {
  id: string;
  boardId?: string | null;
}

export interface DuplicateMatch {
  id: string;
  company: string;
  boardId: string | null;
  reasons: DuplicateReason[];
}

export function phoneKey(raw: string | null | undefined): string | null {
  const digits = phoneDigits(raw);
  if (digits.length < 8) return null;
  return digits.length > 9 ? digits.slice(-9) : digits;
}

function nameSimilar(a: string | null | undefined, b: string | null | undefined): boolean {
  const ka = companyKey(a);
  const kb = companyKey(b);
  if (!ka || !kb) return false;
  if (ka === kb) return true;
  if (ka.length < 5 || kb.length < 5) return false;
  const foldedA = foldSearchText(a ?? "").replace(/[^a-z0-9]+/g, " ").trim();
  const foldedB = foldSearchText(b ?? "").replace(/[^a-z0-9]+/g, " ").trim();
  if (foldedA && foldedA === foldedB) return true;
  const limit = Math.min(ka.length, kb.length) >= 10 ? 2 : 1;
  return editDistance(ka, kb, limit) <= limit;
}

export function findDuplicateMatches(
  leads: DuplicateCandidate[],
  probe: DuplicateProbe,
  opts?: { excludeId?: string | null; boardId?: string | null },
): DuplicateMatch[] {
  const emails = new Set(
    (probe.emails ?? []).map((e) => emailKey(e)).filter((e): e is string => Boolean(e)),
  );
  const phones = new Set(
    (probe.phones ?? []).map((p) => phoneKey(p)).filter((p): p is string => Boolean(p)),
  );
  const domain = domainKey(probe.website);
  const company = (probe.company ?? "").trim();
  if (!company && emails.size === 0 && phones.size === 0 && !domain) return [];

  const out: DuplicateMatch[] = [];
  for (const lead of leads) {
    if (opts?.excludeId && lead.id === opts.excludeId) continue;
    if (opts?.boardId && lead.boardId && lead.boardId !== opts.boardId) continue;
    const reasons: DuplicateReason[] = [];
    if (emails.size > 0) {
      for (const email of lead.emails ?? []) {
        const key = emailKey(email);
        if (key && emails.has(key)) {
          reasons.push("email");
          break;
        }
      }
    }
    if (phones.size > 0) {
      for (const phone of lead.phones ?? []) {
        const key = phoneKey(phone);
        if (key && phones.has(key)) {
          reasons.push("phone");
          break;
        }
      }
    }
    if (domain && domainKey(lead.website) === domain) reasons.push("website");
    if (company && nameSimilar(company, lead.company)) reasons.push("name");
    if (reasons.length === 0) continue;
    out.push({
      id: lead.id,
      company: lead.company ?? "",
      boardId: lead.boardId ?? null,
      reasons,
    });
  }
  out.sort((a, b) => b.reasons.length - a.reasons.length);
  return out.slice(0, 8);
}
