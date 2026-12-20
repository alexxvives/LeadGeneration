/**
 * Settings is 1:1 with the sidebar board. Outreach profiles stay in the
 * workspace JSON; this module only decides which board/profile Settings edits.
 */

export type SettingsBoardRef = {
  id: string;
  name: string;
  outreachProfileId?: string | null;
};

export type SettingsProfileRef = {
  id: string;
  name: string;
};

/** Prefer the requested board, else the first board in the workspace. */
export function pickSettingsBoard<T extends { id: string }>(
  boards: readonly T[],
  requestedId: string | null | undefined,
): T | null {
  const id = requestedId?.trim() || "";
  if (id) {
    const hit = boards.find((b) => b.id === id);
    if (hit) return hit;
  }
  return boards[0] ?? null;
}

/**
 * Which outreach profile Settings should edit for this board.
 * Linked ids win. Otherwise reuse an unused profile with the same name so
 * existing LUMIA / AKADEMO / Relify copy is not orphaned. Create only when
 * nothing matches.
 */
export function resolveBoardProfileBinding(
  board: SettingsBoardRef,
  profiles: readonly SettingsProfileRef[],
  boards: readonly SettingsBoardRef[],
):
  | { kind: "linked"; profileId: string }
  | { kind: "reuse"; profileId: string }
  | { kind: "create" } {
  const linked = board.outreachProfileId?.trim() || "";
  if (linked && profiles.some((p) => p.id === linked)) {
    return { kind: "linked", profileId: linked };
  }
  const boardName = board.name.trim().toLowerCase();
  if (boardName) {
    const unused = profiles.find((p) => {
      if (p.name.trim().toLowerCase() !== boardName) return false;
      return !boards.some(
        (other) =>
          other.id !== board.id &&
          (other.outreachProfileId?.trim() || "") === p.id,
      );
    });
    if (unused) return { kind: "reuse", profileId: unused.id };
  }
  return { kind: "create" };
}
