import { beforeEach, describe, expect, it } from 'vitest';
import { RADAR_VIEWS_URL, loadRadarViews } from './radarViews';
import { useRadarViewStore } from '../stores/useRadarViewStore';
import type { RadarView } from '../types/radarView';

const view: RadarView = {
  id: 1,
  trigger_time: 1,
  status: 'ready',
  detail: null,
  board: null,
  outcome: null,
  picture: null,
};

function respond(status: number, body: unknown = {}): typeof fetch {
  return (async (url: string) => {
    expect(url).toBe(RADAR_VIEWS_URL);
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
}

beforeEach(() => {
  useRadarViewStore.setState({ enabled: null, views: [] });
});

describe('loadRadarViews', () => {
  it('fills the store from the server', async () => {
    await loadRadarViews(respond(200, { enabled: true, views: [view] }));

    expect(useRadarViewStore.getState()).toMatchObject({ enabled: true, views: [view] });
  });

  it('marks a unit without the radar', async () => {
    await loadRadarViews(respond(404, { enabled: false, views: [] }));

    expect(useRadarViewStore.getState().enabled).toBe(false);
  });

  it('leaves the store alone on a server error', async () => {
    await loadRadarViews(respond(500));

    expect(useRadarViewStore.getState().enabled).toBeNull();
  });

  it('leaves the store alone when offline', async () => {
    const offline = (async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;

    await loadRadarViews(offline);

    expect(useRadarViewStore.getState().enabled).toBeNull();
  });
});
