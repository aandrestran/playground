/**
 * TERRA's controls, made from the Liquid Glass components in src/components/liquid-glass.
 * Those files are copied from the kit and stay unedited: colours, sizes and labels are set here.
 *
 * The glass is tinted, not clear. Clear glass bends a picture of the page behind it, and that
 * picture cannot follow a globe that redraws every frame. Tints are opaque because the kit
 * ignores the alpha of the panel a control sits on.
 */
import { memo, useLayoutEffect, useRef, type ComponentProps, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { RangeSlider } from '@/components/liquid-glass/controls/RangeSlider';
import { Switch } from '@/components/liquid-glass/controls/Switch';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import { GlassLens } from '@/components/liquid-glass/glass-lens';
import type { LayerSettings } from '@/types/terra';
import { useIsCompactViewport } from '@/ui/useIsCompactViewport';

/** --accent-orbital. The kit's canvas controls take a colour, not a CSS variable. */
const ACCENT = '#38bdf8';

const TONES = {
  quiet: 'bg-[#1d2736] text-[#eef3f8]',
  primary: 'bg-sky-400 text-slate-950',
} as const;
type Tone = keyof typeof TONES;

/** The tint of the glass that floats over the globe: the action pill and the time pill. */
export const HUD_GLASS = 'bg-[#101824] text-[#c3cedb]';

type HudButtonProps = Omit<ComponentProps<typeof GlassButton>, 'material' | 'size' | 'tint'> & { tone?: Tone };

/** A labelled button: 32px high, 40px in the phone layout. */
export function HudButton({ tone = 'quiet', className = '', ...rest }: HudButtonProps) {
  const compact = useIsCompactViewport();
  return <GlassButton material="tinted" size={compact ? 'md' : 'sm'} className={`${TONES[tone]} !px-3 ${className}`} {...rest} />;
}

/** A round button that holds one icon. */
export function HudIconButton({ tone = 'quiet', className = '', ...rest }: HudButtonProps & { 'aria-label': string }) {
  const compact = useIsCompactViewport();
  return (
    <GlassButton
      material="tinted"
      size={compact ? 'md' : 'sm'}
      className={`${TONES[tone]} ${compact ? 'w-10' : 'w-8'} !px-0 ${className}`}
      {...rest}
    />
  );
}

export function CloseIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

/**
 * Puts attributes on the element a kit control renders, for the ones it has no prop for: an id, and
 * the name and value text a screen reader says when the visible label is ours.
 */
function useControlAttributes(root: RefObject<HTMLElement | null>, selector: string, attributes: Record<string, string>) {
  useLayoutEffect(() => {
    const control = root.current?.querySelector(selector);
    for (const [name, value] of Object.entries(attributes)) {
      if (control && control.getAttribute(name) !== value) control.setAttribute(name, value);
    }
  });
}

interface LayerSwitchProps {
  id: string;
  label: string;
  checked: boolean;
  setting: keyof LayerSettings;
  onUpdate: (patch: Partial<LayerSettings>) => void;
}

/** Memoised because a kit switch redraws its canvas on every render, and telemetry renders the drawer constantly. */
export const LayerSwitch = memo(function LayerSwitch({ id, label, checked, setting, onUpdate }: LayerSwitchProps) {
  const root = useRef<HTMLSpanElement>(null);
  const compact = useIsCompactViewport();
  useControlAttributes(root, '[role="switch"]', { id, 'aria-label': label });
  return (
    <span ref={root} className="glass-control">
      <Switch
        label=""
        size={compact ? 'md' : 'sm'}
        color={ACCENT}
        checked={checked}
        onChange={(next) => onUpdate({ [setting]: next })}
      />
    </span>
  );
});

interface HudSliderProps {
  id: string;
  label: string;
  /** The value as shown beside the label. */
  valueLabel: string;
  /** The value as a screen reader says it. */
  valueText: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  className?: string;
}

export function HudSlider({ id, label, valueLabel, valueText, className = '', ...range }: HudSliderProps) {
  const root = useRef<HTMLDivElement>(null);
  useControlAttributes(root, 'input[type="range"]', { id, 'aria-label': label, 'aria-valuetext': valueText });
  return (
    <div ref={root} className={`slider-group ${className}`}>
      <span className="slider-meta">
        <span>{label}</span>
        <span className="mono">{valueLabel}</span>
      </span>
      <div className="glass-control">
        <RangeSlider label="" showValue={false} size="sm" color={ACCENT} {...range} />
      </div>
    </div>
  );
}

interface GlassSegmentsProps<T extends string | number> {
  /** `tab` switches panels; `radio` picks a value. */
  role: 'tab' | 'radio';
  'aria-label': string;
  options: readonly { value: T; label: ReactNode; id: string; controls?: string }[];
  /** The selected option, or null when none is. */
  value: T | null;
  /** The option Tab lands on while none is selected. */
  fallback: T;
  onChange: (value: T) => void;
  className?: string;
}

/** A segmented control whose selection travels as a glass lens. GlassTabs has no ids or tab roles, so this is GlassLens on our own markup. */
export function GlassSegments<T extends string | number>({
  role,
  options,
  value,
  fallback,
  onChange,
  className = '',
  ...aria
}: GlassSegmentsProps<T>) {
  const tabStop = value ?? fallback;
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    const last = options.length - 1;
    let next: number;
    if (e.key === 'ArrowRight') next = idx === last ? 0 : idx + 1;
    else if (e.key === 'ArrowLeft') next = idx === 0 ? last : idx - 1;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = last;
    else return;
    e.preventDefault();
    onChange(options[next].value);
    document.getElementById(options[next].id)?.focus();
  };
  return (
    <div
      role={role === 'tab' ? 'tablist' : 'radiogroup'}
      aria-label={aria['aria-label']}
      data-glass-host=""
      className={`glass-segments relative isolate ${className}`}
    >
      <GlassLens value={value} orientation="horizontal" />
      {options.map((option, idx) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            id={option.id}
            type="button"
            role={role}
            tabIndex={option.value === tabStop ? 0 : -1}
            aria-selected={role === 'tab' ? selected : undefined}
            aria-checked={role === 'radio' ? selected : undefined}
            aria-controls={selected ? option.controls : undefined}
            className={`glass-segment${selected ? ' is-active' : ''}`}
            onClick={() => onChange(option.value)}
            onKeyDown={(e) => onKeyDown(e, idx)}
          >
            {selected && <span aria-hidden="true" data-glass-highlight="" className="glass-segment-highlight" />}
            <span className="glass-segment-label">{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}
