import { useRadarViewStore } from '../stores/useRadarViewStore';
import type { RadarView } from '../types/radarView';

export const RADAR_VIEWS_URL = '/api/iwr6843/radar-views';

/**
 * Load the kept triggers into the store; live updates then come as
 * `radar_view` socket events. A 404 means this unit has no IWR6843.
 * A network failure leaves the store as it was.
 */
export async function loadRadarViews(fetcher: typeof fetch = fetch): Promise<void> {
  try {
    const response = await fetcher(RADAR_VIEWS_URL);
    if (response.status === 404) {
      useRadarViewStore.getState().setViews(false, []);
      return;
    }
    if (!response.ok) return;
    const body = (await response.json()) as { enabled?: boolean; views?: RadarView[] };
    useRadarViewStore.getState().setViews(body.enabled !== false, body.views ?? []);
  } catch {
    // Offline or the server restarting: the socket brings views when it is back.
  }
}
