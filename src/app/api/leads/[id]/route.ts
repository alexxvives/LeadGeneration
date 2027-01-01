import { NextResponse } from "next/server";
import { MAX_LEAD_EMAILS } from "@/lib/email/address";
import { z } from "zod";
import { getCtx } from "@/lib/request-context";
import { deleteLead, getLeadWithOutreach, updateLeadCrm } from "@/lib/service";
import { isLeadConflictError } from "@/lib/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Full lead + outreach (board list is card-sized — body/blurb/journal loaded here). */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const ctx = await getCtx();
  const lead = await getLeadWithOutreach(ctx, id);
  if (!lead) return NextResponse.json({ error: "Lead not found" }, { status: 404 });
  return NextResponse.json({ lead });
}

const PatchSchema = z.object({
  crmStage: z
    .enum([
      "new",
      "contacted",
      "in_conversation",
      "closed",
      "not_interested",
    ])
    .optional(),
  contactMethods: z
    .array(
      z.enum([
        "email",
        "phone",
        "contact_form",
        "instagram",
        "whatsapp",
        "organic",
      ]),
    )
    .optional(),
  waitingOnUs: z.boolean().optional(),
  demoDone: z.boolean().optional(),
  conversationStep: z
    .enum([
      "evaluating_pre_demo",
      "waiting_on_demo",
      "evaluating_post_demo",
      "onboarding",
      "unresponsive",
    ])
    .nullable()
    .optional(),
  conversationStepAt: z.string().max(10).nullable().optional(),
  contactedStep: z.enum(["sent", "opened", "clicked"]).nullable().optional(),
  notes: z.string().nullable().optional(),
  companyType: z.string().max(120).nullable().optional(),
  company: z.string().min(1).max(200).optional(),
  website: z.string().max(500).nullable().optional(),
  emails: z.array(z.string().min(3).max(200)).max(MAX_LEAD_EMAILS).optional(),
  phones: z.array(z.string().max(40)).max(5).optional(),
  location: z.string().max(400).nullable().optional(),
  aboutBlurb: z.string().max(2000).nullable().optional(),
  contactName: z.string().max(120).nullable().optional(),
  tags: z.array(z.string().max(40)).max(30).optional(),
  country: z.string().max(80).nullable().optional(),
  leadSource: z
    .enum(["web", "becon", "outreach", "direct_email"])
    .nullable()
    .optional(),
  ownerName: z.enum(["Alex", "Ona"]).nullable().optional(),
  emailThreadUrl: z.string().max(2000).nullable().optional(),
  lastEmailAt: z.string().max(10).nullable().optional(),
  lastEmailSummary: z.string().max(280).nullable().optional(),
  nextAction: z.string().max(500).nullable().optional(),
  nextActionDue: z.string().max(10).nullable().optional(),
  followUps: z
    .array(
      z.object({
        id: z.string(),
        date: z.string(),
        note: z.string(),
        done: z.boolean(),
        kind: z.enum(["follow_up", "note", "email", "phone", "task"]).optional(),
        authorName: z.string().max(120).nullable().optional(),
        authorUserId: z.string().max(80).nullable().optional(),
        createdAt: z.string().max(40).nullable().optional(),
      }),
    )
    .optional(),
  customFields: z.record(z.string(), z.string()).optional(),
  leadTree: z.array(z.string().max(80)).max(200).optional(),
  base: z.record(z.string(), z.unknown()).optional(),
  force: z.boolean().optional(),
});

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = PatchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid patch", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  try {
    const ctx = await getCtx();
    const { base, force, ...patch } = parsed.data;
    const lead = await updateLeadCrm(ctx, id, patch, { base, force });
    if (!lead) return NextResponse.json({ error: "Lead not found" }, { status: 404 });
    return NextResponse.json({ lead });
  } catch (err) {
    if (isLeadConflictError(err)) {
      return NextResponse.json(
        {
          error: err.message,
          conflict: true,
          conflicts: err.conflicts,
          changedBy: err.changedBy,
          lead: err.current,
        },
        { status: 409 },
      );
    }
    if (
      err instanceof Error &&
      /must be|Invalid |only valid|at most|characters or fewer/.test(err.message)
    ) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    throw err;
  }
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  try {
    const ctx = await getCtx();
    const ok = await deleteLead(ctx, id);
    if (!ok) return NextResponse.json({ error: "Lead not found" }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    throw err;
  }
}
