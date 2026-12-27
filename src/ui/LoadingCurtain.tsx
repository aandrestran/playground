import { memo } from 'react';
import type { LoadProgress } from '@/types/terra';

interface LoadingCurtainProps {
  progress: LoadProgress;
}

export const LoadingCurtain = memo(function LoadingCurtain({ progress }: LoadingCurtainProps) {
  return (
    <div
      id="loading-curtain"
      className={`loading-curtain${progress.ready ? ' is-ready' : ''}`}
      aria-hidden={progress.ready}
    >
      <div className="loading-card">
        <div className="loading-brand">
          <span className="loading-title">TERRA</span>
          <span className="loading-pct mono">{progress.percent}%</span>
        </div>
        <div
          className="loading-track"
          role="progressbar"
          aria-label="Loading TERRA planetary assets"
          aria-valuenow={progress.percent}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuetext={
            progress.ready
              ? '100% — Orbital telemetry synchronized'
              : `${progress.percent}% — Loading ${progress.currentAsset}`
          }
        >
          <div className="loading-fill" style={{ width: `${progress.percent}%` }} />
        </div>
        <div className="loading-asset mono">
          {progress.ready ? 'Orbital telemetry synchronized' : `Loading ${progress.currentAsset}…`}
        </div>
        {progress.error && <div className="loading-error">{progress.error}</div>}
      </div>
    </div>
  );
});
