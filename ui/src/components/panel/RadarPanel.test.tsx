import { afterEach, describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { RadarPanel } from './RadarPanel';
import { setActiveLocale } from '../../i18n';
import type { RadarPicture, RadarView } from '../../types/radarView';

const picture: RadarPicture = {
  bin0: 20,
  bin_width_m: 0.046875,
  times_ms: [0, 2],
  mti_db: [[1, 2], [3, null]],
  tee_m: 1.92,
  freeze_ms: 2,
  fire_ms: 0,
  impact_ms: null,
  club: [],
  ball: [],
  ball_dropped: [],
  targets: [],
  replay: { ball_points: 0, launch_why: 'none', launch_deg: null },
  replay_error: null,
};

function view(id: number, overrides: Partial<RadarView> = {}): RadarView {
  return {
    id,
    trigger_time: id,
    status: 'ready',
    detail: null,
    board: {
      verdict: 'partial',
      club_points: 8,
      ball_points: 2,
      ball_speed_mph: 100,
      club_speed_mph: 72,
      launch_deg: null,
      direction_deg: null,
      ball_left_tee: true,
    },
    outcome: { accepted: true, reason: 'accepted', ball_speed_mph: 102, club_speed_mph: 74 },
    picture,
    ...overrides,
  };
}

const render = (props: Parameters<typeof RadarPanel>[0]) => renderToString(<RadarPanel {...props} />);

/** Each header button's aria-label (or text) and whether it is disabled. */
function buttons(html: string): [string, boolean][] {
  return Array.from(html.matchAll(/<button([^>]*)>(.*?)<\/button>/g)).map((match) => {
    const label = /aria-label="([^"]*)"/.exec(match[1])?.[1] ?? match[2];
    return [label, match[1].includes('disabled=""')];
  });
}

afterEach(() => {
  setActiveLocale('en');
});

describe('RadarPanel', () => {
  it('explains a unit without the TI radar', () => {
    const html = render({ enabled: false, views: [] });

    expect(html).toContain('Radar pictures need the TI radar (IWR6843).');
    expect(html).not.toContain('<canvas');
  });

  it('says it is loading before the server answers', () => {
    expect(render({ enabled: null, views: [] })).toContain('Loading radar pictures');
  });

  it('invites a shot when nothing has triggered yet', () => {
    expect(render({ enabled: true, views: [] })).toContain('Hit a ball');
  });

  it('draws the newest trigger with its summary and legend', () => {
    const html = render({ enabled: true, views: [view(1000), view(2000)] });

    expect(html).toContain('<canvas');
    expect(html).toContain('2 of 2');
    expect(html).toContain('data-line="outcome"');
    expect(html).toContain('Shot: 102 mph ball, 74 mph club');
    expect(html).toContain('radar-panel__line--warn'); // 2 ball points
    expect(html).toContain('Ball tracked at 2 points (angles need 3)');
    expect(html).toContain('Why: no ball track to fit');
    expect(html).toContain('radar-panel__legend');
    expect(html).toContain('Dots are a replay of the recording');
  });

  it('can step back but not forward from the newest, and is already on the latest', () => {
    const html = render({ enabled: true, views: [view(1000), view(2000)] });

    expect(buttons(html).slice(-3)).toEqual([
      ['Older trigger', false],
      ['Newer trigger', true],
      ['Latest', true],
    ]);
  });

  it('shows a pinned older trigger with both directions open', () => {
    const html = render({ enabled: true, views: [view(1000), view(2000), view(3000)], initialSelectedId: 2000 });

    expect(html).toContain('2 of 3');
    expect(buttons(html).slice(-3)).toEqual([
      ['Older trigger', false],
      ['Newer trigger', false],
      ['Latest', false],
    ]);
  });

  it('says why a trigger has no picture and leaves out the legend', () => {
    const html = render({
      enabled: true,
      views: [view(1000, { status: 'failed', detail: 'short IWR6843 dump', picture: null, board: null, outcome: null })],
    });

    expect(html).not.toContain('<canvas');
    expect(html).toContain('No picture for this trigger');
    expect(html).toContain('Recording failed: short IWR6843 dump');
    expect(html).toContain('Waiting for the speed radar');
    expect(html).not.toContain('radar-panel__legend');
  });

  it('labels a rejected trigger as a likely backswing', () => {
    const html = render({
      enabled: true,
      views: [view(1000, { outcome: { accepted: false, reason: 'no ball speed', ball_speed_mph: null, club_speed_mph: null } })],
    });

    expect(html).toContain('Not a shot (no ball speed): likely a backswing or waggle');
  });

  it('speaks the chosen language', () => {
    setActiveLocale('es');

    expect(render({ enabled: false, views: [] })).toContain('Las imágenes del radar necesitan el radar TI');
  });
});
