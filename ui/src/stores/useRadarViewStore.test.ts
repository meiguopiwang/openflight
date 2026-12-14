import { beforeEach, describe, expect, it } from 'vitest';
import { RADAR_VIEWS_KEPT, useRadarViewStore } from './useRadarViewStore';
import type { RadarView } from '../types/radarView';

function view(id: number, overrides: Partial<RadarView> = {}): RadarView {
  return {
    id,
    trigger_time: id / 1000,
    status: 'recording',
    detail: null,
    board: null,
    outcome: null,
    picture: null,
    ...overrides,
  };
}

beforeEach(() => {
  useRadarViewStore.setState({ enabled: null, views: [] });
});

describe('useRadarViewStore', () => {
  it('starts unknown until the server answers', () => {
    expect(useRadarViewStore.getState().enabled).toBeNull();
  });

  it('keeps the server list oldest first', () => {
    useRadarViewStore.getState().setViews(true, [view(3000), view(1000), view(2000)]);

    expect(useRadarViewStore.getState().views.map((v) => v.id)).toEqual([1000, 2000, 3000]);
    expect(useRadarViewStore.getState().enabled).toBe(true);
  });

  it('records a unit without the radar', () => {
    useRadarViewStore.getState().setViews(false, []);

    expect(useRadarViewStore.getState().enabled).toBe(false);
  });

  it('replaces a view when an update for it arrives', () => {
    useRadarViewStore.getState().setViews(true, [view(1000), view(2000)]);

    useRadarViewStore.getState().upsertView(view(1000, { status: 'ready' }));

    const { views } = useRadarViewStore.getState();
    expect(views.map((v) => [v.id, v.status])).toEqual([
      [1000, 'ready'],
      [2000, 'recording'],
    ]);
  });

  it('adds a new trigger at the end and turns the panel on', () => {
    useRadarViewStore.getState().upsertView(view(5000));

    expect(useRadarViewStore.getState().views.map((v) => v.id)).toEqual([5000]);
    expect(useRadarViewStore.getState().enabled).toBe(true);
  });

  it(`keeps only the newest ${RADAR_VIEWS_KEPT}`, () => {
    for (let i = 1; i <= RADAR_VIEWS_KEPT + 3; i += 1) {
      useRadarViewStore.getState().upsertView(view(i * 1000));
    }

    const ids = useRadarViewStore.getState().views.map((v) => v.id);
    expect(ids).toHaveLength(RADAR_VIEWS_KEPT);
    expect(ids[0]).toBe(4000);
    expect(ids.at(-1)).toBe((RADAR_VIEWS_KEPT + 3) * 1000);
  });
});
