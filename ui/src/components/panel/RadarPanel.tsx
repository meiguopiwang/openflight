import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import { useDragScroll } from '../../hooks/useDragScroll';
import type { RadarPicture, RadarView } from '../../types/radarView';
import { useUnitPreference } from '../../state/useUnitPreference';
import { PanelAction } from './PanelAction';
import { PanelHeader } from './PanelHeader';
import { selectRadarView, stepRadarView } from './radarNavigation';
import { RADAR_COLORS, drawRadarPicture } from './radarPicture';
import { summarizeRadarView } from './radarSummary';

interface RadarPanelProps {
  /** null while loading; false on a unit without the IWR6843. */
  enabled: boolean | null;
  /** Oldest first, as the store keeps them. */
  views: RadarView[];
  /** Start pinned to this trigger (tests); null follows the newest. */
  initialSelectedId?: number | null;
}

/** Draws the picture to fit its box, sharp on the Pi's screen, redrawn on resize. */
function RadarCanvas({ picture, label }: { picture: RadarPicture; label: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const draw = () => {
      const { width, height } = canvas.getBoundingClientRect();
      if (width < 1 || height < 1) return;
      const ratio = window.devicePixelRatio || 1;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      drawRadarPicture(ctx, picture, width, height);
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [picture]);

  return <canvas ref={canvasRef} className="radar-panel__canvas" role="img" aria-label={label} />;
}

const LEGEND = [
  { key: 'radar.legend.club', color: RADAR_COLORS.club, mark: 'dot' },
  { key: 'radar.legend.ball', color: RADAR_COLORS.ball, mark: 'dot' },
  { key: 'radar.legend.dropped', color: RADAR_COLORS.ball, mark: 'cross' },
  { key: 'radar.legend.targets', color: RADAR_COLORS.target, mark: 'ring' },
  { key: 'radar.legend.tee', color: RADAR_COLORS.tee, mark: 'dash' },
  { key: 'radar.legend.fire', color: RADAR_COLORS.fire, mark: 'line' },
  { key: 'radar.legend.freeze', color: RADAR_COLORS.freeze, mark: 'line' },
] as const;

function triggerTime(view: RadarView, locale: string): string {
  return new Date(view.trigger_time * 1000).toLocaleTimeString(locale, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

/**
 * Each IWR6843 trigger's range x time picture and, beside it, what the radar
 * made of it in plain sentences, so a settings change can be judged shot by
 * shot. The newest trigger shows on its own; Older / Newer step through the
 * last ten.
 */
export function RadarPanel({ enabled, views, initialSelectedId = null }: RadarPanelProps) {
  const { t, locale } = useI18n();
  const { unitSystem } = useUnitPreference();
  const [selectedId, setSelectedId] = useState<number | null>(initialSelectedId);
  const summaryRef = useRef<HTMLDivElement | null>(null);
  const dragScroll = useDragScroll(summaryRef);

  const selection = selectRadarView(views, selectedId);
  const { view } = selection;

  const actions = (
    <>
      <PanelAction
        variant="secondary"
        aria-label={t('radar.older')}
        disabled={!selection.canOlder}
        onClick={() => setSelectedId(stepRadarView(views, selectedId, -1))}
      >
        ◀
      </PanelAction>
      <PanelAction
        variant="secondary"
        aria-label={t('radar.newer')}
        disabled={!selection.canNewer}
        onClick={() => setSelectedId(stepRadarView(views, selectedId, 1))}
      >
        ▶
      </PanelAction>
      <PanelAction variant="primary" disabled={selection.following} onClick={() => setSelectedId(null)}>
        {t('radar.latest')}
      </PanelAction>
    </>
  );

  const subtitle = view
    ? `${triggerTime(view, locale)} · ${t('radar.position', {
        index: String(selection.index + 1),
        count: String(views.length),
      })}`
    : undefined;

  let body;
  if (enabled === false) {
    body = (
      <div className="panel__body panel__body--empty">
        <span className="panel__empty-title">{t('radar.unavailable')}</span>
      </div>
    );
  } else if (view === null) {
    body = (
      <div className="panel__body panel__body--empty">
        <span className="panel__empty-title">{enabled === null ? t('radar.loading') : t('radar.empty')}</span>
      </div>
    );
  } else {
    const lines = summarizeRadarView(view, unitSystem);
    body = (
      <div className="panel__body radar-panel__body">
        <div className="radar-panel__picture">
          {view.picture ? (
            <RadarCanvas picture={view.picture} label={t('radar.picture.label')} />
          ) : (
            <span className="radar-panel__no-picture">{t('radar.picture.none')}</span>
          )}
        </div>
        <div
          className="radar-panel__side"
          ref={summaryRef}
          onPointerDown={dragScroll.onPointerDown}
          onPointerMove={dragScroll.onPointerMove}
          onPointerUp={dragScroll.onPointerUp}
          onPointerCancel={dragScroll.onPointerCancel}
          onClickCapture={dragScroll.onClickCapture}
        >
          <ul className="radar-panel__summary" aria-live="polite">
            {lines.map((line) => (
              <li key={line.id} className={`radar-panel__line radar-panel__line--${line.tone}`} data-line={line.id}>
                {t(line.key, line.params)}
              </li>
            ))}
          </ul>
          {view.picture ? (
            <>
              <ul className="radar-panel__legend">
                {LEGEND.map((item) => (
                  <li key={item.key} className="radar-panel__legend-item">
                    <span
                      className={`radar-panel__mark radar-panel__mark--${item.mark}`}
                      style={{ color: item.color }}
                      aria-hidden="true"
                    />
                    {t(item.key)}
                  </li>
                ))}
              </ul>
              <p className="radar-panel__note">{t('radar.replayNote')}</p>
            </>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className="panel radar-panel">
      <PanelHeader title={t('nav.radar')} subtitle={subtitle} actions={view ? actions : undefined} />
      {body}
    </div>
  );
}
