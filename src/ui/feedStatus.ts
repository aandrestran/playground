import type { EventFeedStatus } from '@/types/terra';

/** Most informative first: a feed with items beats one still waiting, and either beats one that failed. */
const PRECEDENCE = ['live', 'cached', 'syncing'] as const;

/**
 * The status of a header over several event feeds, each of which still shows its own status: live while
 * any feed is live, then cached, then syncing, and unavailable only when every feed is.
 */
export function combinedFeedStatus(statuses: readonly EventFeedStatus[]): EventFeedStatus {
  return PRECEDENCE.find((status) => statuses.includes(status)) ?? 'unavailable';
}
