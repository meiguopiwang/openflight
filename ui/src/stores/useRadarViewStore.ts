import { create } from 'zustand';
import type { RadarView } from '../types/radarView';

/** As many as the server keeps (`RadarViews.KEEP`). */
export const RADAR_VIEWS_KEPT = 10;

interface RadarViewState {
  /** null until the server answered; false on a unit without the IWR6843. */
  enabled: boolean | null;
  /** Oldest first. */
  views: RadarView[];
  setViews: (enabled: boolean, views: RadarView[]) => void;
  /** A `radar_view` event: replace the view with the same id, or add it. */
  upsertView: (view: RadarView) => void;
}

function ordered(views: RadarView[]): RadarView[] {
  return [...views].sort((a, b) => a.trigger_time - b.trigger_time).slice(-RADAR_VIEWS_KEPT);
}

export const useRadarViewStore = create<RadarViewState>((set) => ({
  enabled: null,
  views: [],
  setViews: (enabled, views) => set({ enabled, views: ordered(views) }),
  upsertView: (view) =>
    set((state) => ({
      // An event proves the server has the radar even if the GET has not answered yet.
      enabled: true,
      views: ordered([...state.views.filter((kept) => kept.id !== view.id), view]),
    })),
}));
