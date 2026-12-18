import type { EventFeed, LiveEarthquake, LiveNaturalEvent, PlanetaryEventSelection } from '@/types/terra';

/** Where every event feed starts: nothing loaded yet. */
export const NOT_LOADED = { status: 'syncing' } as const satisfies EventFeed<never>;

/** At the start of a sync, a feed with nothing to show says it is syncing; a loaded feed keeps its items. */
export function startSync<T>(feed: EventFeed<T>): EventFeed<T> {
  return feed.status === 'unavailable' ? NOT_LOADED : feed;
}

/**
 * After a sync, given the provider's list or null when it did not answer. A fresh list is live; a
 * failed sync keeps the last good copy, marked cached, and a feed that never loaded is unavailable.
 */
export function finishSync<T>(feed: EventFeed<T>, fetched: readonly T[] | null): EventFeed<T> {
  if (fetched !== null) return { status: 'live', items: fetched };
  if (feed.status === 'live' || feed.status === 'cached') return { status: 'cached', items: feed.items };
  return { status: 'unavailable' };
}

/**
 * The items to draw or list: none until the feed has loaded. Not for counting: an empty result can
 * mean a feed that never answered, so read the feed's status before saying "0".
 */
export function itemsToShow<T>(feed: EventFeed<T>): readonly T[] {
  return feed.status === 'live' || feed.status === 'cached' ? feed.items : [];
}

/** The event with this id in the loaded feeds, earthquakes first, or null when neither has it. */
export function findEvent(
  id: string,
  feeds: { readonly earthquakes: EventFeed<LiveEarthquake>; readonly naturalEvents: EventFeed<LiveNaturalEvent> },
): PlanetaryEventSelection | null {
  const quake = itemsToShow(feeds.earthquakes).find((item) => item.id === id);
  if (quake) return { kind: 'earthquake', event: quake };
  const natural = itemsToShow(feeds.naturalEvents).find((item) => item.id === id);
  return natural ? { kind: 'natural', event: natural } : null;
}
