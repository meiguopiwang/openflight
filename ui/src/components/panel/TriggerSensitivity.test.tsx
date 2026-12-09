import { afterEach, describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { TriggerSensitivity } from './TriggerSensitivity';
import { setActiveLocale } from '../../i18n';
import type { TriggerSensitivity as Settings, TriggerView } from '../../utils/triggerSensitivity';

function settings(overrides: Partial<Settings> = {}): Settings {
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

function render(view: TriggerView) {
  return renderToString(<TriggerSensitivity initialView={view} />);
}

function ready(overrides: Partial<Extract<TriggerView, { kind: 'ready' }>> = {}): TriggerView {
  return { kind: 'ready', settings: settings(), pending: null, message: null, ...overrides };
}

/** The − and + buttons' disabled flags, in that order. */
function disabledFlags(html: string): boolean[] {
  return Array.from(html.matchAll(/<button[^>]*class="trigger-sensitivity__step"[^>]*>/g)).map((match) =>
    match[0].includes('disabled=""')
  );
}

afterEach(() => {
  setActiveLocale('en');
});

describe('TriggerSensitivity', () => {
  it('renders nothing on a unit without the self-trigger', () => {
    expect(render({ kind: 'unavailable' })).toBe('');
  });

  it('says it is checking while the first answer is pending', () => {
    const html = render({ kind: 'loading' });

    expect(html).toContain('>Trigger sensitivity</span>');
    expect(html).toContain('Checking…');
    expect(html).not.toContain('trigger-sensitivity__step');
  });

  it('shows why when the launch monitor could not be reached', () => {
    expect(render({ kind: 'failed', message: 'Could not reach the launch monitor.' })).toContain(
      'Could not reach the launch monitor.'
    );
  });

  it('shows the value in force, where it came from, and the hint', () => {
    const html = render(ready());

    expect(html).toContain('aria-label="Trigger sensitivity 2.5"');
    expect(html).toContain('>2.5</span>');
    expect(html).toContain('>Saved</span>');
    expect(html).toContain('Lower catches more swings. Higher ignores more movement.');
    expect(html).toContain('aria-label="More sensitive"');
    expect(html).toContain('aria-label="Fewer false triggers"');
    expect(disabledFlags(html)).toEqual([false, false]);
  });

  it('labels the factory default', () => {
    expect(render(ready({ settings: settings({ snr: 1, source: 'default' }) }))).toContain('>Factory default</span>');
  });

  it('disables − at the bottom of the range and + at the top', () => {
    expect(disabledFlags(render(ready({ settings: settings({ snr: 1 }) })))).toEqual([true, false]);
    expect(disabledFlags(render(ready({ settings: settings({ snr: 6 }) })))).toEqual([false, true]);
  });

  it('shows the value being applied and locks both buttons until the radar answers', () => {
    const html = render(ready({ pending: 2.75 }));

    expect(html).toContain('>2.75</span>');
    expect(html).toContain('trigger-sensitivity__value--pending');
    expect(html).toContain('Applying to the radar…');
    expect(disabledFlags(html)).toEqual([true, true]);
  });

  it('locks both buttons when a startup flag set the value, and says so', () => {
    const html = render(ready({ settings: settings({ snr: 3, source: 'command_line', can_adjust: false }) }));

    expect(html).toContain('>Set by a startup flag</span>');
    expect(disabledFlags(html)).toEqual([true, true]);
  });

  it('shows a refusal as an alert', () => {
    const html = render(ready({ message: 'The radar was busy. Try again.' }));

    expect(html).toContain('role="alert"');
    expect(html).toContain('The radar was busy. Try again.');
  });

  it('shows no alert when there is nothing to report', () => {
    expect(render(ready())).not.toContain('role="alert"');
  });

  it('follows the menu language', () => {
    setActiveLocale('es');

    const html = render(ready());

    expect(html).toContain('>Sensibilidad del disparo</span>');
    expect(html).toContain('aria-label="Más sensible"');
    expect(html).toContain('>Guardado</span>');
  });
});
