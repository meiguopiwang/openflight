import { describe, expect, it } from 'vitest';
import { MIN_BALL_POINTS, summarizeRadarView, type SummaryLine } from './radarSummary';
import type { RadarBoardSummary, RadarPicture, RadarView } from '../../types/radarView';

function board(overrides: Partial<RadarBoardSummary> = {}): RadarBoardSummary {
  return {
    verdict: 'valid',
    club_points: 9,
    ball_points: 9,
    ball_speed_mph: 100,
    club_speed_mph: 72,
    launch_deg: 18.04,
    direction_deg: -1.96,
    ball_left_tee: true,
    ...overrides,
  };
}

function picture(launchWhy: NonNullable<RadarPicture['replay']>['launch_why']): RadarPicture {
  return {
    bin0: 20,
    bin_width_m: 0.046875,
    times_ms: [0, 2],
    mti_db: [[1], [2]],
    tee_m: 1.92,
    freeze_ms: 2,
    fire_ms: 0,
    impact_ms: null,
    club: [],
    ball: [],
    ball_dropped: [],
    targets: [],
    replay: { ball_points: 2, launch_why: launchWhy, launch_deg: null },
    replay_error: null,
  };
}

function view(overrides: Partial<RadarView> = {}): RadarView {
  return {
    id: 1,
    trigger_time: 1,
    status: 'ready',
    detail: null,
    board: board(),
    outcome: { accepted: true, reason: 'accepted', ball_speed_mph: 102.4, club_speed_mph: 73.6 },
    picture: null,
    ...overrides,
  };
}

const byId = (lines: SummaryLine[]) => Object.fromEntries(lines.map((line) => [line.id, line]));

