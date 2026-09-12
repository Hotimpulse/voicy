import { create } from 'zustand';

interface ThumbnailUiStore {
  activeProjectId?: string;
  selectedLayerId?: string;
  selectedLayerIds: string[];
  faceStudioOpen: boolean;
  setActiveProject: (id?: string) => void;
  setSelectedLayer: (id?: string) => void;
  selectLayer: (id: string, additive?: boolean) => void;
  setFaceStudioOpen: (open: boolean) => void;
}

export const useThumbnailUiStore = create<ThumbnailUiStore>((set) => ({
  activeProjectId: undefined,
  selectedLayerId: undefined,
  selectedLayerIds: [],
  faceStudioOpen: false,
  setActiveProject: (activeProjectId) => set({ activeProjectId, selectedLayerId: undefined, selectedLayerIds: [] }),
  setSelectedLayer: (selectedLayerId) =>
    set({ selectedLayerId, selectedLayerIds: selectedLayerId ? [selectedLayerId] : [] }),
  selectLayer: (id, additive = false) =>
    set((state) => {
      const selectedLayerIds = additive
        ? Array.from(new Set([...state.selectedLayerIds, id]))
        : state.selectedLayerIds.includes(id)
          ? state.selectedLayerIds
          : [id];
      return { selectedLayerId: id, selectedLayerIds };
    }),
  setFaceStudioOpen: (faceStudioOpen) => set({ faceStudioOpen }),
}));
