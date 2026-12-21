// Headless smoke test of the core HERMES mail flow against a running dev server.
// Usage: start `npm run dev` in one terminal, then `npm run smoke` in another.
// Exercises: create run → draft → send, plus key guardrails.

const BASE = process.env.SMOKE_BASE_URL || "http://localhost:3000";
// When auth is enforced (production-like), the smoke test authenticates via a
// shared header instead of a session. Set SMOKE_API_KEY to match the server's.
const SMOKE_API_KEY = process.env.SMOKE_API_KEY || "";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
  if (cond) {
    passed++;
    console.log(`  \u2713 ${name}`);
  } else {
    failed++;
    console.error(`  \u2717 ${name} ${detail}`);
  }
}

async function json(path, init) {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(SMOKE_API_KEY ? { "x-smoke-key": SMOKE_API_KEY } : {}),
      ...(init?.headers || {}),
    },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

async function main() {
  console.log(`Smoke testing ${BASE}\n`);

  console.log("1. Create + run a search");
  const boards = await json("/api/boards");
  const boardId = boards.body.boards?.[0]?.id;
  const run = await json("/api/runs", {
    method: "POST",
    body: JSON.stringify({
      niche: `smoke-test roofers ${Date.now()}`,
      location: "Denver, CO",
      offerNotes: "We build lead-capture landing pages.",
      demo: true,
      boardId,
    }),
  });
  check("run created (201)", run.status === 201, `got ${run.status}`);
  check("run completed", run.body.run?.status === "complete");
  check("leads discovered", (run.body.run?.leadCount ?? 0) > 0);

  console.log("2. Fetch the board");
  const board = await json("/api/board");
  check("board returns leads", board.body.leads?.length > 0);
  check("capabilities present", typeof board.body.capabilities?.canSendEmail === "boolean");

  const lead = board.body.leads.find((l) => l.emails.length > 0) || board.body.leads[0];
  check("found a lead", !!lead);

  // Seed/demo addresses use example.com, which send hygiene rejects.
  const sendable = "hello@cedar-dental.mail";
  const patched = await json(`/api/leads/${lead.id}`, {
    method: "PATCH",
    body: JSON.stringify({ emails: [sendable] }),
  });
  check("lead email is sendable", patched.status === 200, `got ${patched.status}`);

  console.log("3. Draft outreach");
  const draft = await json("/api/outreach", {
    method: "POST",
    body: JSON.stringify({ leadId: lead.id }),
  });
  check("draft created", draft.status === 201 && draft.body.outreach?.status === "draft", JSON.stringify(draft.body));
  const outreachId = draft.body.outreach?.id;
  if (!outreachId) {
    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(1);
  }
  await json(`/api/outreach/${outreachId}`, {
    method: "PATCH",
    body: JSON.stringify({ toEmail: sendable }),
  });

  console.log("4. Send from draft");
  const send = await json("/api/send", {
    method: "POST",
    body: JSON.stringify({ outreachId, skipVerify: true }),
  });
  check("send ok", send.body.ok === true, JSON.stringify(send.body));

  console.log("5. Guardrail: cannot send twice");
  const again = await json("/api/send", {
    method: "POST",
    body: JSON.stringify({ outreachId, skipVerify: true }),
  });
  check("second send blocked (409)", again.status === 409, `got ${again.status}`);

  console.log("6. Guardrail: contact-form automation off by default");
  const cf = await json("/api/contact-form", {
    method: "POST",
    body: JSON.stringify({ url: "https://example.com", message: "hi" }),
  });
  check("contact-form disabled (403)", cf.status === 403, `got ${cf.status}`);

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("Smoke test crashed:", err.message);
  console.error("Is the dev server running? Start it with `npm run dev`.");
  process.exit(1);
});
