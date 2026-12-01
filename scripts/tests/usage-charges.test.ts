/**
 * Monthly usage-charge calendar entries for variable-plan leads.
 * Run: npx esbuild scripts/tests/usage-charges.test.ts --bundle --platform=node --format=esm \
 *   --tsconfig=tsconfig.json --external:node:* --outfile=/tmp/uc.mjs && node /tmp/uc.mjs
 */
import assert from "node:assert/strict";
import {
  calendarEventsFromUsageCharges,
  firstUsageChargeDate,
  isUsageChargeEventId,
  isVariablePlan,
  toggleUsageChargeDone,
  usageChargeDates,
  usageChargeEventId,
  usageChargeTitle,
  USAGE_CHARGE_DONE_FIELD,
} from "@/lib/usage-charges";
import type { UsageChargeLead } from "@/lib/usage-charges";

function test(name: string, fn: () => void) {
  fn();
  console.log("PASS", name);
}

test("first charge is the 1st of the month after activation", () => {
  assert.equal(firstUsageChargeDate("2026-11-26"), "2026-12-01");
  assert.equal(firstUsageChargeDate("2026-11-01"), "2026-12-01");
  assert.equal(firstUsageChargeDate("2026-12-01"), "2027-01-01");
  assert.equal(firstUsageChargeDate("2026-12-31"), "2027-01-01");
  assert.equal(firstUsageChargeDate("not-a-date"), null);
});

test("En prive Coiffure: 1 Dec 2026 and 1 Jan 2027 on a 12-month window", () => {
  const dates = usageChargeDates("2026-11-26", "2026-12-01", 12);
  assert.equal(dates[0], "2026-12-01");
  assert.equal(dates[1], "2027-01-01");
  assert.equal(dates[dates.length - 1], "2027-11-01");
  assert.equal(dates.length, 12);
});

test("window rolls forward and never starts before the first charge", () => {
  assert.deepEqual(usageChargeDates("2026-11-26", "2027-02-15", 3), [
    "2027-02-01",
    "2027-03-01",
    "2027-04-01",
  ]);
  assert.deepEqual(usageChargeDates("2026-11-26", "2026-11-26", 2), [
    "2026-12-01",
    "2027-01-01",
  ]);
});

test("plan_var detection covers all purchase-tree prefixes", () => {
  assert.equal(isVariablePlan(["no_trial", "d_plan_var"]), true);
  assert.equal(isVariablePlan(["trial", "n_buy", "np_plan_var"]), true);
  assert.equal(isVariablePlan(["trial", "u_buy", "up_plan_var"]), true);
  assert.equal(isVariablePlan(["no_trial", "d_plan_fix"]), false);
  assert.equal(isVariablePlan([]), false);
});

const enPrive = {
  id: "lead_755552c0cf73476ab140",
  company: "En prive Coiffure",
  customFields: { __activation_date: "2026-11-26" },
  leadTree: [
    "c_contact",
    "c_demo",
    "c_post_demo",
    "c_interest",
    "c_contract_info",
    "no_trial",
    "d_plan_var",
    "d_contract",
    "d_paid",
    "d_sepa",
    "d_ship",
    "d_activate",
    "d_creds",
  ],
} as UsageChargeLead;

test("calendar events for En prive include 1 Dec 2026 and 1 Jan 2027", () => {
  const events = calendarEventsFromUsageCharges([enPrive], "2026-12-01");
  const byDate = new Map(events.map((e) => [e.date, e]));
  const dec = byDate.get("2026-12-01");
  const jan = byDate.get("2027-01-01");
  assert.ok(dec, "missing 1 Dec 2026");
  assert.ok(jan, "missing 1 Jan 2027");
  assert.equal(dec!.note, "Cobrar uso: En prive Coiffure (plan variable)");
  assert.equal(jan!.note, usageChargeTitle("En prive Coiffure"));
  assert.equal(dec!.kind, "task");
  assert.equal(dec!.highlight, true);
  assert.equal(dec!.done, false);
  assert.equal(dec!.leadId, "lead_755552c0cf73476ab140");
  assert.equal(dec!.id, usageChargeEventId("lead_755552c0cf73476ab140", "2026-12-01"));
  assert.equal(events.length, 12);
  // Fixed-plan or no activation → no events
  assert.equal(
    calendarEventsFromUsageCharges(
      [{ ...enPrive, leadTree: ["no_trial", "d_plan_fix"] }],
      "2026-12-01",
    ).length,
    0,
  );
  assert.equal(
    calendarEventsFromUsageCharges(
      [{ ...enPrive, customFields: {} }],
      "2026-12-01",
    ).length,
    0,
  );
});

test("completion is stored in custom fields and reflected on the event", () => {
  const patched = toggleUsageChargeDone(enPrive.customFields, "2026-12-01", true);
  assert.equal(patched.__activation_date, "2026-11-26");
  assert.equal(patched[USAGE_CHARGE_DONE_FIELD], '["2026-12-01"]');
  const events = calendarEventsFromUsageCharges(
    [{ ...enPrive, customFields: patched }],
    "2026-12-01",
  );
  const dec = events.find((e) => e.date === "2026-12-01")!;
  const jan = events.find((e) => e.date === "2027-01-01")!;
  assert.equal(dec.done, true);
  assert.equal(jan.done, false);
  assert.equal(isUsageChargeEventId(dec.id), true);
  const reopened = toggleUsageChargeDone(patched, "2026-12-01", false);
  assert.equal(reopened[USAGE_CHARGE_DONE_FIELD], undefined);
  assert.equal(reopened.__activation_date, "2026-11-26");
});
