export type DateTimeFormatPreset =
  | 'timeH23'
  | 'weekdayMonthDay'
  | 'zoneShort'
  | 'isoDate'
  | 'weekdayShort'
  | 'monthDay'
  | 'monthDayYear';

interface PresetSpec {
  readonly locale: string;
  readonly options: Omit<Intl.DateTimeFormatOptions, 'timeZone'>;
}

const PRESETS: Readonly<Record<DateTimeFormatPreset, PresetSpec>> = {
  timeH23: { locale: 'en-US', options: { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } },
  weekdayMonthDay: { locale: 'en-US', options: { weekday: 'short', month: 'short', day: 'numeric' } },
  zoneShort: { locale: 'en-US', options: { hour: '2-digit', timeZoneName: 'short' } },
  isoDate: { locale: 'en-CA', options: { year: 'numeric', month: '2-digit', day: '2-digit' } },
  weekdayShort: { locale: 'en-US', options: { weekday: 'short' } },
  monthDay: { locale: 'en-US', options: { month: 'short', day: 'numeric' } },
  monthDayYear: { locale: 'en-US', options: { month: 'short', day: 'numeric', year: 'numeric' } },
};

const MAX_FORMATTER_CACHE_SIZE = 256;
const formatterCache = new Map<string, Intl.DateTimeFormat | null>();

/**
 * Returns a cached Intl.DateTimeFormat for a preset + IANA timezone, or null if the timezone is invalid.
 * Negative results are cached in the same bounded FIFO map so repeated invalid-zone lookups do not re-throw.
 */
export function getDateTimeFormatter(
  preset: DateTimeFormatPreset,
  timeZone: string,
): Intl.DateTimeFormat | null {
  const tz = timeZone.trim();
  if (!tz) return null;
  const key = `${preset}|${tz}`;
  if (formatterCache.has(key)) {
    return formatterCache.get(key) ?? null;
  }

  const spec = PRESETS[preset];
  let formatter: Intl.DateTimeFormat | null;
  try {
    formatter = new Intl.DateTimeFormat(spec.locale, { ...spec.options, timeZone: tz });
  } catch {
    formatter = null;
  }

  if (formatterCache.size >= MAX_FORMATTER_CACHE_SIZE) {
    const oldest = formatterCache.keys().next().value;
    if (oldest !== undefined) formatterCache.delete(oldest);
  }
  formatterCache.set(key, formatter);
  return formatter;
}
