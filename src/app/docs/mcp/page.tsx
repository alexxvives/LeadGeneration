import type { ReactNode } from "react";
import Link from "next/link";
import { MarketingShell } from "@/components/MarketingShell";

export const metadata = {
  title: "MCP — HERMES mail",
  description: "Hermes MCP agent guide: connection, scopes, send rules, and daily flow.",
};

const ENDPOINT = "https://leadgeneration.alexxvives.workers.dev/api/mcp";

const SCOPES: { scope: string; tools: string }[] = [
  {
    scope: "leads:read",
    tools:
      "get_lead_schema, list_leads, find_duplicate_leads, get_lead, list_outreach_queue, list_due_followups, list_tasks, list_conversations, get_conversation",
  },
  {
    scope: "leads:write",
    tools:
      "create_lead, bulk_create_leads, update_lead, bulk_update_leads, delete_lead",
  },
  {
    scope: "boards:read",
    tools:
      "list_boards, get_board, get_outreach_profile, list_runs, list_mailboxes",
  },
  {
    scope: "boards:write",
    tools: "create_board, update_board (legacy stand-in: leads:write)",
  },
  { scope: "enrich:run", tools: "find_emails" },
  { scope: "metrics:read", tools: "get_board_metrics" },
  {
    scope: "outreach:write",
    tools:
      "update_outreach_profile, save_lead_draft, draft_lead_outreach (legacy stand-in: leads:write)",
  },
  {
    scope: "tasks:write",
    tools: "create_task, update_task (legacy stand-in: leads:write)",
  },
  { scope: "email:send", tools: "send_lead_email, send_test_email" },
];

function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-24 border-t border-white/10 py-8">
      <h2 className="font-display text-2xl font-semibold tracking-tight text-mist-100">
        {title}
      </h2>
      <div className="mt-4 space-y-3 text-sm leading-relaxed text-mist-200 sm:text-base">
        {children}
      </div>
    </section>
  );
}

function Code({ children }: { children: string }) {
  return (
    <pre className="overflow-x-auto rounded-xl border border-stroke bg-ink-950/60 p-4 text-xs leading-relaxed text-mist-100 sm:text-sm">
      <code>{children}</code>
    </pre>
  );
}