describe('summarizeRadarView', () => {
  it('reads a clean shot as all good, in order', () => {
    const lines = summarizeRadarView(view(), 'imperial');

    expect(lines.map((line) => line.id)).toEqual(['outcome', 'left', 'ball', 'launch', 'direction']);
    expect(lines.every((line) => line.tone === 'good')).toBe(true);
    expect(byId(lines).outcome.params).toEqual({ ball: '102 mph', club: '74 mph' });
    expect(byId(lines).launch.params).toEqual({ angle: '18.0°' });
    expect(byId(lines).direction.params).toEqual({ angle: '-2.0°' });
  });

  it('shows speeds in the chosen units', () => {
    const outcome = byId(summarizeRadarView(view(), 'metric')).outcome;

    expect(outcome.params).toEqual({ ball: '165 km/h', club: '118 km/h' });
  });

  it('marks a speed the radar did not give', () => {
    const lines = summarizeRadarView(
      view({ outcome: { accepted: true, reason: 'accepted', ball_speed_mph: 99, club_speed_mph: null } }),
      'imperial'
    );

    expect(byId(lines).outcome.params?.club).toBe('–');
  });

  it('calls a rejected trigger a likely backswing and keeps the reason', () => {
    const line = byId(
      summarizeRadarView(
        view({ outcome: { accepted: false, reason: 'no ball speed', ball_speed_mph: null, club_speed_mph: null } }),
        'imperial'
      )
    ).outcome;

    expect(line.key).toBe('radar.outcome.rejected');
    expect(line.tone).toBe('warn');
    expect(line.params).toEqual({ reason: 'no ball speed' });
  });

  it('reads the speed radar reason code as words', () => {
    const line = byId(
      summarizeRadarView(
        view({ outcome: { accepted: false, reason: 'no_outbound_speed', ball_speed_mph: null, club_speed_mph: null } }),
        'imperial'
      )
    ).outcome;

    expect(line.params).toEqual({ reason: 'no outbound speed' });
  });

  it('waits for the speed radar before it answers', () => {
    const lines = summarizeRadarView(view({ status: 'recording', board: null, outcome: null }), 'imperial');

    expect(lines.map((line) => [line.id, line.key])).toEqual([
      ['status', 'radar.status.recording'],
      ['outcome', 'radar.outcome.waiting'],
    ]);
  });

  it.each([
    ['failed', 'radar.status.failed', 'bad'],
    ['analysis_failed', 'radar.status.analysisFailed', 'bad'],
    ['vetoed', 'radar.status.vetoed', 'bad'],
    ['no_readback', 'radar.status.noReadback', 'neutral'],
    ['analysing', 'radar.status.analysing', 'neutral'],
  ] as const)('says %s first, with its detail', (status, key, tone) => {
    const first = summarizeRadarView(view({ status, detail: 'short dump' }), 'imperial')[0];

    expect(first).toEqual({ id: 'status', tone, key, params: { detail: 'short dump' } });
  });

  it('has no status line once the picture is ready', () => {
    expect(summarizeRadarView(view(), 'imperial').some((line) => line.id === 'status')).toBe(false);
  });

  it('flags no ball leaving the tee', () => {
    const line = byId(summarizeRadarView(view({ board: board({ ball_left_tee: false }) }), 'imperial')).left;

    expect(line).toEqual({ id: 'left', tone: 'bad', key: 'radar.left.no' });
  });

  it('leaves out the no-ball line when the check did not run', () => {
    const lines = summarizeRadarView(view({ board: board({ ball_left_tee: null }) }), 'imperial');

    expect(lines.some((line) => line.id === 'left')).toBe(false);
  });

  it.each([
    [0, 'bad', 'radar.ball.many'],
    [1, 'warn', 'radar.ball.one'],
    [MIN_BALL_POINTS - 1, 'warn', 'radar.ball.many'],
    [MIN_BALL_POINTS, 'good', 'radar.ball.many'],
  ] as const)('rates %i ball points %s', (points, tone, key) => {
    const line = byId(summarizeRadarView(view({ board: board({ ball_points: points }) }), 'imperial')).ball;

    expect(line.tone).toBe(tone);
    expect(line.key).toBe(key);
    expect(line.params).toEqual({ count: String(points), needed: String(MIN_BALL_POINTS) });
  });

  it('explains a missing launch angle with the replay reason', () => {
    const lines = summarizeRadarView(
      view({ board: board({ launch_deg: null }), picture: picture('few_angles') }),
      'imperial'
    );

    expect(byId(lines).launch).toEqual({ id: 'launch', tone: 'bad', key: 'radar.launch.missing' });
    expect(byId(lines).why).toEqual({ id: 'why', tone: 'neutral', key: 'radar.why.fewAngles' });
    expect(lines.map((line) => line.id).indexOf('why')).toBe(lines.map((line) => line.id).indexOf('launch') + 1);
  });

  it.each([
    ['none', 'radar.why.none'],
    ['scatter', 'radar.why.scatter'],
    ['grid_edge', 'radar.why.gridEdge'],
    ['no_tee', 'radar.why.noTee'],
    ['uncertain', 'radar.why.uncertain'],
  ] as const)('names the %s reason', (why, key) => {
    const lines = summarizeRadarView(view({ board: board({ launch_deg: null }), picture: picture(why) }), 'imperial');

    expect(byId(lines).why.key).toBe(key);
  });

  it('gives no reason when the replay found the angle the board missed, or has none', () => {
    const noAngle = view({ board: board({ launch_deg: null }) });

    expect(byId(summarizeRadarView({ ...noAngle, picture: picture('ok') }, 'imperial')).why).toBeUndefined();
    expect(byId(summarizeRadarView({ ...noAngle, picture: picture(null) }, 'imperial')).why).toBeUndefined();
    expect(byId(summarizeRadarView(noAngle, 'imperial')).why).toBeUndefined();
  });

  it('flags a missing direction', () => {
    const line = byId(summarizeRadarView(view({ board: board({ direction_deg: null }) }), 'imperial')).direction;

    expect(line).toEqual({ id: 'direction', tone: 'bad', key: 'radar.direction.missing' });
  });
});
