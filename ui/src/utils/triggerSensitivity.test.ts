import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchTriggerSensitivity,
  formatTriggerSnr,
  nextTriggerView,
  requestTriggerSensitivity,
  stepTriggerSnr,
  type TriggerSensitivity,
  type TriggerView,
} from './triggerSensitivity';

function settings(overrides: Partial<TriggerSensitivity> = {}): TriggerSensitivity {
  return {
    enabled: true,
    snr: 2.5,
    min: 1,
    max: 6,
    step: 0.25,
    default: 1,
    source: 'saved',
    can_adjust: true,
    ...overrides,
  };
}

function ready(overrides: Partial<Extract<TriggerView, { kind: 'ready' }>> = {}): TriggerView {
  return { kind: 'ready', settings: settings(), pending: null, message: null, ...overrides };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('stepTriggerSnr', () => {
  it('moves one quarter at a time', () => {
    expect(stepTriggerSnr(settings({ snr: 2.5 }), 1)).toBe(2.75);
    expect(stepTriggerSnr(settings({ snr: 2.5 }), -1)).toBe(2.25);
  });

  it('stops at both ends of the range', () => {
    expect(stepTriggerSnr(settings({ snr: 6 }), 1)).toBeNull();
    expect(stepTriggerSnr(settings({ snr: 1 }), -1)).toBeNull();
    expect(stepTriggerSnr(settings({ snr: 5.75 }), 1)).toBe(6);
    expect(stepTriggerSnr(settings({ snr: 1.25 }), -1)).toBe(1);
  });

  it('does not drift over many steps', () => {
    let current = settings({ snr: 1 });
    for (let index = 0; index < 20; index += 1) {
      const next = stepTriggerSnr(current, 1);
      expect(next).not.toBeNull();
      current = settings({ snr: next as number });
    }
    expect(current.snr).toBe(6);
  });

  it('snaps an off-grid flag value to the nearest step in the direction pressed', () => {
    expect(stepTriggerSnr(settings({ snr: 2.6 }), 1)).toBe(2.75);
    expect(stepTriggerSnr(settings({ snr: 2.6 }), -1)).toBe(2.5);
  });

  it('brings a value above the range back down, and not further up', () => {
    expect(stepTriggerSnr(settings({ snr: 7.3 }), 1)).toBeNull();
    expect(stepTriggerSnr(settings({ snr: 7.3 }), -1)).toBe(6);
  });
});

describe('formatTriggerSnr', () => {
  it.each([
    [1, '1.0'],
    [2.5, '2.5'],
    [2.25, '2.25'],
    [3, '3.0'],
    [5.75, '5.75'],
    [6, '6.0'],
  ])('shows %s as %s', (snr, shown) => {
    expect(formatTriggerSnr(snr)).toBe(shown);
  });
});

describe('nextTriggerView', () => {
  it('shows the loaded setting', () => {
    expect(nextTriggerView({ kind: 'loading' }, { type: 'loaded', settings: settings() })).toEqual(ready());
  });

  it('hides the section when the self-trigger is off', () => {
    expect(nextTriggerView({ kind: 'loading' }, { type: 'unavailable' })).toEqual({ kind: 'unavailable' });
  });

  it('reports a failed first load', () => {
    expect(nextTriggerView({ kind: 'loading' }, { type: 'loadFailed', message: 'down' })).toEqual({
      kind: 'failed',
      message: 'down',
    });
  });

  it('keeps a shown setting when a later refresh fails', () => {
    const view = ready();
    expect(nextTriggerView(view, { type: 'loadFailed', message: 'down' })).toBe(view);
  });

  it('marks a request as pending and clears the old message', () => {
    const next = nextTriggerView(ready({ message: 'old' }), { type: 'request', snr: 2.75 });
    expect(next).toEqual(ready({ pending: 2.75, message: null }));
  });

  it('ignores a second request while one is in flight', () => {
    const view = ready({ pending: 2.75 });
    expect(nextTriggerView(view, { type: 'request', snr: 3 })).toBe(view);
  });

  it('ignores a request when a startup flag set the value', () => {
    const view = ready({ settings: settings({ source: 'command_line', can_adjust: false }) });
    expect(nextTriggerView(view, { type: 'request', snr: 2.75 })).toBe(view);
  });

  it('ignores a request for the value already in force', () => {
    const view = ready();
    expect(nextTriggerView(view, { type: 'request', snr: 2.5 })).toBe(view);
  });

  it('ignores requests before anything loaded', () => {
    const view: TriggerView = { kind: 'loading' };
    expect(nextTriggerView(view, { type: 'request', snr: 2.75 })).toBe(view);
  });

  it('shows the applied value', () => {
    const applied = settings({ snr: 2.75 });
    expect(nextTriggerView(ready({ pending: 2.75 }), { type: 'applied', settings: applied })).toEqual(
      ready({ settings: applied })
    );
  });

  it('keeps a partial-success message with the applied value', () => {
    const applied = settings({ snr: 2.75 });
    const next = nextTriggerView(ready({ pending: 2.75 }), {
      type: 'applied',
      settings: applied,
      message: 'Applied, but not saved',
    });
    expect(next).toEqual(ready({ settings: applied, message: 'Applied, but not saved' }));
  });

  it('keeps the old value and shows why when the change is refused', () => {
    expect(nextTriggerView(ready({ pending: 2.75 }), { type: 'rejected', message: 'busy' })).toEqual(
      ready({ message: 'busy' })
    );
  });

  it('ignores answers that arrive with nothing pending', () => {
    const view = ready();
    expect(nextTriggerView(view, { type: 'applied', settings: settings({ snr: 4 }) })).toBe(view);
    expect(nextTriggerView(view, { type: 'rejected', message: 'late' })).toBe(view);
  });
});

describe('fetchTriggerSensitivity', () => {
  it('returns the settings', async () => {
    const body = settings();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => body }));

    expect(await fetchTriggerSensitivity()).toEqual({ kind: 'response', body });
  });

  it('treats 404 as a unit without the self-trigger', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 404, json: async () => ({}) }));

    expect(await fetchTriggerSensitivity()).toEqual({ kind: 'unavailable' });
  });

  it('reports other errors and network failures', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({}) }));
    expect((await fetchTriggerSensitivity()).kind).toBe('failed');

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network')));
    expect(await fetchTriggerSensitivity()).toEqual({ kind: 'failed', message: 'Could not reach the launch monitor.' });
  });
});