export default function McpDocsPage() {
  return (
    <MarketingShell footerTagline="One lead. One send.">
      <article className="mx-auto max-w-3xl px-5 pb-24 pt-8 sm:px-8">
        <h1 className="font-display text-4xl font-semibold tracking-tight text-mist-100 sm:text-5xl">
          MCP
        </h1>

        <nav
          aria-label="On this page"
          className="mt-6 flex flex-nowrap gap-2 overflow-x-auto pb-1 text-xs text-mist-300 [scrollbar-width:none]"
        >
          {[
            ["#rule", "Rule"],
            ["#connect", "Connect"],
            ["#scopes", "Scopes"],
            ["#send", "Send"],
            ["#locks", "Locks"],
            ["#limits", "Limits"],
            ["#schema", "Schema"],
            ["#errors", "Errors"],
            ["#pages", "Paging"],
            ["#recipes", "Recipes"],
          ].map(([href, label]) => (
            <a
              key={href}
              href={href}
              className="inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-full border border-stroke px-3 py-1 hover:text-mist-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-aurora-400/70"
            >
              {label}
            </a>
          ))}
        </nav>

        <Section id="rule" title="Run outreach over MCP">
          <p>
            Agents must run the whole outreach flow over MCP, never through the
            browser UI. Tool calls cost far less than clicking the studio, and
            they reuse the same send pipeline.
          </p>
          <p>
            Daily flow: <code>list_due_followups</code> first (due follow-ups
            reserve daily cap slots), then <code>list_outreach_queue</code> →{" "}
            <code>get_lead</code> + <code>find_duplicate_leads</code> →{" "}
            <code>save_lead_draft</code> → <code>send_lead_email</code> →{" "}
            <code>get_board_metrics</code>. There is no send-all tool.
          </p>
        </Section>

        <Section id="connect" title="Connect">
          <p>
            Streamable HTTP, stateless. POST JSON-RPC. GET and DELETE return
            405. No SSE and no <code>Mcp-Session-Id</code>.
          </p>
          <p>
            Endpoint:{" "}
            <code className="break-all text-mist-100">{ENDPOINT}</code>
          </p>
          <p>
            Header: <code>Authorization: Bearer hm_…</code>
          </p>
          <p>
            Send a non-default <code>User-Agent</code>, for example{" "}
            <code>HermesAgent/1.0</code>. Python urllib&apos;s default
            User-Agent gets Cloudflare HTTP 403, body{" "}
            <code>error code: 1010</code>. Default curl reached the app in a
            2027-01-01 check; still set a custom User-Agent.
          </p>
          <Code>{`curl -sS ${ENDPOINT} \\
  -H "Authorization: Bearer hm_YOUR_TOKEN_HERE" \\
  -H "Content-Type: application/json" \\
  -H "Accept: application/json" \\
  -H "User-Agent: HermesAgent/1.0" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_boards","arguments":{}}}'`}</Code>
          <Code>{`import json, urllib.request

URL = "${ENDPOINT}"
TOKEN = "hm_YOUR_TOKEN_HERE"  # placeholder

req = urllib.request.Request(
    URL,
    data=json.dumps({
        "jsonrpc": "2.0", "id": 1, "method": "tools/call",
        "params": {"name": "list_boards", "arguments": {}},
    }).encode(),
    method="POST",
    headers={
        "Authorization": f"Bearer {TOKEN}",
        "Content-Type": "application/json",
        "User-Agent": "HermesAgent/1.0",
    },
)
print(json.load(urllib.request.urlopen(req)))`}</Code>
        </Section>

        <Section id="scopes" title="Scopes">
          <p>
            Create a token in Settings → MCP. The secret is shown once. Keys
            are workspace-scoped. MCP never hops to a shared-board tenant.
            Any signed-in session on that workspace can mint a key; the API
            does not check an owner role. <code>email:send</code> is an
            opt-in checkbox, unchecked by default, and is never implied by
            another scope.
          </p>
          <div className="overflow-x-auto rounded-xl border border-stroke">
            <table className="w-full min-w-[36rem] text-left text-sm">
              <thead className="bg-ink-900/80 text-mist-300">
                <tr>
                  <th className="px-3 py-2 font-medium">Scope</th>
                  <th className="px-3 py-2 font-medium">Tools</th>
                </tr>
              </thead>
              <tbody>
                {SCOPES.map((row) => (
                  <tr key={row.scope} className="border-t border-white/10">
                    <td className="whitespace-nowrap px-3 py-2 align-top font-medium text-aurora-300">
                      {row.scope}
                    </td>
                    <td className="px-3 py-2 text-mist-200">{row.tools}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        <Section id="send" title="send_lead_email">
          <p>
            Requires <code>email:send</code>. Uses the saved draft unless
            subject or body are passed. If the current outreach row is
            already <code>sent</code> and <code>force</code> is not true, the
            tool returns <code>Already sent</code>.
          </p>
          <p>
            <code>force: true</code> lets Hermes insert a new draft after a
            prior send. It does not skip email verify, daily cap, or rate
            limit. The studio &quot;send anyway&quot; verify override is not
            on MCP. There is no client idempotency key. A retry after success
            returns <code>Already sent</code>, not the first success payload.{" "}
            <code>uncertain</code> sends are never auto-retried.
          </p>
          <p>
            A successful send sets outreach to sent, moves a{" "}
            <code>new</code> lead to <code>contacted</code>, writes{" "}
            <code>lastEmailAt</code> / summary / thread URL, appends a
            journal line, and may enqueue one follow-up draft.
          </p>
          <p>
            <code>send_test_email</code> sends the board pitch as TEST to one
            address. It also needs <code>email:send</code> and does not
            change a lead.
          </p>
        </Section>

        <Section id="locks" title="Concurrency">
          <p>
            The board lock is a short bulk lock for import, Find leads, and
            bulk delete. Single-lead edits are not lock-bound.
          </p>
          <p>
            MCP <code>update_lead</code>, drafts, and sends do not check that
            lock and do not see a live studio session. MCP user id is{" "}
            <code>apikey_…</code>, so it never matches a human lock holder.{" "}
            <code>create_lead</code> and <code>bulk_create_leads</code> take
            the import lock and fail if another user is importing, searching,
            or bulk-deleting.
          </p>
          <p>
            If two people share one login, they share the workspace and its
            MCP keys. MCP will not wait for whoever has the studio open.
          </p>
        </Section>

        <Section id="limits" title="Daily limits">
          <p>
            Sends are capped at 30 per minute by default
            (<code>SEND_RATE_PER_MINUTE</code>). Pace calls about 2 seconds
            apart. Mailbox pools add per-mailbox daily caps.
          </p>
          <p>
            Board <code>daily_send_cap</code> defaults to 10 and is enforced
            only while board follow-ups are on. Follow-ups reserve slots.
            The day resets at midnight Europe/Madrid.
          </p>
          <p>
            <code>get_board_metrics.sentToday</code> and{" "}
            <code>dailyCap</code> are mailbox-pool totals, not the board
            cap counter. A board with no pool reports 0. Read{" "}
            <code>dailySendCap</code> from <code>get_board</code>.
          </p>
        </Section>

        <Section id="schema" title="Lead fields">
          <p>
            Call <code>get_lead_schema</code>. Stages: new, contacted,
            in_conversation, closed, not_interested. Contacted substages:
            sent, opened, clicked. Conversation substages:
            evaluating_pre_demo, waiting_on_demo, evaluating_post_demo,
            onboarding, unresponsive. Dates are YYYY-MM-DD. Owners are Alex
            or Ona.
          </p>
          <p>
            MCP notes are stored with an <code>AI:</code> prefix and author{" "}
            <code>AI (&lt;token name&gt;)</code>.
          </p>
          <Code>{`{
  "name": "update_lead",
  "arguments": {
    "lead_id": "lead_xxx",
    "stage": "in_conversation",
    "substage": "waiting_on_demo",
    "add_tags": ["priority"],
    "remove_tags": ["cold"],
    "next_action": "Send the demo recap",
    "next_action_due": "2027-01-08",
    "email_thread_url": "https://mail.example.com/thread/abc",
    "contact_methods": ["email", "phone"],
    "notes": "Replied asking for Tuesday slots."
  }
}`}</Code>
        </Section>

        <Section id="errors" title="Errors and retries">
          <p>
            HTTP 401 means a missing or invalid key. Scope and validation
            failures are tool errors on HTTP 200 with{" "}
            <code>isError: true</code>, for example{" "}
            <code>API key missing required scope: email:send</code>.
          </p>
          <p>
            Retry 5xx, rate-limit tool errors, and bulk-lock tool errors.
            Do not retry auth, scope, validation, <code>Already sent</code>,
            or <code>uncertain</code>. After a send timeout, call{" "}
            <code>get_lead</code> before sending again. Hermes MCP does not
            emit HTTP 429 today; rate limit is a tool error.
          </p>
        </Section>

        <Section id="pages" title="Large boards">
          <p>
            <code>list_leads</code> defaults to 50 rows, max 200. Use{" "}
            <code>limit</code> and <code>offset</code>. Always pass{" "}
            <code>board_id</code> on a board with thousands of leads.
            Filters include <code>min_opens</code>, <code>min_clicks</code>,{" "}
            <code>real_opens_only</code>, and <code>sort</code>. Search is
            ranked across company, contact, email, phone, and website.
          </p>
          <p>
            <code>list_outreach_queue</code> is first-touch only. Due
            follow-ups are <code>list_due_followups</code>.
          </p>
        </Section>

        <Section id="recipes" title="Cheap recipes">
          <p>
            <strong className="text-mist-100">Daily batch.</strong>{" "}
            list_due_followups, send those, then list_outreach_queue. For
            each lead: get_lead, find_duplicate_leads, save_lead_draft,
            send_lead_email. Stop on cap or rate-limit errors.
          </p>
          <p>
            <strong className="text-mist-100">Inbox upkeep.</strong>{" "}
            list_conversations, then update_lead with stage, notes,
            next_action, and email_thread_url.
          </p>
          <p>
            <strong className="text-mist-100">Dedupe sweep.</strong> Page
            list_leads and call find_duplicate_leads. That tool never merges
            or deletes.
          </p>
          <p>
            <strong className="text-mist-100">Follow-up run.</strong>{" "}
            list_due_followups, get_lead, send_lead_email. Follow-ups share
            the daily cap.
          </p>
          <p className="text-mist-400">
            Full source: <code>docs/mcp.md</code> in the repo.{" "}
            <Link href="/how-it-works" className="text-aurora-300 hover:underline">
              How it works
            </Link>
          </p>
        </Section>
      </article>
    </MarketingShell>
  );
}
