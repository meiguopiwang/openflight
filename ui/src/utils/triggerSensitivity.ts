/** Menu "Trigger sensitivity": the IWR6843 self-trigger snr, its state, and server requests. */
import { getServerOrigin } from './serverOrigin';

const SELF_TRIGGER_URL = `${getServerOrigin()}/api/iwr6843/self-trigger`;

/** Where the snr in force came from: a startup flag, the saved menu value, or the firmware default. */
export type TriggerSnrSource = 'command_line' | 'saved' | 'default';

/** Body of GET (and a successful POST) /api/iwr6843/self-trigger. */
export interface TriggerSensitivity {
  enabled: true;
  snr: number;
  min: number;
  max: number;
  step: number;
  default: number;
  source: TriggerSnrSource;
  can_adjust: boolean;
}

export type TriggerView =
  | { kind: 'loading' }
  | { kind: 'unavailable' }
  | { kind: 'failed'; message: string }
  | { kind: 'ready'; settings: TriggerSensitivity; pending: number | null; message: string | null };

export type TriggerEvent =
  | { type: 'loaded'; settings: TriggerSensitivity }
  | { type: 'unavailable' }
  | { type: 'loadFailed'; message: string }
  | { type: 'request'; snr: number }
  | { type: 'applied'; settings: TriggerSensitivity; message?: string | null }
  | { type: 'rejected'; message: string };

/**
 * Advance the menu section. A change in flight ignores further requests, so a
 * second tap cannot race the first on the radar; events that do not fit are ignored.
 */
export function nextTriggerView(view: TriggerView, event: TriggerEvent): TriggerView {
  switch (event.type) {
    case 'loaded':
      return { kind: 'ready', settings: event.settings, pending: null, message: null };
    case 'unavailable':
      return { kind: 'unavailable' };
    case 'loadFailed':
      return view.kind === 'ready' ? view : { kind: 'failed', message: event.message };
    case 'request':
      if (view.kind !== 'ready' || view.pending !== null || !view.settings.can_adjust) return view;
      if (event.snr === view.settings.snr) return view;
      return { ...view, pending: event.snr, message: null };
    case 'applied':
      if (view.kind !== 'ready' || view.pending === null) return view;
      return { kind: 'ready', settings: event.settings, pending: null, message: event.message ?? null };
    case 'rejected':
      if (view.kind !== 'ready' || view.pending === null) return view;
      return { ...view, pending: null, message: event.message };
  }
}

/**
 * The next value one step up (+1) or down (-1), held inside min..max, or null
 * at the end of the range. Counted in whole steps so 0.25s do not drift, and
 * snapped onto the grid when a startup flag put the value between steps.
 */
export function stepTriggerSnr(settings: TriggerSensitivity, direction: 1 | -1): number | null {
  const { snr, min, max, step } = settings;
  // A startup flag may sit outside the range: stepping inward lands on its edge.
  if (snr > max) return direction < 0 ? max : null;
  if (snr < min) return direction > 0 ? min : null;
  const position = (snr - min) / step;
  const onGrid = Math.abs(position - Math.round(position)) < 1e-6;
  const fromIndex = onGrid ? Math.round(position) : direction > 0 ? Math.floor(position) : Math.ceil(position);
  const index = fromIndex + direction;
  const lastIndex = Math.round((max - min) / step);
  if (index < 0 || index > lastIndex) return null;
  return Number((min + index * step).toFixed(6));
}

/** 1 -> "1.0", 2.5 -> "2.5", 2.25 -> "2.25": always a decimal, never trailing noise. */
export function formatTriggerSnr(snr: number): string {
  return snr.toFixed(2).replace(/0$/, '');
}

export type TriggerFetchResult =
  { kind: 'response'; body: TriggerSensitivity } | { kind: 'unavailable' } | { kind: 'failed'; message: string };

/** GET the current setting; 404 means the self-trigger is not running on this unit. */
export async function fetchTriggerSensitivity(): Promise<TriggerFetchResult> {
  try {
    const response = await fetch(`${SELF_TRIGGER_URL}?t=${Date.now()}`, { cache: 'no-store' });
    if (response.status === 404) return { kind: 'unavailable' };
    if (!response.ok) return { kind: 'failed', message: 'The launch monitor did not answer.' };
    return { kind: 'response', body: (await response.json()) as TriggerSensitivity };
  } catch {
    return { kind: 'failed', message: 'Could not reach the launch monitor.' };
  }
}

export type TriggerChangeResult =
  { ok: true; settings: TriggerSensitivity; message: string | null } | { ok: false; message: string };

/**
 * POST a new snr. A 500 that still carries the applied settings (saved: false)
 * is a partial success: the radar runs it, the next start will not.
 */
export async function requestTriggerSensitivity(snr: number): Promise<TriggerChangeResult> {
  let response: Response;
  try {
    response = await fetch(SELF_TRIGGER_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ snr }),
      cache: 'no-store',
    });
  } catch {
    return { ok: false, message: 'Could not reach the launch monitor.' };
  }
  let payload: (Partial<TriggerSensitivity> & { applied?: unknown; message?: unknown }) | null = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  const message = typeof payload?.message === 'string' ? payload.message : null;
  if (payload?.applied === true && payload.enabled === true) {
    return { ok: true, settings: payload as TriggerSensitivity, message: response.ok ? null : message };
  }
  return { ok: false, message: message ?? 'The launch monitor refused the change.' };
}
