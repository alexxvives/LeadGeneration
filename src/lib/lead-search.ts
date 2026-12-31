/**
 * Accent-insensitive lead search with light typo tolerance.
 * Ranked for ~10k rows: fold once, exact/prefix first, then token/fuzzy.
 */

export interface LeadSearchFields {
  id: string;
  company: string;
  contactName?: string | null;
  emails?: string[] | null;
  phones?: string[] | null;
  website?: string | null;
}

export interface LeadSearchHit<T extends LeadSearchFields = LeadSearchFields> {
  lead: T;
  score: number;
}

export function foldSearchText(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .trim();
}

export function phoneDigits(raw: string | null | undefined): string {
  return (raw ?? "").replace(/\D+/g, "");
}

function tokensOf(folded: string): string[] {
  return folded.split(/[^a-z0-9@.+]+/).filter((t) => t.length > 0);
}

/** Bounded Levenshtein. Returns max+1 when the strings are farther apart. */
export function editDistance(a: string, b: string, max: number): number {
  if (a === b) return 0;
  if (!a.length) return b.length > max ? max + 1 : b.length;
  if (!b.length) return a.length > max ? max + 1 : a.length;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    let rowMin = curr[0]!;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= b.length; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      const next = Math.min(
        (prev[j] ?? 0) + 1,
        (curr[j - 1] ?? 0) + 1,
        (prev[j - 1] ?? 0) + cost,
      );
      curr[j] = next;
      if (next < rowMin) rowMin = next;
    }
    if (rowMin > max) return max + 1;
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j]!;
  }
  return prev[b.length] ?? max + 1;
}

function fuzzyLimit(token: string): number {
  if (token.length <= 3) return 0;
  if (token.length <= 6) return 1;
  return 2;
}

function fieldScore(hay: string, query: string, queryTokens: string[]): number {
  if (!hay) return 0;
  if (hay === query) return 100;
  if (hay.startsWith(query)) return 86;
  if (hay.includes(query)) return 72;
  const hayTokens = tokensOf(hay);
  let matched = 0;
  let fuzzy = 0;
  for (const qt of queryTokens) {
    if (hayTokens.some((ht) => ht === qt || ht.startsWith(qt) || ht.includes(qt))) {
      matched += 1;
      continue;
    }
    const limit = fuzzyLimit(qt);
    if (
      limit > 0 &&
      hayTokens.some((ht) => editDistance(ht, qt, limit) <= limit)
    ) {
      fuzzy += 1;
      continue;
    }
    return 0;
  }
  if (matched + fuzzy < queryTokens.length) return 0;
  return 48 + matched * 6 - fuzzy * 8;
}

export function scoreLeadSearch(lead: LeadSearchFields, rawQuery: string): number {
  const query = foldSearchText(rawQuery);
  if (!query) return 0;
  const queryTokens = tokensOf(query);
  if (queryTokens.length === 0) return 0;
  const qDigits = phoneDigits(rawQuery);

  const company = foldSearchText(lead.company ?? "");
  const contact = foldSearchText(lead.contactName ?? "");
  const website = foldSearchText(lead.website ?? "");
  const emails = (lead.emails ?? []).map((e) => foldSearchText(e));
  const phones = (lead.phones ?? []).map((p) => phoneDigits(p));

  let best = 0;
  const consider = (score: number, boost: number) => {
    if (score > 0) best = Math.max(best, score + boost);
  };
  consider(fieldScore(company, query, queryTokens), 8);
  consider(fieldScore(contact, query, queryTokens), 4);
  for (const email of emails) {
    consider(fieldScore(email, query, queryTokens), 6);
  }
  consider(fieldScore(website, query, queryTokens), 3);
  if (qDigits.length >= 3) {
    for (const phone of phones) {
      if (!phone) continue;
      if (phone === qDigits) best = Math.max(best, 98);
      else if (phone.includes(qDigits) || qDigits.includes(phone)) {
        best = Math.max(best, 80);
      }
    }
  }
  return best;
}

export function rankLeadSearch<T extends LeadSearchFields>(
  leads: T[],
  rawQuery: string,
  limit = 20,
): LeadSearchHit<T>[] {
  const q = rawQuery.trim();
  if (!q) return [];
  const hits: LeadSearchHit<T>[] = [];
  for (const lead of leads) {
    const score = scoreLeadSearch(lead, q);
    if (score <= 0) continue;
    hits.push({ lead, score });
  }
  hits.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.lead.company.localeCompare(b.lead.company, undefined, {
      sensitivity: "base",
    });
  });
  return hits.slice(0, limit);
}

export function leadMatchesRankedSearch(
  lead: LeadSearchFields,
  rawQuery: string,
): boolean {
  if (!rawQuery.trim()) return true;
  return scoreLeadSearch(lead, rawQuery) > 0;
}
