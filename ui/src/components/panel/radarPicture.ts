import type { RadarPicture, RadarPoint } from '../../types/radarView';

/**
 * The Radar panel's range x time picture, drawn on a canvas: distance from
 * the radar across, time up, the moving-return energy (MTI dB) as colour, and
 * the replay's tracks over it. Same colours as the dump viewer
 * (scripts/iwr6843/dump_viewer.html), so screenshots read the same.
 */
export const RADAR_COLORS = {
  background: '#0e1116',
  axis: '#8b97a6',
  club: '#69db7c',
  ball: '#339af0',
  target: '#adb5bd',
  tee: '#ffffff',
  fire: '#ff6b6b',
  freeze: '#ffd43b',
} as const;

/** dB below the strongest cell that still gets colour; quieter cells draw black. */
export const DYNAMIC_RANGE_DB = 30;

// Inferno, as the viewer's heatmap: dark (quiet) to pale yellow (strong).
const INFERNO: ReadonlyArray<[number, [number, number, number]]> = [
  [0, [0, 0, 4]],
  [0.25, [87, 16, 110]],
  [0.5, [188, 55, 84]],
  [0.75, [249, 142, 9]],
  [1, [252, 255, 164]],
];

/** Inferno at `t` (clamped to 0..1). */
export function colorAt(t: number): [number, number, number] {
  const x = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0));
  for (let i = 1; i < INFERNO.length; i += 1) {
    const [hi, top] = INFERNO[i];
    if (x <= hi) {
      const [lo, bottom] = INFERNO[i - 1];
      const f = (x - lo) / (hi - lo);
      return [0, 1, 2].map((c) => Math.round(bottom[c] + (top[c] - bottom[c]) * f)) as [number, number, number];
    }
  }
  return INFERNO[INFERNO.length - 1][1];
}

/** The colour scale: the strongest cell and `DYNAMIC_RANGE_DB` below it; null for an empty map. */
export function dbRange(grid: (number | null)[][]): { lo: number; hi: number } | null {
  let hi = -Infinity;
  let lo = Infinity;
  for (const row of grid) {
    for (const value of row) {
      if (value === null || !Number.isFinite(value)) continue;
      hi = Math.max(hi, value);
      lo = Math.min(lo, value);
    }
  }
  if (!Number.isFinite(hi)) return null;
  return { lo: Math.max(lo, hi - DYNAMIC_RANGE_DB), hi };
}

export interface PlotLayout {
  left: number;
  top: number;
  right: number;
  bottom: number;
  /** Metres shown across, start and end. */
  m0: number;
  m1: number;
  /** Milliseconds shown up, start and end. */
  t0: number;
  t1: number;
  x: (metres: number) => number;
  y: (ms: number) => number;
}

/** Margins for the axis labels, in CSS pixels. */
export const MARGIN = { left: 40, right: 8, top: 8, bottom: 24 } as const;

/** Each frame's time span: until the next frame, the last as long as the one before. */
function frameStep(times: number[]): number {
  return times.length > 1 ? times[times.length - 1] - times[times.length - 2] : 1;
}

export function plotLayout(picture: RadarPicture, width: number, height: number): PlotLayout {
  const cols = picture.mti_db[0]?.length ?? 0;
  const m0 = picture.bin0 * picture.bin_width_m;
  const m1 = (picture.bin0 + Math.max(cols, 1)) * picture.bin_width_m;
  const times = picture.times_ms;
  const t0 = times[0] ?? 0;
  const t1 = (times[times.length - 1] ?? 0) + frameStep(times);
  const left = MARGIN.left;
  const right = Math.max(left + 1, width - MARGIN.right);
  const top = MARGIN.top;
  const bottom = Math.max(top + 1, height - MARGIN.bottom);
  return {
    left,
    top,
    right,
    bottom,
    m0,
    m1,
    t0,
    t1,
    x: (metres) => left + ((metres - m0) / (m1 - m0)) * (right - left),
    // Time runs up, as in the viewer: the first frame at the bottom.
    y: (ms) => bottom - ((ms - t0) / (t1 - t0 || 1)) * (bottom - top),
  };
}

/** Evenly spaced round values from `start` to `end` every `step`. */
export function ticks(start: number, end: number, step: number): number[] {
  const out: number[] = [];
  for (let v = Math.ceil(start / step - 1e-9) * step; v <= end + 1e-9; v += step) {
    out.push(Math.round(v * 1000) / 1000 || 0); // || 0: never a -0 label
  }
  return out;
}

/** The canvas calls the picture needs; a test passes a recorder. */
export type PictureContext = Pick<
  CanvasRenderingContext2D,
  | 'fillRect'
  | 'strokeRect'
  | 'beginPath'
  | 'moveTo'
  | 'lineTo'
  | 'arc'
  | 'stroke'
  | 'fill'
  | 'fillText'
  | 'setLineDash'
  | 'save'
  | 'restore'
