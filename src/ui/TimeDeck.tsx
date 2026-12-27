import { memo, useEffect, useMemo, useRef } from 'react';
import { getYearSeasons } from '@/engine/AstronomySystem';
import { formatCoordDD } from '@/engine/math/geo';

interface TimeDeckProps {
  simulationDateMs: number;
  isLiveUtc: boolean;
  isPlaying: boolean;
  timeScale: number;
  subsolarLat: number;
  subsolarLon: number;
  expanded: boolean;
  onToggleExpanded: () => void;
  onSetLiveUtc: () => void;
  onTogglePlay: () => void;
  onSetTimeScale: (scale: number) => void;
  onScrubDateMs: (dateMs: number) => void;
  onJumpNextEclipse?: () => void;
}

const SPEED_OPTIONS = [
  { label: '1×', scale: 1 },
  { label: '60×', scale: 60 },
  { label: '1K×', scale: 1000 },
  { label: '10K×', scale: 10000 },
];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const SEASON_MATCH_WINDOW_MS = 12 * 3_600_000;

function getDayOfYearUtc(d: Date): number {
  const start = Date.UTC(d.getUTCFullYear(), 0, 1);
  return Math.floor((d.getTime() - start) / 86_400_000) + 1;
}

function getDaysInYearUtc(year: number): number {
  return Math.round((Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 86_400_000);
}

/**
 * Collapsible 1-row bottom time pill:
 *   [● status] [Play/Pause] [single authoritative #utc-clock] [LIVE] [▴ expand]
 * The upward #time-popover hosts speeds, the two scrub sliders, astronomical jumps and the subsolar point.
 */
export const TimeDeck = memo(function TimeDeck({
  simulationDateMs,
  isLiveUtc,
  isPlaying,
  timeScale,
  subsolarLat,
  subsolarLon,
  expanded,
  onToggleExpanded,
  onSetLiveUtc,
  onTogglePlay,
  onSetTimeScale,
  onScrubDateMs,
  onJumpNextEclipse,
}: TimeDeckProps) {
  const popoverRef = useRef<HTMLDivElement>(null);
  const d = new Date(simulationDateMs);
  const utcMinutes = d.getUTCHours() * 60 + d.getUTCMinutes();
  const year = d.getUTCFullYear();
  const daysInYear = getDaysInYearUtc(year);
  const dayOfYear = Math.min(daysInYear, Math.max(1, getDayOfYearUtc(d)));
  const dateLabel = `${MONTHS[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2, '0')}, ${year}`;
  const timeLabel = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} UTC`;
  const isoDate = d.toISOString().slice(0, 10);
  const isoTime = d.toISOString().slice(11, 19);
  const statusLabel = isLiveUtc ? 'Live' : isPlaying ? `Simulating ${timeScale.toLocaleString()}×` : 'Paused';

  const seasonJumps = useMemo(() => {
    const s = getYearSeasons(year);
    if (!s) return [];
    return [
      { id: 'mar', label: 'Mar Eq', full: 'March Equinox', ms: s.marEquinoxMs },
      { id: 'jun', label: 'Jun Sol', full: 'June Solstice', ms: s.junSolsticeMs },
      { id: 'sep', label: 'Sep Eq', full: 'September Equinox', ms: s.sepEquinoxMs },
      { id: 'dec', label: 'Dec Sol', full: 'December Solstice', ms: s.decSolsticeMs },
    ];
  }, [year]);

  useEffect(() => {
    if (!expanded) return;
    const first =
      popoverRef.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]') ??
      popoverRef.current?.querySelector<HTMLButtonElement>('button');
    first?.focus({ preventScroll: true });
  }, [expanded]);

  const handleTimeScrub = (minutes: number) => {
    const clampedMinutes = Math.min(1439, Math.max(0, Math.round(minutes)));
    const next = new Date(simulationDateMs);
    next.setUTCHours(Math.floor(clampedMinutes / 60), clampedMinutes % 60, 0, 0);
    onScrubDateMs(next.getTime());
  };

  const handleDayScrub = (day: number) => {
    const clampedDay = Math.min(daysInYear, Math.max(1, Math.round(day)));
    const startOfYear = Date.UTC(year, 0, 1);
    const timeOfDayMs =
      ((d.getUTCHours() * 60 + d.getUTCMinutes()) * 60 + d.getUTCSeconds()) * 1000 +
      d.getUTCMilliseconds();
    const nextMs = startOfYear + (clampedDay - 1) * 86_400_000 + timeOfDayMs;
    onScrubDateMs(nextMs);
  };

  return (
    <div className="time-anchor hud-interactive" data-hud-overlay-root="time">
      {expanded && (
        <div
          id="time-popover"
          ref={popoverRef}
          className="hud-popover time-popover glass-panel"
          role="group"
          aria-label="Time travel controls"
        >
          <div className="time-popover-row">
            <span className="time-popover-label">Speed</span>
            <div className="segments" role="group" aria-label="Simulation speed">
              {SPEED_OPTIONS.map((opt) => {
                const isSelectedSpeed = !isLiveUtc && timeScale === opt.scale;
                return (
                  <button
                    key={opt.scale}
                    id={`speed-${opt.scale}`}
                    type="button"
                    className={`segment mono${isSelectedSpeed ? ' is-active' : ''}`}
                    aria-pressed={isSelectedSpeed}
                    onClick={() => onSetTimeScale(opt.scale)}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <label className="slider-group">
            <span className="slider-meta">
              <span>Time of day</span>
              <span className="mono">{timeLabel}</span>
            </span>
            <input
              id="scrub-time-of-day"
              type="range"
              className="terra-range"
              min={0}
              max={1439}
              step={1}
              value={utcMinutes}
              aria-valuetext={timeLabel}
              onChange={(e) => handleTimeScrub(Number(e.target.value))}
            />
          </label>

          <label className="slider-group">
            <span className="slider-meta">
              <span>Season · day of year</span>
              <span className="mono">
                {dateLabel} · Day {dayOfYear}
              </span>
            </span>
            <input
              id="scrub-day-of-year"
              type="range"
              className="terra-range"
              min={1}
              max={daysInYear}
              step={1}
              value={dayOfYear}
              aria-valuetext={`${dateLabel} (Day ${dayOfYear} of ${daysInYear})`}
              onChange={(e) => handleDayScrub(Number(e.target.value))}
            />
          </label>

          {(seasonJumps.length > 0 || onJumpNextEclipse) && (
            <div className="time-popover-row time-jump-row">
              <span className="time-popover-label">Jump</span>
              <div className="time-jump-chips" role="group" aria-label="Astronomical events">
                {seasonJumps.map((ev) => {
                  const isActive = Math.abs(simulationDateMs - ev.ms) <= SEASON_MATCH_WINDOW_MS;
                  const evDate = new Date(ev.ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
                  return (
                    <button
                      key={ev.id}
                      id={`jump-season-${ev.id}`}
                      type="button"
                      className={`time-jump-chip mono${isActive ? ' is-active' : ''}`}
                      aria-pressed={isActive}
                      title={`${ev.full} · ${evDate}`}
                      onClick={() => onScrubDateMs(ev.ms)}
                    >
                      {ev.label}
                    </button>
                  );
                })}
                {onJumpNextEclipse && (
                  <button
                    id="jump-next-eclipse"
                    type="button"
                    className="time-jump-chip is-eclipse mono"
                    title="Jump to the next total or annular solar eclipse and frame the lunar shadow"
                    onClick={onJumpNextEclipse}
                  >
                    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                      <circle cx="8" cy="8" r="5.6" stroke="currentColor" strokeWidth="1.5" />
                      <circle cx="8" cy="8" r="3.9" fill="currentColor" />
                    </svg>
                    <span>Eclipse</span>
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="time-popover-foot mono">
            <span>Subsolar point</span>
            <span>
              {formatCoordDD(subsolarLat, 'N', 'S', 1)}, {formatCoordDD(subsolarLon, 'E', 'W', 1)}
            </span>
          </div>
        </div>
      )}

      <section className="time-pill glass-panel" aria-label="Simulation time">
        <span
          className={`time-status-dot${isLiveUtc ? ' is-live' : isPlaying ? ' is-running' : ''}`}
          role="img"
          aria-label={statusLabel}
          title={statusLabel}
        />
        <button
          id="time-play-pause-btn"
          type="button"
          className="time-icon-btn"
          aria-pressed={isPlaying}
          onClick={onTogglePlay}
          aria-label={isPlaying ? 'Pause simulation' : 'Play simulation'}
          title="Play / Pause (Space)"
        >
          {isPlaying ? (
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <rect x="6" y="5" width="4" height="14" rx="1" />
              <rect x="14" y="5" width="4" height="14" rx="1" />
            </svg>
          ) : (
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M7 5v14l12-7z" />
            </svg>
          )}
        </button>

        <time id="utc-clock" className="utc-clock mono" dateTime={d.toISOString()} aria-live="off">
          <span className="utc-clock-date">{isoDate} </span>
          <span className="utc-clock-time">{isoTime}</span>
          <span className="utc-clock-zone"> UTC</span>
        </time>

        <button
          id="time-live-btn"
          type="button"
          className={`live-chip mono${isLiveUtc ? ' is-live' : ''}`}
          aria-pressed={isLiveUtc}
          onClick={onSetLiveUtc}
          title={isLiveUtc ? 'Synced to live UTC' : 'Return to live UTC time'}
        >
          {isLiveUtc ? 'LIVE' : '↺ LIVE'}
        </button>

        <button
          id="time-expand-btn"
          type="button"
          className={`time-icon-btn${expanded ? ' is-active' : ''}`}
          aria-expanded={expanded}
          aria-controls="time-popover"
          aria-label={expanded ? 'Hide time controls' : 'Show time controls'}
          title="Speed, time of day & season"
          onClick={onToggleExpanded}
        >
          <svg
            className="time-expand-chevron"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            aria-hidden="true"
          >
            <path d="m6 15 6-6 6 6" />
          </svg>
        </button>
      </section>
    </div>
  );
});
