"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useSearchParams } from "next/navigation";
import { api } from "@/lib/client-api";
import {
  ACTIVE_BOARD_CHANGE_EVENT,
  loadStoredBoardFilter,
} from "@/components/studio/BoardPicker";
import {
  pickSettingsBoard,
  resolveBoardProfileBinding,
} from "@/lib/settings-board";
import {
  createOutreachProfileAsync,
  hydrateOutreachProfilesFromServer,
  loadOutreachProfiles,
  setActiveOutreachProfile,
} from "@/lib/sender-profile";
import type { BoardSummary } from "@/lib/types";

export type SettingsBoardState = {
  ready: boolean;
  boardId: string | null;
  boardName: string | null;
  profileId: string | null;
};

const SettingsBoardContext = createContext<SettingsBoardState>({
  ready: false,
  boardId: null,
  boardName: null,
  profileId: null,
});

export function useSettingsBoard(): SettingsBoardState {
  return useContext(SettingsBoardContext);
}

async function bindBoardProfile(
  board: BoardSummary,
  boards: BoardSummary[],
): Promise<string> {
  await hydrateOutreachProfilesFromServer();
  const store = loadOutreachProfiles();
  const binding = resolveBoardProfileBinding(board, store.profiles, boards);
  if (binding.kind === "linked") {
    setActiveOutreachProfile(binding.profileId);
    return binding.profileId;
  }
  if (binding.kind === "reuse") {
    await api.updateBoard(board.id, { outreachProfileId: binding.profileId });
    setActiveOutreachProfile(binding.profileId);
    return binding.profileId;
  }
  const created = await createOutreachProfileAsync(board.name);
  await api.updateBoard(board.id, { outreachProfileId: created.id });
  setActiveOutreachProfile(created.id);
  return created.id;
}

/**
 * Settings follows the sidebar board. Switching boards rebinds every panel
 * to that board's outreach profile without a page refresh.
 */
export function SettingsBoardScope({ children }: { children: ReactNode }) {
  const searchParams = useSearchParams();
  const urlBoard = searchParams.get("board");
  const [state, setState] = useState<SettingsBoardState>({
    ready: false,
    boardId: null,
    boardName: null,
    profileId: null,
  });
  const gen = useRef(0);

  const sync = useCallback(async () => {
    const seq = ++gen.current;
    try {
      const { boards } = await api.listBoards();
      if (seq !== gen.current) return;
      const requested = urlBoard?.trim() || loadStoredBoardFilter() || null;
      const board = pickSettingsBoard(boards, requested);
      if (!board) {
        setState({
          ready: true,
          boardId: null,
          boardName: null,
          profileId: null,
        });
        return;
      }
      const profileId = await bindBoardProfile(board, boards);
      if (seq !== gen.current) return;
      setState({
        ready: true,
        boardId: board.id,
        boardName: board.name,
        profileId,
      });
    } catch {
      if (seq !== gen.current) return;
      setState((prev) => ({ ...prev, ready: true }));
    }
  }, [urlBoard]);

  useEffect(() => {
    void sync();
  }, [sync]);

  useEffect(() => {
    const onChange = () => {
      void sync();
    };
    window.addEventListener(ACTIVE_BOARD_CHANGE_EVENT, onChange);
    window.addEventListener("storage", onChange);
    return () => {
      window.removeEventListener(ACTIVE_BOARD_CHANGE_EVENT, onChange);
      window.removeEventListener("storage", onChange);
    };
  }, [sync]);

  const value = useMemo(() => state, [state]);
  return (
    <SettingsBoardContext.Provider value={value}>
      {children}
    </SettingsBoardContext.Provider>
  );
}
