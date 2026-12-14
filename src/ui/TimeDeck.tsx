interface TimeDeckProps {
  simulationDateMs: number;
  isLiveUtc: boolean;
  isPlaying: boolean;
  timeScale: number;
  onSetLiveUtc: () => void;
  onTogglePlay: () => void;
  onSetTimeScale: (scale: number) => void;
  onScrubDateMs: (dateMs: number) => void;
}

const SPEED_OPTIONS = [
  { label: '1×', scale: 1 },
  { label: '60×', scale: 60 },
  { label: '1K×', scale: 1000 },
  { label: '10K×', scale: 10000 },
];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function getDayOfYearUtc(d: Date): number {
  const start = Date.UTC(d.getUTCFullYear(), 0, 1);
  return Math.floor((d.getTime() - start) / 86_400_000) + 1;
}

function getDaysInYearUtc(year: number): number {
  return Math.round((Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 86_400_000);
}

export function TimeDeck({
  simulationDateMs,
  isLiveUtc,
  isPlaying,
  timeScale,
  onSetLiveUtc,
  onTogglePlay,
  onSetTimeScale,
  onScrubDateMs,
}: TimeDeckProps) {
  const d = new Date(simulationDateMs);
  const utcMinutes = d.getUTCHours() * 60 + d.getUTCMinutes();
  const year = d.getUTCFullYear();
  const daysInYear = getDaysInYearUtc(year);
  const dayOfYear = Math.min(daysInYear, Math.max(1, getDayOfYearUtc(d)));
  const dateLabel = `${MONTHS[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2, '0')}, ${year}`;
  const timeLabel = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} UTC`;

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
    <section className="time-deck glass-panel hud-interactive" aria-label="Astronomical time controls">
      <div className="time-deck-top">
        <div className="time-transport">
          <button
            id="time-live-btn"
            type="button"
            className={`pill-btn mono${isLiveUtc ? ' is-live' : ''}`}
            aria-pressed={isLiveUtc}
            onClick={onSetLiveUtc}
            title="Sync to live UTC time"
          >
            LIVE
          </button>

          <button
            id="time-play-pause-btn"
            type="button"
            className="pill-btn"
            aria-pressed={isPlaying}
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pause simulation' : 'Play simulation'}
            title="Play / Pause (Space)"
          >
            {isPlaying ? 'Pause' : 'Play'}
          </button>

          {SPEED_OPTIONS.map((opt) => {
            const isSelectedSpeed = !isLiveUtc && timeScale === opt.scale;
            return (
              <button
                key={opt.scale}
                id={`speed-${opt.scale}`}
                type="button"
                className={`pill-btn mono${isSelectedSpeed ? ' is-active' : ''}`}
                aria-pressed={isSelectedSpeed}
                onClick={() => onSetTimeScale(opt.scale)}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <div className="time-date-readout mono">
          <span>{dateLabel}</span>
          <span>·</span>
          <span>{timeLabel}</span>
        </div>
      </div>

      <div className="time-sliders">
        <label className="slider-group">
          <span className="slider-meta">
            <span>Solar Time of Day</span>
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
            <span>Season / Axial Tilt</span>
            <span className="mono">Day {dayOfYear}</span>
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
      </div>
    </section>
  );
}
