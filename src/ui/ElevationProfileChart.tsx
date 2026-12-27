import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import {
  computeElevationChartGeometry,
  formatSignedElevation,
  interpolateProfileAt,
} from '@/engine/elevationProfile';
import { formatCoordDD } from '@/engine/math/geo';
import type { ElevationProfile } from '@/types/terra';

interface ElevationProfileChartProps {
  profile: ElevationProfile;
  onHoverFraction?: (fraction: number | null) => void;
}

const CHART_WIDTH = 320;
const CHART_HEIGHT = 84;

export const ElevationProfileChart = memo(function ElevationProfileChart({
  profile,
  onHoverFraction,
}: ElevationProfileChartProps) {
  const uid = useId().replace(/:/g, '');
  const svgRef = useRef<SVGSVGElement>(null);
  const [hoverFraction, setHoverFraction] = useState<number | null>(null);

  const geom = useMemo(
    () => computeElevationChartGeometry(profile, CHART_WIDTH, CHART_HEIGHT, 8, 8),
    [profile],
  );

  const totalDistanceKm = profile.samples[profile.samples.length - 1]?.distanceKm ?? 0;

  const onHoverRef = useRef(onHoverFraction);
  onHoverRef.current = onHoverFraction;

  const updateCursor = useCallback((fraction: number | null) => {
    setHoverFraction(fraction);
    onHoverRef.current?.(fraction);
  }, []);

  // Clear scrub state whenever the measured arc changes or unmounts
  useEffect(() => {
    setHoverFraction(null);
    onHoverRef.current?.(null);
    return () => {
      onHoverRef.current?.(null);
    };
  }, [profile]);

  const fractionFromPointer = useCallback((clientX: number): number | null => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return null;
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  }, []);

  const handlePointerMove = useCallback(
    (e: PointerEvent<SVGSVGElement>) => {
      const f = fractionFromPointer(e.clientX);
      if (f !== null) updateCursor(f);
    },
    [fractionFromPointer, updateCursor],
  );

  const handlePointerDown = useCallback(
    (e: PointerEvent<SVGSVGElement>) => {
      const f = fractionFromPointer(e.clientX);
      if (f !== null) updateCursor(f);
    },
    [fractionFromPointer, updateCursor],
  );

  const handlePointerLeave = useCallback(() => {
    updateCursor(null);
  }, [updateCursor]);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<SVGSVGElement>) => {
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        const next = Math.min(1, (hoverFraction ?? -0.025) + 0.025);
        updateCursor(next);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        const next = Math.max(0, (hoverFraction ?? 1.025) - 0.025);
        updateCursor(next);
      } else if (e.key === 'Home') {
        e.preventDefault();
        updateCursor(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        updateCursor(1);
      }
    },
    [hoverFraction, updateCursor],
  );

  const activeSample = useMemo(
    () => (hoverFraction !== null ? interpolateProfileAt(profile, hoverFraction) : null),
    [hoverFraction, profile],
  );
  const activeXY = activeSample ? geom.toCoords(activeSample.t, activeSample.elevationM) : null;

  const summaryLabel = profile.crossesCoast
    ? `Land ${profile.landPct}% · Ocean ${profile.oceanPct}%`
    : profile.landPct === 100
      ? '100% Land'
      : '100% Ocean';

  const peakLabel =
    profile.maxElevationSample.elevationM > 0
      ? `Peak ${formatSignedElevation(profile.maxElevationSample.elevationM)}`
      : `High ${formatSignedElevation(profile.maxElevationSample.elevationM)}`;
  const minLabel =
    profile.minElevationSample.elevationM < 0
      ? `Depth ${formatSignedElevation(profile.minElevationSample.elevationM)}`
      : `Low ${formatSignedElevation(profile.minElevationSample.elevationM)}`;

  const clipLandId = `elev-clip-land-${uid}`;
  const clipOceanId = `elev-clip-ocean-${uid}`;
  const gradLandId = `elev-grad-land-${uid}`;
  const gradOceanId = `elev-grad-ocean-${uid}`;
  const gradStrokeId = `elev-grad-stroke-${uid}`;

  return (
    <div
      id="measure-elevation-profile"
      className="elevation-profile"
      data-testid="measure-elevation-profile"
    >
      <div className="elevation-profile-head">
        <span className="metric-label">Elevation &amp; Bathymetry</span>
        <span
          className={`elevation-profile-readout mono${activeSample ? ' is-scrubbing' : ''}`}
          data-testid="elevation-profile-readout"
        >
          {activeSample ? (
            <>
              {Math.round(activeSample.distanceKm).toLocaleString('en-US')} km ·{' '}
              <strong>{formatSignedElevation(activeSample.elevationM)}</strong> ·{' '}
              {activeSample.isOcean ? 'Ocean' : 'Land'}
            </>
          ) : (
            summaryLabel
          )}
        </span>
      </div>

      <svg
        ref={svgRef}
        id="measure-elevation-svg"
        className="elevation-profile-svg"
        viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
        preserveAspectRatio="xMidYMid meet"
        role="slider"
        tabIndex={0}
        aria-label="Route elevation and bathymetry profile"
        aria-valuemin={0}
        aria-valuemax={Math.round(totalDistanceKm)}
        aria-valuenow={activeSample ? Math.round(activeSample.distanceKm) : 0}
        aria-valuetext={
          activeSample
            ? `${Math.round(activeSample.distanceKm).toLocaleString('en-US')} km, ${formatSignedElevation(activeSample.elevationM)}, ${activeSample.isOcean ? 'Ocean' : 'Land'}`
            : `${summaryLabel}, ${peakLabel}, ${minLabel}`
        }
        onPointerMove={handlePointerMove}
        onPointerDown={handlePointerDown}
        onPointerLeave={handlePointerLeave}
        onKeyDown={handleKeyDown}
        onBlur={handlePointerLeave}
      >
        <defs>
          <clipPath id={clipLandId}>
            <rect x="0" y="0" width={CHART_WIDTH} height={geom.seaLevelY} />
          </clipPath>
          <clipPath id={clipOceanId}>
            <rect
              x="0"
              y={geom.seaLevelY}
              width={CHART_WIDTH}
              height={Math.max(0, CHART_HEIGHT - geom.seaLevelY)}
            />
          </clipPath>
          <linearGradient
            id={gradLandId}
            x1="0"
            y1="0"
            x2="0"
            y2={Math.max(1, geom.seaLevelY)}
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#fbbf24" stopOpacity="0.44" />
            <stop offset="45%" stopColor="#34d399" stopOpacity="0.34" />
            <stop offset="100%" stopColor="#10b981" stopOpacity="0.1" />
          </linearGradient>
          <linearGradient
            id={gradOceanId}
            x1="0"
            y1={geom.seaLevelY}
            x2="0"
            y2={CHART_HEIGHT}
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#1d4ed8" stopOpacity="0.46" />
          </linearGradient>
          <linearGradient
            id={gradStrokeId}
            x1="0"
            y1="0"
            x2="0"
            y2={CHART_HEIGHT}
            gradientUnits="userSpaceOnUse"
          >
            <stop offset={`${(geom.seaLevelRatio * 100).toFixed(2)}%`} stopColor="#34d399" />
            <stop offset={`${(geom.seaLevelRatio * 100).toFixed(2)}%`} stopColor="#38bdf8" />
          </linearGradient>
        </defs>

        {/* 0 m Sea-Level Datum */}
        <line
          x1="0"
          y1={geom.seaLevelY}
          x2={CHART_WIDTH}
          y2={geom.seaLevelY}
          stroke="rgba(148, 163, 184, 0.36)"
          strokeWidth="1"
          strokeDasharray="3 3"
        />
        <text
          x="4"
          y={geom.seaLevelY > 14 ? geom.seaLevelY - 3 : geom.seaLevelY + 10}
          className="elevation-datum-label mono"
        >
          0m
        </text>

        {/* Above-sea-level topographic fill & below-sea-level bathymetry fill */}
        <path d={geom.areaPath} fill={`url(#${gradLandId})`} clipPath={`url(#${clipLandId})`} />
        <path d={geom.areaPath} fill={`url(#${gradOceanId})`} clipPath={`url(#${clipOceanId})`} />

        {/* Profile elevation line */}
        <polyline
          points={geom.polylinePoints}
          fill="none"
          stroke={`url(#${gradStrokeId})`}
          strokeWidth="1.75"
          strokeLinejoin="round"
          strokeLinecap="round"
        />

        {/* Subtle peak & trench dots */}
        {profile.maxElevationSample.elevationM > 100 && (
          <circle
            cx={geom.maxPoint.x}
            cy={geom.maxPoint.y}
            r="2.4"
            fill="#6ee7b7"
            stroke="#0b111b"
            strokeWidth="0.9"
          />
        )}
        {profile.minElevationSample.elevationM < -200 && (
          <circle
            cx={geom.minPoint.x}
            cy={geom.minPoint.y}
            r="2.4"
            fill="#7dd3fc"
            stroke="#0b111b"
            strokeWidth="0.9"
          />
        )}

        {/* Active 3D-synced scrub crosshair */}
        {activeXY && (
          <g className="elevation-cursor">
            <line
              x1={activeXY.x}
              y1="2"
              x2={activeXY.x}
              y2={CHART_HEIGHT - 2}
              stroke="rgba(251, 191, 36, 0.72)"
              strokeWidth="1"
              strokeDasharray="2 2"
            />
            <circle cx={activeXY.x} cy={activeXY.y} r="5.5" fill="rgba(251, 191, 36, 0.28)" />
            <circle
              cx={activeXY.x}
              cy={activeXY.y}
              r="2.8"
              fill="#fde68a"
              stroke="#0b111b"
              strokeWidth="1"
            />
          </g>
        )}
      </svg>

      <div className="elevation-profile-foot mono" data-testid="elevation-profile-extrema">
        <span className="elevation-peak">{peakLabel}</span>
        <span className="elevation-hint">
          {activeSample
            ? `${formatCoordDD(activeSample.lat, 'N', 'S', 1)}, ${formatCoordDD(activeSample.lon, 'E', 'W', 1)}`
            : 'Scrub to inspect 3D arc'}
        </span>
        <span className="elevation-depth">{minLabel}</span>
      </div>
    </div>
  );
});
