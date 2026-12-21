/** Deterministic brand-dot colors so a board is recognizable at a glance. */
const BOARD_DOTS = [
  "#4F46E5",
  "#0F766E",
  "#B45309",
  "#BE123C",
  "#0369A1",
  "#7C3AED",
  "#047857",
  "#C2410C",
] as const;

export function boardDotColor(boardId: string, boardName?: string): string {
  const key = `${boardId}:${boardName ?? ""}`;
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  return BOARD_DOTS[hash % BOARD_DOTS.length]!;
}
