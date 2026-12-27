import { memo, useEffect, useRef } from 'react';
import { JOURNEYS, type JourneyPosition } from '@/data/journeys';
import { formatCoordDD } from '@/engine/math/geo';
import type { GeoLocation } from '@/types/terra';
import '@/styles/explore.css';

export function BookmarkIcon({ filled = false }: { filled?: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4.5L5 21V4a1 1 0 0 1 1-1Z" />
    </svg>
  );
}

function JourneyIcon({ id }: { id: string }) {
  return (
    <svg width="34" height="34" viewBox="0 0 36 36" fill="none" stroke="currentColor"
      strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {id === 'pacific' ? (
        <>
          <path d="M4 27l11-15h6l11 15ZM11 18l5 2 3-3 6 1.5M15 8l-1-2m6 2 2-3" />
          <path d="M5 30h26" opacity=".45" />
        </>
      ) : id === 'latitude' ? (
        <>
          <circle cx="18" cy="18" r="13" />
          <path d="M5 18h26M8 10.5q10 3 20 0M8 25.5q10-3 20 0" />
          <ellipse cx="18" cy="18" rx="6" ry="13" opacity=".65" />
        </>
      ) : (
        <>
          <circle cx="18" cy="18" r="10" />
          <ellipse cx="18" cy="18" rx="17" ry="5" transform="rotate(-38 18 18)" />
          <circle cx="30" cy="6.5" r="2" fill="currentColor" />
        </>
      )}
    </svg>
  );
}

export interface ExplorePanelProps {
  saved: GeoLocation[];
  onVisit: (place: GeoLocation) => void;
  onRemove: (place: GeoLocation) => void;
  onJourney: (position: JourneyPosition) => void;
}

export const ExplorePanel = memo(function ExplorePanel({ saved, onVisit, onRemove, onJourney }: ExplorePanelProps) {
  return (
    <>
      <span className="section-label">Guided journeys</span>
      <div className="explore-journeys">
        {JOURNEYS.map((journey) => (
          <button key={journey.id} id={'journey-' + journey.id} type="button"
            className="explore-journey" onClick={() => onJourney({ journey, index: 0 })}>
            <JourneyIcon id={journey.id} />
            <span className="explore-place-label">
              <strong>{journey.title}</strong>
              <span>{journey.stops.length} stops · {journey.route}</span>
            </span>
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <path d="M5 3l5 5-5 5" />
            </svg>
          </button>
        ))}
      </div>
      <span className="section-label">Saved places · {saved.length}</span>
      {saved.length === 0 ? (
        <p className="explore-empty">Select a place and use the bookmark to keep it in this browser.</p>
      ) : (
        <ul className="saved-places" aria-label="Saved places">
          {saved.map((place) => (
            <li key={place.id}>
              <button type="button" className="explore-place-label" onClick={() => onVisit(place)}>
                <strong>{place.name}</strong>
                <span>
                  {place.source === 'coordinates' && place.name.includes('°')
                    ? 'Custom coordinates'
                    : [place.country, formatCoordDD(place.lat, 'N', 'S', 2) + ' ' + formatCoordDD(place.lon, 'E', 'W', 2)]
                        .filter(Boolean).join(' · ')}
                </span>
              </button>
              <button type="button" className="bookmark-btn is-saved" title="Remove from saved places"
                aria-label={'Remove ' + place.name + ' from saved places'} onClick={() => onRemove(place)}>
                <BookmarkIcon filled />
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
});

interface JourneyGuideProps {
  position: JourneyPosition;
  onJourney: (position: JourneyPosition | null) => void;
}

export const JourneyGuide = memo(function JourneyGuide({ position: { journey, index }, onJourney }: JourneyGuideProps) {
  const next = useRef<HTMLButtonElement>(null);
  const last = index === journey.stops.length - 1;
  useEffect(() => {
    next.current?.focus();
  }, [journey.id, index]);
  return (
    <section className="journey-guide" aria-label="Guided journey">
      <div id="journey-heading" className="journey-heading">
        <strong>{journey.title}</strong>
        <span className="mono">Stop {index + 1} of {journey.stops.length}</span>
      </div>
      <p id="journey-note">{journey.stops[index].note}</p>
      <div className="journey-actions">
        {!last && <button type="button" className="journey-end" onClick={() => onJourney(null)}>End journey</button>}
        <button type="button" disabled={!index} onClick={() => onJourney({ journey, index: index - 1 })}>Back</button>
        <button type="button" ref={next} aria-describedby="inspector-place-title journey-heading journey-note"
          onClick={() => onJourney(last ? null : { journey, index: index + 1 })}>
          {last ? 'Finish' : 'Next stop'}
        </button>
      </div>
    </section>
  );
});
