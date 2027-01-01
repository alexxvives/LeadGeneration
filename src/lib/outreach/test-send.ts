/**
 * Settings Test Send: resolve the requested board/profile and fill
 * placeholders with sample values. Never pulls a real prospect.
 */
import { generateDraft } from "@/lib/outreach/draft";
import {
  canonicalTemplateSource,
  profileFromWorkspaceJson,
  resolveSignature,
  type OutreachProfile,
} from "@/lib/sender-profile";
import type { Lead, Run } from "@/lib/types";

export const TEST_SEND_COMPANY = "TEST";
export const TEST_SEND_LOCATION = "Sample City";
export const TEST_SEND_SEGMENT = "sample";
export const TEST_SEND_HOST = "example.test";

export type TestSendBoardRef = {
  id: string;
  outreachProfileId?: string | null;
};

export type TestSendTarget =
  | { ok: true; boardId: string | null; profileId: string }
  | { ok: false; error: string };

/**
 * Resolve the profile Test Send must use.
 * A requested board never falls back to another brand's active profile.
 */
export function resolveTestSendTarget(opts: {
  boards: readonly TestSendBoardRef[];
  knownProfileIds: readonly string[];
  boardId?: string | null;
  profileId?: string | null;
}): TestSendTarget {
  const boardId = opts.boardId?.trim() || "";
  const requestedProfileId = opts.profileId?.trim() || "";
  const known = new Set(opts.knownProfileIds);

  if (boardId) {
    const board = opts.boards.find((b) => b.id === boardId);
    if (!board) {
      return { ok: false, error: "Board not found" };
    }
    const linked = board.outreachProfileId?.trim() || "";
    if (!linked || !known.has(linked)) {
      return {
        ok: false,
        error:
          "This board has no outreach profile yet. Open Settings to finish setup.",
      };
    }
    if (requestedProfileId && requestedProfileId !== linked) {
      return {
        ok: false,
        error: "Test send profile does not match the selected board.",
      };
    }
    return { ok: true, boardId, profileId: linked };
  }

  if (requestedProfileId) {
    if (!known.has(requestedProfileId)) {
      return { ok: false, error: "Outreach profile not found" };
    }
    return { ok: true, boardId: null, profileId: requestedProfileId };
  }

  return {
    ok: false,
    error: "Select a board before sending a test email.",
  };
}

export function testSendLead(workspaceId: string): Lead {
  const now = new Date(0).toISOString();
  return {
    id: "test_preview",
    workspaceId,
    boardId: "test_preview",
    runId: "test_preview",
    company: TEST_SEND_COMPANY,
    website: `https://${TEST_SEND_HOST}`,
    contactName: TEST_SEND_COMPANY,
    emails: [],
    phones: [],
    location: TEST_SEND_LOCATION,
    aboutBlurb: null,
    companyType: TEST_SEND_SEGMENT,
    country: null,
    leadSource: null,
    ownerName: null,
    emailThreadUrl: null,
    lastEmailAt: null,
    lastEmailSummary: null,
    tags: [],
    fitScore: 80,
    fitReasons: [],
    sourceUrl: `https://${TEST_SEND_HOST}`,
    status: "new",
    crmStage: "new",
    contactMethods: [],
    contactedByUserId: null,
    contactedByName: null,
    notes: null,
    followUps: [],
    customFields: {},
    waitingOnUs: false,
    demoDone: false,
    conversationStep: null,
    conversationStepAt: null,
    contactedStep: null,
    createdAt: now,
  };
}

export function testSendRun(workspaceId: string): Run {
  const now = new Date(0).toISOString();
  return {
    id: "test_preview",
    workspaceId,
    boardId: "test_preview",
    niche: TEST_SEND_SEGMENT,
    location: TEST_SEND_LOCATION,
    offerNotes: null,
    senderName: null,
    status: "complete",
    mode: "demo",
    provider: "demo",
    leadCount: 1,
    error: null,
    createdAt: now,
    completedAt: now,
  };
}

export const TEST_SEND_FALLBACK = {
  subject: "HERMES mail — test send",
  body: [
    "This is a test email from your HERMES mail workspace.",
    "",
    "If you received it, sending is configured correctly.",
    "",
    "— HERMES mail",
  ].join("\n"),
};

/** Render the given profile's pitch with TEST placeholders, or the generic fallback. */
export function renderTestPitchForProfile(
  profile: OutreachProfile | null,
  workspaceId: string,
): { subject: string; body: string } {
  if (!profile) return TEST_SEND_FALLBACK;
  const source = canonicalTemplateSource(profile);
  if (!source.pitch.trim()) return TEST_SEND_FALLBACK;
  const lead = testSendLead(workspaceId);
  const run = testSendRun(workspaceId);
  // Use the saved source template, not lead-geography routing — Sample City
  // must not hide a Spanish/French pitch that Settings is editing.
  const draft = generateDraft(lead, run, {
    forceLang: source.lang,
    signOff: resolveSignature(profile),
    offerNotes: source.pitch,
    subjectTemplate: source.subject || undefined,
    aiPersonalize: false,
    staticBody: true,
  });
  if (!draft.body.trim()) return TEST_SEND_FALLBACK;
  return { subject: draft.subject || TEST_SEND_FALLBACK.subject, body: draft.body };
}

export function renderTestPitchFromWorkspaceJson(
  outreachProfilesJson: string | null | undefined,
  profileId: string,
  workspaceId: string,
): { subject: string; body: string } {
  const profile = profileFromWorkspaceJson(outreachProfilesJson, profileId);
  if (!profile || profile.id !== profileId) return TEST_SEND_FALLBACK;
  return renderTestPitchForProfile(profile, workspaceId);
}