> & {
  fillStyle: CanvasRenderingContext2D['fillStyle'];
  strokeStyle: CanvasRenderingContext2D['strokeStyle'];
  lineWidth: number;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
};

function line(ctx: PictureContext, x0: number, y0: number, x1: number, y1: number, color: string, dash: number[]) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.setLineDash(dash);
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
  ctx.restore();
}

function track(ctx: PictureContext, layout: PlotLayout, points: RadarPoint[], color: string, joined: boolean) {
  if (points.length === 0) return;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2;
  ctx.setLineDash([]);
  if (joined && points.length > 1) {
    ctx.beginPath();
    points.forEach(([m, ms], i) => (i === 0 ? ctx.moveTo(layout.x(m), layout.y(ms)) : ctx.lineTo(layout.x(m), layout.y(ms))));
    ctx.stroke();
  }
  for (const [m, ms] of points) {
    ctx.beginPath();
    ctx.arc(layout.x(m), layout.y(ms), 3.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function crosses(ctx: PictureContext, layout: PlotLayout, points: RadarPoint[], color: string) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([]);
  for (const [m, ms] of points) {
    const x = layout.x(m);
    const y = layout.y(ms);
    ctx.beginPath();
    ctx.moveTo(x - 4, y - 4);
    ctx.lineTo(x + 4, y + 4);
    ctx.moveTo(x - 4, y + 4);
    ctx.lineTo(x + 4, y - 4);
    ctx.stroke();
  }
  ctx.restore();
}

function rings(ctx: PictureContext, layout: PlotLayout, points: RadarPoint[], color: string) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([]);
  for (const [m, ms] of points) {
    ctx.beginPath();
    ctx.arc(layout.x(m), layout.y(ms), 5, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

/** Draw `picture` filling a `width` x `height` (CSS pixel) area of `ctx`. */
export function drawRadarPicture(ctx: PictureContext, picture: RadarPicture, width: number, height: number): void {
  const layout = plotLayout(picture, width, height);
  ctx.fillStyle = RADAR_COLORS.background;
  ctx.fillRect(0, 0, width, height);

  // The map: one cell per frame and range bin.
  const scale = dbRange(picture.mti_db);
  const times = picture.times_ms;
  const step = frameStep(times);
  const cellW = (layout.right - layout.left) / Math.max(picture.mti_db[0]?.length ?? 1, 1);
  if (scale) {
    const span = scale.hi - scale.lo || 1;
    picture.mti_db.forEach((row, frame) => {
      const yTop = layout.y(times[frame] + step);
      const yBottom = layout.y(times[frame]);
      row.forEach((value, col) => {
        if (value === null) return;
        const [r, g, b] = colorAt((value - scale.lo) / span);
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        // Half a pixel of overlap hides seams between cells.
        ctx.fillRect(layout.left + col * cellW, yTop, cellW + 0.5, yBottom - yTop + 0.5);
      });
    });
  }

  // Marks: the tee (dashed, across time), the trigger and the end of the capture (across range).
  const teeX = layout.x(picture.tee_m);
  line(ctx, teeX, layout.top, teeX, layout.bottom, RADAR_COLORS.tee, [6, 4]);
  if (picture.fire_ms !== null) {
    const y = layout.y(picture.fire_ms);
    line(ctx, layout.left, y, layout.right, y, RADAR_COLORS.fire, []);
  }
  if (picture.freeze_ms !== null) {
    const y = layout.y(picture.freeze_ms);
    line(ctx, layout.left, y, layout.right, y, RADAR_COLORS.freeze, []);
  }

  rings(ctx, layout, picture.targets, RADAR_COLORS.target);
  track(ctx, layout, picture.club, RADAR_COLORS.club, true);
  crosses(ctx, layout, picture.ball_dropped, RADAR_COLORS.ball);
  track(ctx, layout, picture.ball, RADAR_COLORS.ball, true);

  // Axes: metres along the bottom, milliseconds up the left.
  ctx.save();
  ctx.strokeStyle = RADAR_COLORS.axis;
  ctx.lineWidth = 1;
  ctx.setLineDash([]);
  ctx.strokeRect(layout.left, layout.top, layout.right - layout.left, layout.bottom - layout.top);
  ctx.fillStyle = RADAR_COLORS.axis;
  ctx.font = '11px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (const m of ticks(layout.m0, layout.m1, 0.5)) {
    ctx.fillText(`${m.toFixed(1)} m`, layout.x(m), layout.bottom + 4);
  }
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (const ms of ticks(layout.t0, layout.t1, 10)) {
    ctx.fillText(`${Math.round(ms)} ms`, layout.left - 4, layout.y(ms));
  }
  ctx.restore();
}
