import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import '@/styles/place.css';
import type { PlacePhoto } from '@/types/terra';
import { sanitizeCommonsUrl, sanitizeImageUrl } from '@/ui/place/placeFormatters';

export interface PhotoLightboxProps {
  photos: readonly PlacePhoto[];
  initialIndex: number;
  placeTitle: string;
  openerElement?: HTMLElement | null;
  onClose: () => void;
}

function formatPhotoCaption(photo: PlacePhoto, placeTitle: string): string {
  if (photo.caption && photo.caption.trim()) return photo.caption.trim();
  if (photo.title && photo.title.trim()) {
    return photo.title
      .replace(/^File:/i, '')
      .replace(/\.[a-z0-9]+$/i, '')
      .replace(/_/g, ' ')
      .trim();
  }
  return placeTitle;
}

export const PhotoLightbox = memo(function PhotoLightbox({
  photos,
  initialIndex,
  placeTitle,
  openerElement,
  onClose,
}: PhotoLightboxProps) {
  const safeCount = photos.length;
  const clampedInitial = safeCount > 0 ? Math.max(0, Math.min(initialIndex, safeCount - 1)) : 0;

  const [activeIndex, setActiveIndex] = useState<number>(clampedInitial);
  const [failedSrcs, setFailedSrcs] = useState<ReadonlySet<string>>(() => new Set());
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const restoreTargetRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    setActiveIndex(clampedInitial);
  }, [clampedInitial]);

  // Capture opener on mount, focus close button, and restore focus to opener when closed.
  useEffect(() => {
    restoreTargetRef.current =
      openerElement ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);

    const frame = window.requestAnimationFrame(() => {
      closeBtnRef.current?.focus();
    });

    return () => {
      window.cancelAnimationFrame(frame);
      const target = restoreTargetRef.current;
      if (target && target.isConnected) {
        window.requestAnimationFrame(() => {
          if (target.isConnected) target.focus();
        });
      }
    };
  }, [openerElement]);

  const goPrev = useCallback(() => {
    if (safeCount <= 1) return;
    setActiveIndex((idx) => (idx - 1 + safeCount) % safeCount);
  }, [safeCount]);

  const goNext = useCallback(() => {
    if (safeCount <= 1) return;
    setActiveIndex((idx) => (idx + 1) % safeCount);
  }, [safeCount]);

  // Keyboard navigation (Escape / ArrowLeft / ArrowRight) and Tab focus trap.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        if (!e.repeat) onClose();
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        goPrev();
        return;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        goNext();
        return;
      }
      if (e.key === 'Tab') {
        const container = dialogRef.current;
        if (!container) return;
        const focusables = Array.from(
          container.querySelectorAll<HTMLElement>(
            'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
          ),
        ).filter((el) => el.offsetParent !== null);
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const current = document.activeElement;
        if (e.shiftKey) {
          if (current === first || !container.contains(current)) {
            e.preventDefault();
            last.focus();
          }
        } else if (current === last || !container.contains(current)) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [goNext, goPrev, onClose]);

  const currentPhoto = safeCount > 0 ? photos[Math.min(activeIndex, safeCount - 1)] : null;

  const activeSrc = useMemo(() => {
    if (!currentPhoto) return null;
    const primary = sanitizeImageUrl(currentPhoto.fullUrl);
    if (primary && !failedSrcs.has(primary)) return primary;
    const fallback = sanitizeImageUrl(currentPhoto.thumbUrl);
    if (fallback && !failedSrcs.has(fallback)) return fallback;
    return null;
  }, [currentPhoto, failedSrcs]);

  if (!currentPhoto || typeof document === 'undefined') return null;

  const caption = formatPhotoCaption(currentPhoto, placeTitle);
  const commonsUrl = sanitizeCommonsUrl(currentPhoto.commonsUrl);
  const isLoaded = activeSrc !== null && loadedSrc === activeSrc;
  const canNavigate = safeCount > 1;

  const handleImageError = () => {
    if (!activeSrc) return;
    setFailedSrcs((prev) => {
      if (prev.has(activeSrc)) return prev;
      const next = new Set(prev);
      next.add(activeSrc);
      return next;
    });
  };

  return createPortal(
    <div
      ref={dialogRef}
      data-testid="photo-lightbox"
      className="photo-lightbox-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`${placeTitle} photo viewer`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="photo-lightbox-shell">
        <div className="photo-lightbox-topbar">
          <div className="photo-lightbox-heading">
            <span className="photo-lightbox-place">{placeTitle}</span>
            <span className="photo-lightbox-counter mono">
              {activeIndex + 1} / {safeCount}
            </span>
          </div>
          <button
            ref={closeBtnRef}
            data-testid="lightbox-close-btn"
            type="button"
            className="photo-lightbox-close"
            onClick={onClose}
            aria-label="Close photo viewer"
          >
            ✕
          </button>
        </div>

        <div className="photo-lightbox-stage">
          <button
            data-testid="lightbox-prev-btn"
            type="button"
            className="photo-lightbox-nav is-prev"
            onClick={goPrev}
            disabled={!canNavigate}
            aria-label="Previous photo"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <polyline points="15 18 9 12 15 6" />
            </svg>
          </button>

          <div className="photo-lightbox-frame">
            {activeSrc ? (
              <>
                {!isLoaded && <div className="photo-lightbox-shimmer" aria-hidden="true" />}
                <img
                  key={activeSrc}
                  ref={(img) => {
                    if (img && img.complete && img.naturalWidth > 0 && loadedSrc !== activeSrc) {
                      setLoadedSrc(activeSrc);
                    }
                  }}
                  src={activeSrc}
                  alt={caption}
                  className={`photo-lightbox-img${isLoaded ? ' is-loaded' : ''}`}
                  referrerPolicy="no-referrer"
                  decoding="async"
                  onLoad={() => setLoadedSrc(activeSrc)}
                  onError={handleImageError}
                />
              </>
            ) : (
              <div className="photo-lightbox-unavailable">
                <span>Photo temporarily unavailable</span>
                <span className="photo-lightbox-unavailable-sub">{caption}</span>
              </div>
            )}
          </div>

          <button
            data-testid="lightbox-next-btn"
            type="button"
            className="photo-lightbox-nav is-next"
            onClick={goNext}
            disabled={!canNavigate}
            aria-label="Next photo"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <polyline points="9 18 15 12 9 6" />
            </svg>
          </button>
        </div>

        <div className="photo-lightbox-footer">
          <p className="photo-lightbox-caption">{caption}</p>
          <div className="photo-lightbox-footer-meta">
            {canNavigate && (
              <span className="photo-lightbox-hint mono">← / → navigate · Esc close</span>
            )}
            {commonsUrl && (
              <a
                href={commonsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="photo-lightbox-link"
              >
                Wikimedia Commons ↗
              </a>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
});
