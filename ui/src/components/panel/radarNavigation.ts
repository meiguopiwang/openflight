import type { RadarView } from '../../types/radarView';

/**
 * Which kept trigger the Radar panel shows. `selectedId` null follows the
 * newest, so a new trigger appears on its own; stepping back pins one, and
 * stepping forward onto the newest follows again.
 */
export interface RadarSelection {
  view: RadarView | null;
  index: number;
  canOlder: boolean;
  canNewer: boolean;
  following: boolean;
}

export function selectRadarView(views: RadarView[], selectedId: number | null): RadarSelection {
  const pinned = selectedId === null ? -1 : views.findIndex((view) => view.id === selectedId);
  // A pinned trigger that scrolled out of the kept ten falls back to following.
  const index = pinned >= 0 ? pinned : views.length - 1;
  const following = pinned < 0;
  return {
    view: views[index] ?? null,
    index,
    canOlder: index > 0,
    canNewer: index >= 0 && index < views.length - 1,
    following,
  };
}

/** The selection after one step: -1 older, +1 newer. */
export function stepRadarView(views: RadarView[], selectedId: number | null, step: -1 | 1): number | null {
  const { index } = selectRadarView(views, selectedId);
  const next = Math.min(views.length - 1, Math.max(0, index + step));
  if (next < 0 || next === views.length - 1) return null;
  return views[next].id;
}
