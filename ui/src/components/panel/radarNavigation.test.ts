import { describe, expect, it } from 'vitest';
import { selectRadarView, stepRadarView } from './radarNavigation';
import type { RadarView } from '../../types/radarView';

const view = (id: number): RadarView => ({
  id,
  trigger_time: id,
  status: 'ready',
  detail: null,
  board: null,
  outcome: null,
  picture: null,
});

const views = [view(1), view(2), view(3)];

describe('selectRadarView', () => {
  it('follows the newest by default', () => {
    expect(selectRadarView(views, null)).toEqual({
      view: views[2],
      index: 2,
      canOlder: true,
      canNewer: false,
      following: true,
    });
  });

  it('shows a pinned trigger', () => {
    expect(selectRadarView(views, 2)).toMatchObject({ view: views[1], index: 1, canOlder: true, canNewer: true, following: false });
  });

  it('follows again when the pinned trigger is gone', () => {
    expect(selectRadarView(views, 99)).toMatchObject({ view: views[2], following: true });
  });

  it('is empty without views', () => {
    expect(selectRadarView([], null)).toEqual({ view: null, index: -1, canOlder: false, canNewer: false, following: true });
  });

  it('cannot step either way with one view', () => {
    expect(selectRadarView([view(1)], null)).toMatchObject({ canOlder: false, canNewer: false });
  });
});

describe('stepRadarView', () => {
  it('pins the one before when stepping back from the newest', () => {
    expect(stepRadarView(views, null, -1)).toBe(2);
  });

  it('stops at the oldest', () => {
    expect(stepRadarView(views, 1, -1)).toBe(1);
  });

  it('follows the newest again when stepping onto it', () => {
    expect(stepRadarView(views, 2, 1)).toBeNull();
  });

  it('moves forward between older ones', () => {
    expect(stepRadarView(views, 1, 1)).toBe(2);
  });

  it('stays following when there is nothing to step to', () => {
    expect(stepRadarView([], null, -1)).toBeNull();
    expect(stepRadarView([view(1)], null, -1)).toBeNull();
  });
});
