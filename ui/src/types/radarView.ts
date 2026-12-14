/**
 * One IWR6843 trigger as the Radar panel shows it (server `iwr6843/radar_view.py`).
 * Positions are `[range_m, time_ms]`.
 */
export type RadarPoint = [number, number];

export type RadarViewStatus =
  | 'recording'
  | 'analysing'
  | 'ready'
  | 'failed'
  | 'vetoed'
  | 'no_readback'
  | 'analysis_failed';

/** The firmware ball fit's reason (`l3_ball_fit_why_name`), from the replay. */
export type LaunchWhy = 'none' | 'ok' | 'few_angles' | 'scatter' | 'grid_edge' | 'no_tee' | 'uncertain';

export interface RadarPicture {
  bin0: number;
  bin_width_m: number;
  times_ms: number[];
  /** Frames x bins from `bin0`; null where the dump stored nothing. */
  mti_db: (number | null)[][];
  tee_m: number;
  freeze_ms: number | null;
  fire_ms: number | null;
  impact_ms: number | null;
  club: RadarPoint[];
  ball: RadarPoint[];
  ball_dropped: RadarPoint[];
  targets: RadarPoint[];
  replay: { ball_points: number; launch_why: LaunchWhy | null; launch_deg: number | null } | null;
  replay_error: string | null;
}

/** The board's own shot result: what the shot actually used. */
export interface RadarBoardSummary {
  verdict: string;
  club_points: number;
  ball_points: number;
  ball_speed_mph: number | null;
  club_speed_mph: number | null;
  launch_deg: number | null;
  direction_deg: number | null;
  /** The board's no-ball check; null when it did not run. */
  ball_left_tee: boolean | null;
}

/** The OPS speed radar's verdict on the same swing. */
export interface RadarOutcome {
  accepted: boolean;
  reason: string;
  ball_speed_mph: number | null;
  club_speed_mph: number | null;
}

export interface RadarView {
  id: number;
  /** Unix seconds. */
  trigger_time: number;
  status: RadarViewStatus;
  detail: string | null;
  board: RadarBoardSummary | null;
  outcome: RadarOutcome | null;
  picture: RadarPicture | null;
}
