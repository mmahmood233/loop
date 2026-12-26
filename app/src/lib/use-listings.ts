import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { personalFeed } from './ai';
import { listingsByIds, PAGE, searchListings } from './api';
import { errorText } from './format';
import type { Filters, Listing } from './types';

let version = 0;
const watchers = new Set<() => void>();
const watch = (changed: () => void) => { watchers.add(changed); return () => { watchers.delete(changed); }; };

/** Call after changing what the personal feed is based on, so open feeds reload. */
export function feedChanged() {
  version++;
  watchers.forEach((changed) => changed());
}

/**
 * Paged listings for a set of filters. Results from superseded searches are ignored.
 * With `personal`, items come in the order picked for this person, or newest first when there is nothing to go on yet.
 */
export function useListings(filters: Filters, personal = false) {
  const feed = useSyncExternalStore(watch, () => version, () => version);
  const key = JSON.stringify({ filters, personal: personal && feed + 1 });
  const [state, setState] = useState<{ items: Listing[]; status: 'loading' | 'ready' | 'refreshing' | 'error'; error?: string; personal?: boolean }>({ items: [], status: 'loading' });
  const run = useRef(0);
  const page = useRef({ next: 0, busy: false, done: false, ids: null as string[] | null });

  async function load(reset: boolean, refreshing = false) {
    if (!reset && (page.current.busy || page.current.done)) return;
    const id = reset ? ++run.current : run.current;
    if (reset) {
      page.current = { next: 0, busy: true, done: false, ids: null };
      setState((s) => ({ items: refreshing ? s.items : [], status: refreshing ? 'refreshing' : 'loading' }));
    }
    page.current.busy = true;
    try {
      const ids = reset && personal ? await personalFeed() : page.current.ids;
      if (id !== run.current) return;
      const { next } = page.current;
      const rows = ids ? await listingsByIds(ids.slice(next * PAGE, (next + 1) * PAGE)) : await searchListings(filters, next);
      if (id !== run.current) return;
      page.current = { next: next + 1, busy: false, done: ids ? (next + 1) * PAGE >= ids.length : rows.length < PAGE, ids };
      setState((s) => {
        const seen = new Set(reset ? [] : s.items.map((l) => l.id));
        return { items: [...(reset ? [] : s.items), ...rows.filter((l) => !seen.has(l.id))], status: 'ready', personal: !!ids };
      });
    } catch (error) {
      if (id !== run.current) return;
      page.current.busy = false;
      setState((s) => ({ ...s, status: 'error', error: errorText(error) }));
    }
  }

  useEffect(() => {
    void load(true);
    return () => { run.current++; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return { ...state, refresh: () => load(true, true), more: () => load(false) };
}
