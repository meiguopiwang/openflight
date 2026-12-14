import { describe, expect, it } from 'vitest';
import {
  DYNAMIC_RANGE_DB,
  MARGIN,
  RADAR_COLORS,
  colorAt,
  dbRange,
  drawRadarPicture,
  plotLayout,
  ticks,
  type PictureContext,
} from './radarPicture';
import type { RadarPicture } from '../../types/radarView';

const WIDTH = 0.05;

function picture(overrides: Partial<RadarPicture> = {}): RadarPicture {
  return {
    bin0: 20,
    bin_width_m: WIDTH,
    times_ms: [0, 2, 4, 6],
    mti_db: [
      [10, 20, null],
      [30, 40, 50],
      [null, null, null],
      [5, 15, 25],
    ],
    tee_m: 1.05,
    freeze_ms: 4,
    fire_ms: 2,
    impact_ms: 3,
    club: [
      [1.1, 0],
      [1.05, 2],
    ],
    ball: [
      [1.06, 4],
      [1.12, 6],
    ],
    ball_dropped: [[1.14, 6]],
    targets: [[1.08, 4]],
    replay: { ball_points: 2, launch_why: 'few_angles', launch_deg: null },
    replay_error: null,
    ...overrides,
  };
}

/** Records every call and the styles in force at each fill and stroke. */
function recorder() {
  const calls: { op: string; args: unknown[]; fillStyle: unknown; strokeStyle: unknown; dash: number[] }[] = [];
  const state = { fillStyle: '' as unknown, strokeStyle: '' as unknown, dash: [] as number[] };
  const stack: (typeof state)[] = [];
  const log =
    (op: string) =>
    (...args: unknown[]) => {
      calls.push({ op, args, fillStyle: ctx.fillStyle, strokeStyle: ctx.strokeStyle, dash: state.dash });
    };
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    fillRect: log('fillRect'),
    strokeRect: log('strokeRect'),
    beginPath: log('beginPath'),
    moveTo: log('moveTo'),
    lineTo: log('lineTo'),
    arc: log('arc'),
    stroke: log('stroke'),
    fill: log('fill'),
    fillText: log('fillText'),
    setLineDash: (dash: number[]) => {
      state.dash = dash;
    },
    save: () => {
      stack.push({ ...state, fillStyle: ctx.fillStyle, strokeStyle: ctx.strokeStyle });
    },
    restore: () => {
      const saved = stack.pop();
      if (saved) {
        ctx.fillStyle = saved.fillStyle as string;
        ctx.strokeStyle = saved.strokeStyle as string;
        state.dash = saved.dash;
      }
    },
  };
  return { ctx: ctx as unknown as PictureContext, calls };
}

describe('colorAt', () => {
  it('runs from near black to pale yellow', () => {
    expect(colorAt(0)).toEqual([0, 0, 4]);
    expect(colorAt(1)).toEqual([252, 255, 164]);
  });

  it('clamps and treats a non-number as quiet', () => {
    expect(colorAt(-3)).toEqual(colorAt(0));
    expect(colorAt(7)).toEqual(colorAt(1));
    expect(colorAt(Number.NaN)).toEqual(colorAt(0));
  });

  it('blends between stops', () => {
    expect(colorAt(0.125)).toEqual([44, 8, 57]);
  });
});

describe('dbRange', () => {
  it('spans the data when it is quieter than the dynamic range', () => {
    expect(dbRange([[10, null], [30, 25]])).toEqual({ lo: 10, hi: 30 });
  });

  it('floors the scale at the dynamic range below the peak', () => {
    expect(dbRange([[0, 100]])).toEqual({ lo: 100 - DYNAMIC_RANGE_DB, hi: 100 });
  });

  it('is null when nothing was stored', () => {
    expect(dbRange([[null, null]])).toBeNull();
    expect(dbRange([])).toBeNull();
  });
});

