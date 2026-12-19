import { describe, expect, it } from 'vitest';
import type { EventFeedStatus } from '@/types/terra';
import { combinedFeedStatus } from '@/ui/feedStatus';

const STATUSES: readonly EventFeedStatus[] = ['syncing', 'live', 'cached', 'unavailable'];
const PAIRS = STATUSES.flatMap((usgs) => STATUSES.map((eonet) => [usgs, eonet] as const));

describe('combinedFeedStatus (the Events tab header over USGS and NASA EONET)', () => {
  it('is live while either feed is, so one feed being down does not mark the other\'s live events offline', () => {
    for (const [usgs, eonet] of PAIRS) {
      expect(combinedFeedStatus([usgs, eonet]) === 'live', `${usgs} + ${eonet}`).toBe(usgs === 'live' || eonet === 'live');
    }
  });

  it('is unavailable only when every feed is', () => {
    for (const [usgs, eonet] of PAIRS) {
      expect(combinedFeedStatus([usgs, eonet]) === 'unavailable', `${usgs} + ${eonet}`).toBe(
        usgs === 'unavailable' && eonet === 'unavailable',
      );
    }
  });

  it('is the feeds\' own status when they agree, and does not depend on their order', () => {
    for (const status of STATUSES) expect(combinedFeedStatus([status, status])).toBe(status);
    for (const [usgs, eonet] of PAIRS) expect(combinedFeedStatus([usgs, eonet])).toBe(combinedFeedStatus([eonet, usgs]));
  });

  it('prefers a feed that has items (cached) to one still syncing', () => {
    expect(combinedFeedStatus(['cached', 'syncing'])).toBe('cached');
    expect(combinedFeedStatus(['syncing', 'unavailable'])).toBe('syncing');
  });
});
