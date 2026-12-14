import type { MessageKey } from '../../i18n';
import type { LaunchWhy, RadarView } from '../../types/radarView';
import { formatSpeed, getSpeedUnit, type UnitSystem } from '../../utils/units';

/** good: what a clean shot shows; warn: worth a look; bad: the shot lost this. */
export type SummaryTone = 'good' | 'warn' | 'bad' | 'neutral';

export interface SummaryLine {
  /** Stable per line, for React keys and tests. */
  id: 'status' | 'outcome' | 'left' | 'ball' | 'launch' | 'why' | 'direction';
  tone: SummaryTone;
  key: MessageKey;
  params?: Record<string, string>;
}

/** The board needs this many ball points with a direction for a launch angle (L3_BALL_FIT_MIN_ANGLES). */
export const MIN_BALL_POINTS = 3;

const STATUS_KEYS: Partial<Record<RadarView['status'], MessageKey>> = {
  recording: 'radar.status.recording',
  analysing: 'radar.status.analysing',
  failed: 'radar.status.failed',
  vetoed: 'radar.status.vetoed',
  no_readback: 'radar.status.noReadback',
  analysis_failed: 'radar.status.analysisFailed',
};

const WHY_KEYS: Record<Exclude<LaunchWhy, 'ok'>, MessageKey> = {
  none: 'radar.why.none',
  few_angles: 'radar.why.fewAngles',
  scatter: 'radar.why.scatter',
  grid_edge: 'radar.why.gridEdge',
  no_tee: 'radar.why.noTee',
  uncertain: 'radar.why.uncertain',
};

function speed(mph: number | null, unitSystem: UnitSystem): string {
  return mph === null ? '–' : `${formatSpeed(mph, unitSystem, 0)} ${getSpeedUnit(unitSystem)}`;
}

function degrees(value: number): string {
  return `${value.toFixed(1)}°`;
}

/**
 * One trigger in plain sentences, most useful first: did the speed radar call
 * it a shot, did the board see a ball leave, how many ball points it kept, and
 * whether a launch angle came out (with the replay's reason when not).
 */
export function summarizeRadarView(view: RadarView, unitSystem: UnitSystem): SummaryLine[] {
  const lines: SummaryLine[] = [];
  const statusKey = STATUS_KEYS[view.status];
  if (statusKey) {
    const tone: SummaryTone =
      view.status === 'recording' || view.status === 'analysing' || view.status === 'no_readback'
        ? 'neutral'
        : 'bad';
    lines.push({ id: 'status', tone, key: statusKey, params: { detail: view.detail ?? '' } });
  }

  const { outcome, board } = view;
  if (outcome === null) {
    lines.push({ id: 'outcome', tone: 'neutral', key: 'radar.outcome.waiting' });
  } else if (outcome.accepted) {
    lines.push({
      id: 'outcome',
      tone: 'good',
      key: 'radar.outcome.shot',
      params: {
        ball: speed(outcome.ball_speed_mph, unitSystem),
        club: speed(outcome.club_speed_mph, unitSystem),
      },
    });
  } else {
    lines.push({
      id: 'outcome',
      tone: 'warn',
      key: 'radar.outcome.rejected',
      // The OPS sends codes such as no_outbound_speed; read them as words.
      params: { reason: outcome.reason.replaceAll('_', ' ') || '–' },
    });
  }

  if (board === null) return lines;

  if (board.ball_left_tee !== null) {
    lines.push(
      board.ball_left_tee
        ? { id: 'left', tone: 'good', key: 'radar.left.yes' }
        : { id: 'left', tone: 'bad', key: 'radar.left.no' }
    );
  }

  const points = board.ball_points;
  lines.push({
    id: 'ball',
    tone: points >= MIN_BALL_POINTS ? 'good' : points > 0 ? 'warn' : 'bad',
    key: points === 1 ? 'radar.ball.one' : 'radar.ball.many',
    params: { count: String(points), needed: String(MIN_BALL_POINTS) },
  });

  if (board.launch_deg !== null) {
    lines.push({
      id: 'launch',
      tone: 'good',
      key: 'radar.launch.measured',
      params: { angle: degrees(board.launch_deg) },
    });
  } else {
    lines.push({ id: 'launch', tone: 'bad', key: 'radar.launch.missing' });
    const why = view.picture?.replay?.launch_why;
    if (why && why !== 'ok') {
      lines.push({ id: 'why', tone: 'neutral', key: WHY_KEYS[why] });
    }
  }

  lines.push(
    board.direction_deg !== null
      ? {
          id: 'direction',
          tone: 'good',
          key: 'radar.direction.measured',
          params: { angle: degrees(board.direction_deg) },
        }
      : { id: 'direction', tone: 'bad', key: 'radar.direction.missing' }
  );
  return lines;
}