describe('requestTriggerSensitivity', () => {
  it('posts the snr and returns the applied settings', async () => {
    const applied = { ...settings({ snr: 2.75 }), applied: true, saved: true };
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => applied });
    vi.stubGlobal('fetch', fetchMock);

    const result = await requestTriggerSensitivity(2.75);

    expect(result).toEqual({ ok: true, settings: applied, message: null });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/iwr6843\/self-trigger$/);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ snr: 2.75 });
  });

  it('treats an applied-but-not-saved 500 as applied, with its message', async () => {
    const body = {
      ...settings({ snr: 2.75, source: 'default' }),
      applied: true,
      saved: false,
      error: 'save_failed',
      message: 'Applied, but not saved',
    };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => body }));

    const result = await requestTriggerSensitivity(2.75);

    expect(result.ok).toBe(true);
    expect(result).toMatchObject({ message: 'Applied, but not saved' });
  });

  it('passes the server message through on a refusal', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 503,
        json: async () => ({ error: 'busy', message: 'The radar was busy. Try again.' }),
      })
    );

    expect(await requestTriggerSensitivity(2.75)).toEqual({ ok: false, message: 'The radar was busy. Try again.' });
  });

  it('falls back to a plain message when the body is not JSON', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 502,
        json: async () => {
          throw new SyntaxError('not json');
        },
      })
    );

    expect(await requestTriggerSensitivity(2.75)).toEqual({
      ok: false,
      message: 'The launch monitor refused the change.',
    });
  });

  it('reports a network failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network')));

    expect(await requestTriggerSensitivity(2.75)).toEqual({
      ok: false,
      message: 'Could not reach the launch monitor.',
    });
  });
});
