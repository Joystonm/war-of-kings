import { create } from 'zustand';

export type ModalKind = 'howto' | 'settings' | 'credits' | null;
/** Panels shown in the main menu column instead of the main navigation. */
export type MenuPanel = 'solo' | 'lobby' | null;

interface UiStore {
  modal: ModalKind;
  panel: MenuPanel;
  historyOpen: boolean;
  openModal: (modal: Exclude<ModalKind, null>) => void;
  closeModal: () => void;
  openPanel: (panel: Exclude<MenuPanel, null>) => void;
  closePanel: () => void;
  toggleHistory: () => void;
  setHistoryOpen: (open: boolean) => void;
}

export const useUiStore = create<UiStore>()((set) => ({
  modal: null,
  panel: null,
  historyOpen: true,
  openModal: (modal) => set({ modal, panel: null }),
  closeModal: () => set({ modal: null }),
  openPanel: (panel) => set({ panel, modal: null }),
  closePanel: () => set({ panel: null }),
  toggleHistory: () => set((s) => ({ historyOpen: !s.historyOpen })),
  setHistoryOpen: (open) => set({ historyOpen: open }),
}));
