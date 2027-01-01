import assert from "node:assert/strict";
import {
  advanceContactedStep,
  boardUsesContactedSubstages,
  contactedBucket,
  contactedStepFromOutreach,
} from "../../src/lib/contacted-steps";
import {
  assertSubstageForStage,
  leadSchemaCatalog,
  parseLeadSubstageStrict,
} from "../../src/lib/lead-fields";

assert.equal(
  boardUsesContactedSubstages({
    openTrackingAvailable: true,
    openTrackingEnabled: true,
  }),
  true,
);
assert.equal(
  boardUsesContactedSubstages({
    openTrackingAvailable: true,
    openTrackingEnabled: false,
  }),
  false,
);
assert.equal(
  boardUsesContactedSubstages({
    openTrackingAvailable: false,
    openTrackingEnabled: true,
  }),
  false,
);

assert.equal(contactedBucket({ contactedStep: null }), "sent");
assert.equal(contactedBucket({ contactedStep: "opened" }), "opened");

assert.equal(
  contactedStepFromOutreach([
    { status: "sent", sentAt: "2026-12-01", realOpenCount: 0, clickCount: 0, firstClickedAt: null },
  ]),
  "sent",
);
assert.equal(
  contactedStepFromOutreach([
    { status: "sent", sentAt: "2026-12-01", realOpenCount: 1, clickCount: 0, firstClickedAt: null },
  ]),
  "opened",
);
assert.equal(
  contactedStepFromOutreach([
    { status: "sent", sentAt: "2026-12-01", realOpenCount: 0, clickCount: 1, firstClickedAt: "2026-12-02" },
  ]),
  "clicked",
);

assert.equal(advanceContactedStep("sent", "opened"), "opened");
assert.equal(advanceContactedStep("sent", "clicked"), "clicked");
assert.equal(advanceContactedStep("opened", "clicked"), "clicked");
assert.equal(advanceContactedStep("opened", "sent"), null);
assert.equal(advanceContactedStep("clicked", "opened"), null);
assert.equal(advanceContactedStep("clicked", "clicked"), null);
assert.equal(advanceContactedStep(null, "sent"), "sent");

assert.equal(parseLeadSubstageStrict("opened", "contacted"), "opened");
assert.equal(parseLeadSubstageStrict("waiting_on_demo", "in_conversation"), "waiting_on_demo");
assert.throws(() => parseLeadSubstageStrict("opened", "in_conversation"));
assert.throws(() => parseLeadSubstageStrict("onboarding", "contacted"));
assert.doesNotThrow(() => assertSubstageForStage("contacted", "clicked"));
assert.doesNotThrow(() => assertSubstageForStage("in_conversation", "onboarding"));
assert.throws(() => assertSubstageForStage("contacted", "onboarding"));
assert.throws(() => assertSubstageForStage("new", "sent"));

const catalog = leadSchemaCatalog();
assert.ok(catalog.substages.includes("waiting_on_demo"));
assert.ok(catalog.contactedSubstages.includes("sent"));
assert.ok(catalog.contactedSubstages.includes("opened"));
assert.ok(catalog.contactedSubstages.includes("clicked"));
assert.equal(catalog.substagesApplyWhen, "in_conversation");
assert.equal(catalog.contactedSubstagesApplyWhen, "contacted");

console.log("contacted-steps.test.ts ok");
