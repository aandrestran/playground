import { describe, expect, it } from 'vitest';
import { finishSync, itemsToShow, NOT_LOADED, startSync } from '@/engine/eventFeeds';
import type { EventFeed } from '@/types/terra';

type Feed = EventFeed<string>;
type Outcome = readonly string[] | null;

const A = ['quake-a', 'quake-b'] as const;
const B = ['quake-c'] as const;
const NONE: readonly string[] = [];

describe('event feed transitions', () => {
  const feeds: [string, Feed][] = [
    ['syncing', NOT_LOADED],
    ['unavailable', { status: 'unavailable' }],
    ['live', { status: 'live', items: A }],
    ['live with no events', { status: 'live', items: NONE }],
    ['cached', { status: 'cached', items: A }],
  ];

  it.each(feeds)('a %s feed keeps showing what it has while a sync runs', (_, feed) => {
    expect(startSync(feed)).toEqual(feed.status === 'unavailable' ? NOT_LOADED : feed);
  });

  it.each(feeds)('a %s feed goes live with whatever a successful sync returns, even no events', (_, feed) => {
    expect(finishSync(feed, B)).toEqual({ status: 'live', items: B });
    expect(finishSync(feed, NONE)).toEqual({ status: 'live', items: NONE });
  });

  it.each(feeds)('a failed sync leaves a %s feed cached if it ever loaded, else unavailable', (_, feed) => {
    const loaded = feed.status === 'live' || feed.status === 'cached';
    expect(finishSync(feed, null)).toEqual(loaded ? { status: 'cached', items: feed.items } : { status: 'unavailable' });
  });
});

/** Every sequence of sync outcomes up to `length`, from these choices. */
function* histories(choices: readonly Outcome[], length: number): Generator<Outcome[]> {
  if (length === 0) return;
  for (const first of choices) {
    yield [first];
    for (const rest of histories(choices, length - 1)) yield [first, ...rest];
  }
}

describe('a feed over any history of syncs', () => {
  const all = [...histories([A, B, NONE, null], 4)];

  it(`never shows items it did not get, and says which copy it shows (${all.length} histories)`, () => {
    for (const history of all) {
      let feed: Feed = NOT_LOADED;
      let lastGood: Outcome = null;
      for (const outcome of history) {
        const during: Feed = startSync(feed);
        // While syncing, the feed shows the last good copy, or says it is syncing.
        if (lastGood === null) expect(during, JSON.stringify(history)).toEqual(NOT_LOADED);
        else expect(itemsToShow(during), JSON.stringify(history)).toBe(lastGood);

        feed = finishSync(during, outcome);
        if (outcome !== null) lastGood = outcome;
        const expected: Feed =
          outcome !== null
            ? { status: 'live', items: outcome }
            : lastGood !== null
              ? { status: 'cached', items: lastGood }
              : { status: 'unavailable' };
        expect(feed, JSON.stringify(history)).toEqual(expected);
      }
    }
  });
});