describe('plotLayout', () => {
  it('maps the map corners to the plot corners, time running up', () => {
    const layout = plotLayout(picture(), 400, 300);

    expect(layout.m0).toBeCloseTo(20 * WIDTH);
    expect(layout.m1).toBeCloseTo(23 * WIDTH);
    expect(layout.t0).toBe(0);
    expect(layout.t1).toBe(8); // the last frame lasts as long as the one before
    expect(layout.x(layout.m0)).toBe(MARGIN.left);
    expect(layout.x(layout.m1)).toBeCloseTo(400 - MARGIN.right);
    expect(layout.y(0)).toBe(300 - MARGIN.bottom);
    expect(layout.y(8)).toBeCloseTo(MARGIN.top);
  });

  it('survives a tiny canvas and a single frame', () => {
    const layout = plotLayout(picture({ times_ms: [5], mti_db: [[1]] }), 10, 10);

    expect(Number.isFinite(layout.x(1))).toBe(true);
    expect(Number.isFinite(layout.y(5))).toBe(true);
  });
});

describe('ticks', () => {
  it('gives the round values inside the span', () => {
    expect(ticks(0.94, 2.4, 0.5)).toEqual([1, 1.5, 2]);
    expect(ticks(0, 48, 10)).toEqual([0, 10, 20, 30, 40]);
  });
});

describe('drawRadarPicture', () => {
  const draw = (p: RadarPicture = picture()) => {
    const { ctx, calls } = recorder();
    drawRadarPicture(ctx, p, 400, 300);
    return calls;
  };

  it('clears to the background and draws one cell per stored value', () => {
    const calls = draw();
    const fills = calls.filter((c) => c.op === 'fillRect');

    expect(fills[0]).toMatchObject({ args: [0, 0, 400, 300], fillStyle: RADAR_COLORS.background });
    expect(fills).toHaveLength(1 + 8); // 8 non-null cells
  });

  it('draws only the background for an empty map', () => {
    const fills = draw(picture({ mti_db: [[null], [null]] })).filter((c) => c.op === 'fillRect');

    expect(fills).toHaveLength(1);
  });

  it('marks the tee dashed and the trigger and end solid', () => {
    const strokes = draw().filter((c) => c.op === 'stroke');

    expect(strokes.find((c) => c.strokeStyle === RADAR_COLORS.tee)?.dash).toEqual([6, 4]);
    expect(strokes.find((c) => c.strokeStyle === RADAR_COLORS.fire)?.dash).toEqual([]);
    expect(strokes.find((c) => c.strokeStyle === RADAR_COLORS.freeze)?.dash).toEqual([]);
  });

  it('leaves out the trigger and end lines when the dump has none', () => {
    const strokes = draw(picture({ fire_ms: null, freeze_ms: null })).filter((c) => c.op === 'stroke');

    expect(strokes.some((c) => c.strokeStyle === RADAR_COLORS.fire)).toBe(false);
    expect(strokes.some((c) => c.strokeStyle === RADAR_COLORS.freeze)).toBe(false);
  });

  it('puts a dot on each club and ball point and a ring on each target', () => {
    const calls = draw();
    const dots = (color: string) => calls.filter((c) => c.op === 'fill' && c.fillStyle === color).length;
    const rings = calls.filter((c) => c.op === 'stroke' && c.strokeStyle === RADAR_COLORS.target).length;

    expect(dots(RADAR_COLORS.club)).toBe(2);
    expect(dots(RADAR_COLORS.ball)).toBe(2);
    expect(rings).toBe(1);
  });

  it('places a point where the layout says', () => {
    const layout = plotLayout(picture(), 400, 300);
    const arcs = draw().filter((c) => c.op === 'arc');

    expect(arcs.some((c) => c.args[0] === layout.x(1.1) && c.args[1] === layout.y(0))).toBe(true);
  });

  it('labels both axes', () => {
    const labels = draw()
      .filter((c) => c.op === 'fillText')
      .map((c) => c.args[0]);

    expect(labels).toContain('1.0 m');
    expect(labels).toContain('0 ms');
  });
});
