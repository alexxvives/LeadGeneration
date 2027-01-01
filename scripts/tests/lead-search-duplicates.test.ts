/**
 * Ranked lead search + duplicate probes.
 */
import assert from "node:assert/strict";
import { findDuplicateMatches, phoneKey } from "@/lib/lead-duplicates";
import {
  leadMatchesRankedSearch,
  rankLeadSearch,
  scoreLeadSearch,
} from "@/lib/lead-search";

const leads = [
  {
    id: "1",
    company: "Clínica Sol",
    contactName: "María",
    emails: ["hola@clinicasol.es"],
    phones: ["+34 600 111 222"],
    website: "https://www.clinicasol.es",
  },
  {
    id: "2",
    company: "Cedar Dental Studio",
    contactName: "Alex",
    emails: ["front@cedar.example"],
    phones: ["5125550100"],
    website: "https://cedar.example",
  },
  {
    id: "3",
    company: "North Loop Smiles",
    contactName: null,
    emails: [],
    phones: [],
    website: null,
  },
];

assert.equal(leadMatchesRankedSearch(leads[0]!, "clinica"), true);
assert.equal(leadMatchesRankedSearch(leads[0]!, "CLÍNICA"), true);
assert.equal(scoreLeadSearch(leads[0]!, "clinica sol") > scoreLeadSearch(leads[1]!, "clinica sol"), true);
assert.equal(scoreLeadSearch(leads[1]!, "clinica sol"), 0);
assert.equal(rankLeadSearch(leads, "cedar dentl", 5).map((hit) => hit.lead.id).join(","), "2");

const ranked = rankLeadSearch(leads, "cedar dentl", 5);
assert.equal(ranked[0]?.lead.id, "2");

const phoneHits = rankLeadSearch(leads, "600111222", 5);
assert.equal(phoneHits[0]?.lead.id, "1");

const emailHits = rankLeadSearch(leads, "hola@clinicasol.es", 5);
assert.equal(emailHits[0]?.lead.id, "1");

assert.equal(phoneKey("+34 600 111 222"), "600111222");
assert.equal(phoneKey("12"), null);

const dupes = findDuplicateMatches(
  leads.map((l) => ({ ...l, boardId: "board_a" })),
  {
    company: "Clinica Sol",
    emails: ["HOLA@clinicasol.es"],
    phones: ["600-111-222"],
    website: "clinicasol.es",
  },
);
assert.equal(dupes[0]?.id, "1");
assert.ok(dupes[0]?.reasons.includes("email"));
assert.ok(dupes[0]?.reasons.includes("phone"));
assert.ok(dupes[0]?.reasons.includes("website"));
assert.ok(dupes[0]?.reasons.includes("name"));

const near = findDuplicateMatches(
  leads.map((l) => ({ ...l, boardId: "board_a" })),
  { company: "Cedar Dental Studioo" },
);
assert.equal(near[0]?.id, "2");
assert.deepEqual(near[0]?.reasons, ["name"]);

const none = findDuplicateMatches(
  leads.map((l) => ({ ...l, boardId: "board_a" })),
  { company: "Unrelated Bakery" },
);
assert.equal(none.length, 0);

const tenK = Array.from({ length: 10_000 }, (_, i) => ({
  id: `lead_${i}`,
  company: i === 7777 ? "Zafiro Ortodoncia" : `Clinic ${i}`,
  contactName: null,
  emails: [`n${i}@example.test`],
  phones: [],
  website: null,
}));
const started = Date.now();
const big = rankLeadSearch(tenK, "zafiro ortodoncia", 5);
assert.equal(big[0]?.lead.id, "lead_7777");
assert.ok(Date.now() - started < 250, "10k search should stay well under 250ms");

console.log("lead-search-duplicates tests passed");
