/**
 * Signature UTM rewrite, automatic-open heuristic, interest filter, deliverability.
 */
import assert from "node:assert/strict";
import {
  applySignatureUtmToBody,
  applySignatureUtmToHtml,
  boardCampaignSlug,
  signatureUtmHref,
} from "@/lib/outreach/signature-utm";
import { classifyOpen, isAppleProxyIp } from "@/lib/email/open-heuristic";
import { applyInterestFilter } from "@/lib/outreach/interest";
import { computeDeliverabilityStats } from "@/lib/outreach/deliverability";
import { toEmailHtmlDocument } from "@/lib/outreach/rich-text";
import type { LeadWithOutreach, Outreach } from "@/lib/types";

assert.equal(boardCampaignSlug("Relify", "board_x"), "relify");
assert.equal(boardCampaignSlug("!!!", "board_x"), "board_x");

const href = signatureUtmHref({
  websiteUrl: "https://www.itsrelify.com",
  campaign: "relify",
  leadId: "lead_1",
});
assert.ok(href);
assert.match(href!, /utm_source=hermes/);
assert.match(href!, /utm_medium=email/);
assert.match(href!, /utm_campaign=relify/);
assert.match(href!, /utm_content=lead_1/);

const html = toEmailHtmlDocument(
  "<b>Alexandre Vives</b><br>www.itsrelify.com",
);
const linked = applySignatureUtmToHtml(html, {
  websiteUrl: "https://www.itsrelify.com",
  campaign: "relify",
  leadId: "lead_1",
});
assert.match(linked, />www\.itsrelify\.com<\/a>/);
assert.match(linked, /utm_content=lead_1/);
assert.equal(
  applySignatureUtmToBody("Alexandre\nwww.itsrelify.com", {
    websiteUrl: "https://www.itsrelify.com",
    campaign: "relify",
    leadId: "lead_1",
  }),
  "Alexandre\nwww.itsrelify.com",
);

assert.equal(isAppleProxyIp("17.58.1.2"), true);
assert.equal(isAppleProxyIp("8.8.8.8"), false);
assert.equal(
  classifyOpen({
    userAgent: "Mozilla/5.0 (via GoogleImageProxy)",
    openedAt: "2026-12-21T10:00:00.000Z",
    deliveredAt: "2026-12-21T08:00:00.000Z",
  }).reason,
  "google_image_proxy",
);
assert.equal(
  classifyOpen({
    ip: "17.1.2.3",
    openedAt: "2026-12-21T10:00:00.000Z",
    deliveredAt: "2026-12-21T08:00:00.000Z",
  }).reason,
  "apple_mpp",
);
assert.equal(
  classifyOpen({
    openedAt: "2026-12-21T08:00:05.000Z",
    deliveredAt: "2026-12-21T08:00:00.000Z",
  }).reason,
  "prefetch",
);
assert.equal(
  classifyOpen({
    openedAt: "2026-12-21T10:00:00.000Z",
    deliveredAt: "2026-12-21T08:00:00.000Z",
  }).automatic,
  false,
);

function outreach(partial: Partial<Outreach> & Pick<Outreach, "id">): Outreach {
  return {
    workspaceId: "ws",
    leadId: partial.id,
    runId: "run",
    toEmail: "a@example.com",
    subject: "Hi",
    body: "Body",
    status: "sent",
    deliveryStatus: "delivered",
    sentAt: "2026-12-21T00:00:00.000Z",
    error: null,
    createdAt: "2026-12-21T00:00:00.000Z",
    updatedAt: "2026-12-21T00:00:00.000Z",
    openCount: 0,
    realOpenCount: 0,
    clickCount: 0,
    ...partial,
  };
}

function lead(
  id: string,
  o: Partial<Outreach>,
): LeadWithOutreach {
  return {
    id,
    company: id,
    outreach: outreach({ id, ...o }),
  } as LeadWithOutreach;
}

const filtered = applyInterestFilter(
  [
    lead("a", { openCount: 3, realOpenCount: 0, clickCount: 0 }),
    lead("b", { openCount: 2, realOpenCount: 2, clickCount: 1 }),
    lead("c", { openCount: 1, realOpenCount: 1, clickCount: 0 }),
  ],
  { minOpens: 2, realOpensOnly: true, sort: "opens" },
);
assert.deepEqual(
  filtered.map((l) => l.id),
  ["b"],
);

const delivery = computeDeliverabilityStats([
  outreach({ id: "d1", deliveryStatus: "delivered" }),
  outreach({ id: "d2", deliveryStatus: "bounced", bounceReason: "550" }),
  outreach({ id: "d3", deliveryStatus: "deferred" }),
  outreach({
    id: "d4",
    deliveryStatus: "delivered",
    complainedAt: "2026-12-22T00:00:00.000Z",
  }),
]);
assert.equal(delivery.sent, 4);
assert.equal(delivery.delivered, 2);
assert.equal(delivery.bounced, 1);
assert.equal(delivery.deferred, 1);
assert.equal(delivery.complained, 1);
assert.equal(delivery.deliveryRate, 0.5);

console.log("utm-interest-deliverability tests passed");
