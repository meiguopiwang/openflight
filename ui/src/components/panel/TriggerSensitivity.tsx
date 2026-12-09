import { useEffect, useReducer } from 'react';
import type { MessageKey } from '../../i18n/en';
import { useI18n } from '../../i18n/useI18n';
import {
  fetchTriggerSensitivity,
  formatTriggerSnr,
  nextTriggerView,
  requestTriggerSensitivity,
  stepTriggerSnr,
  type TriggerSnrSource,
  type TriggerView,
} from '../../utils/triggerSensitivity';

interface TriggerSensitivityProps {
  /** Starting state; tests render fixed states, the app starts by asking the server. */
  initialView?: TriggerView;
}

const SOURCE_KEYS: Record<TriggerSnrSource, MessageKey> = {
  saved: 'menu.triggerSourceSaved',
  default: 'menu.triggerSourceDefault',
  command_line: 'menu.triggerSourceFlag',
};

/**
 * Menu section for the IWR6843 self-trigger snr: − and + step it a quarter at
 * a time and each step goes to the radar at once (between captures). Hidden on
 * units without the self-trigger.
 */
export function TriggerSensitivity({ initialView }: TriggerSensitivityProps) {
  const { t } = useI18n();
  const [view, dispatch] = useReducer(nextTriggerView, initialView ?? { kind: 'loading' });

  useEffect(() => {
    if (initialView) return undefined;
    let cancelled = false;
    void fetchTriggerSensitivity().then((result) => {
      if (cancelled) return;
      if (result.kind === 'response') dispatch({ type: 'loaded', settings: result.body });
      else if (result.kind === 'unavailable') dispatch({ type: 'unavailable' });
      else dispatch({ type: 'loadFailed', message: result.message });
    });
    return () => {
      cancelled = true;
    };
  }, [initialView]);

  if (view.kind === 'unavailable') return null;

  const title = <span className="menu-sheet__section-title">{t('menu.triggerSensitivity')}</span>;
  if (view.kind !== 'ready') {
    return (
      <section className="menu-sheet__section trigger-sensitivity">
        {title}
        <span className="trigger-sensitivity__note">
          {view.kind === 'loading' ? t('menu.triggerLoading') : view.message}
        </span>
      </section>
    );
  }

  const { settings, pending, message } = view;
  const busy = pending !== null;
  const lower = stepTriggerSnr(settings, -1);
  const higher = stepTriggerSnr(settings, 1);
  const shown = formatTriggerSnr(pending ?? settings.snr);

  const change = (snr: number | null) => {
    if (snr === null || busy || !settings.can_adjust) return;
    dispatch({ type: 'request', snr });
    void requestTriggerSensitivity(snr).then((result) =>
      dispatch(
        result.ok
          ? { type: 'applied', settings: result.settings, message: result.message }
          : { type: 'rejected', message: result.message }
      )
    );
  };

  return (
    <section className="menu-sheet__section trigger-sensitivity">
      {title}
      <div className="trigger-sensitivity__row">
        <button
          type="button"
          className="trigger-sensitivity__step"
          aria-label={t('menu.triggerLower')}
          disabled={busy || !settings.can_adjust || lower === null}
          onClick={() => change(lower)}
        >
          −
        </button>
        <span
          className={`trigger-sensitivity__value${busy ? ' trigger-sensitivity__value--pending' : ''}`}
          role="status"
          aria-label={t('menu.triggerValue', { value: shown })}
        >
          {shown}
        </span>
        <button
          type="button"
          className="trigger-sensitivity__step"
          aria-label={t('menu.triggerHigher')}
          disabled={busy || !settings.can_adjust || higher === null}
          onClick={() => change(higher)}
        >
          +
        </button>
      </div>
      <span className="trigger-sensitivity__note">
        {busy ? t('menu.triggerApplying') : t(SOURCE_KEYS[settings.source])}
      </span>
      <span className="trigger-sensitivity__hint">{t('menu.triggerHint')}</span>
      {message ? (
        <span className="trigger-sensitivity__message" role="alert">
          {message}
        </span>
      ) : null}
    </section>
  );
}
