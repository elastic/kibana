/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { SCAN_FEED_PAGE_SIZE } from '@kbn/nightshift-investigations-plugin/common';
import { useKibana } from '../../../hooks/use_kibana';
import { useScans } from '../../../data/source_scan/use_scans';
import { emptyFeed, feedCap, mergeFeed, type FeedState } from './scan_feed';

/** The feed is asked every second while a scan runs. */
export const FEED_POLL_MS = 1000;
/**
 * The view hears of new finds at most this often: batches that arrive in between are folded into
 * one update, so the map adds to itself calmly instead of redrawing on every poll.
 */
export const FEED_PUBLISH_MS = 1000;
/** After the last scan ends the feed is asked for this long more, to catch the final nodes. */
export const FEED_GRACE_MS = 5000;
/** One tick pages through at most this many pages, so a huge scan cannot hold the tab. */
export const FEED_MAX_PAGES_PER_TICK = 10;

/**
 * Scans adopted into this visit's picture without having run during it: a recently finished scan
 * whose feed the server still holds. Kept outside React so any component can adopt one.
 */
let adopted: string[] = [];
const adoptedListeners = new Set<() => void>();
export const adoptSessionScans = (ids: string[]) => {
  const fresh = ids.filter((id) => !adopted.includes(id));
  if (fresh.length === 0) return;
  adopted = [...adopted, ...fresh];
  adoptedListeners.forEach((listener) => listener());
};
export const resetAdoptedSessionScans = () => {
  adopted = [];
  adoptedListeners.forEach((listener) => listener());
};
const subscribeAdopted = (listener: () => void) => {
  adoptedListeners.add(listener);
  return () => {
    adoptedListeners.delete(listener);
  };
};
const getAdopted = () => adopted;

/**
 * The scans of this visit: one running now, or seen running since the page opened, or started
 * after it opened. A scan that finished before the page was opened is not part of this picture.
 */
export const useSessionScanIds = (): string[] => {
  const { connectors } = useScans();
  const openedAt = useRef(Date.now());
  const [seen, setSeen] = useState<string[]>([]);
  const adoptedIds = useSyncExternalStore(subscribeAdopted, getAdopted);
  useEffect(() => {
    const fresh = connectors
      .map(({ latest }) => latest)
      .filter((scan) => scan.state === 'running' || Date.parse(scan.started_at) >= openedAt.current)
      .map(({ scan_id: id }) => id)
      .filter((id) => !seen.includes(id));
    if (fresh.length > 0) {
      setSeen((current) => [...current, ...fresh]);
    }
  }, [connectors, seen]);
  return useMemo(
    () => [...seen, ...adoptedIds.filter((id) => !seen.includes(id))],
    [seen, adoptedIds]
  );
};

export interface ScanFeed {
  scanIds: string[];
  feed: FeedState;
  /** Nodes the latest merge added: they fade and scale in. */
  entering: ReadonlySet<string>;
  /** Nodes a second source just added: they pulse. */
  pulsing: ReadonlySet<string>;
}

/** What the panel shows besides nodes: each scan's state and counts. An empty poll changes none. */
const scanSignature = (state: FeedState): string =>
  `${state.truncated}|${[...state.scans.values()]
    .map((scan) => `${scan.scan_id}:${scan.state}:${JSON.stringify(scan.counts)}`)
    .join(';')}`;

const NONE: ReadonlySet<string> = new Set();

/**
 * Polls the scan feed for the scans of this visit and merges what comes into one picture. It asks
 * every second while any scan runs and for 5 seconds after the last one ends, then stops. It
 * only reads: nothing here starts, stops or changes a scan.
 */
export const useScanFeed = (): ScanFeed => {
  const client = useKibana().services.nightshiftInvestigations?.investigationsClient;
  const scanIds = useSessionScanIds();
  const idsKey = scanIds.join(',');
  const [feed, setFeed] = useState<FeedState>(emptyFeed);
  const [events, setEvents] = useState<{
    entering: ReadonlySet<string>;
    pulsing: ReadonlySet<string>;
  }>({ entering: NONE, pulsing: NONE });
  const latest = useRef<FeedState>(feed);

  useEffect(() => {
    if (!client || !idsKey) {
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let quietSince: number | undefined;
    // What the view has been told so far, and what has arrived since.
    let lastPublish = -Infinity;
    let publishTimer: ReturnType<typeof setTimeout> | undefined;
    let pendingEntering = new Set<string>();
    let pendingPulsing = new Set<string>();
    const publish = () => {
      publishTimer = undefined;
      lastPublish = Date.now();
      setFeed(latest.current);
      setEvents({ entering: pendingEntering, pulsing: pendingPulsing });
      pendingEntering = new Set();
      pendingPulsing = new Set();
    };
    const schedulePublish = () => {
      if (publishTimer !== undefined) {
        return;
      }
      const wait = FEED_PUBLISH_MS - (Date.now() - lastPublish);
      if (wait <= 0) {
        publish();
      } else {
        publishTimer = setTimeout(publish, wait);
      }
    };

    const pull = async () => {
      let more = true;
      let pages = 0;
      // A full page means more waits: ask again at once, until the map is full or the tick's
      // page budget is spent (the next tick carries on from the cursor).
      while (more && !cancelled && pages < FEED_MAX_PAGES_PER_TICK) {
        pages += 1;
        const response = await client.fetch('GET /internal/nightshift/scans/_feed', {
          signal: null,
          params: {
            query: {
              scan_ids: idsKey,
              limit: SCAN_FEED_PAGE_SIZE,
              ...(latest.current.cursor ? { since: latest.current.cursor } : {}),
            },
          },
        });
        if (cancelled) {
          return;
        }
        const before = latest.current;
        const merged = mergeFeed(latest.current, response);
        latest.current = merged.state;
        if (
          merged.added.length > 0 ||
          merged.becameMulti.length > 0 ||
          scanSignature(merged.state) !== scanSignature(before)
        ) {
          merged.added.forEach((id) => pendingEntering.add(id));
          merged.becameMulti.forEach((id) => pendingPulsing.add(id));
          schedulePublish();
        }
        more =
          response.has_more &&
          merged.state.nodes.size <
            feedCap(Math.max(response.scans.length, merged.state.scans.size));
      }
    };

    const tick = async () => {
      try {
        await pull();
      } catch {
        // A failed poll is tried again; the panel is only a view.
      }
      if (cancelled) {
        return;
      }
      const running = [...latest.current.scans.values()].some(({ state }) => state === 'running');
      if (running) {
        quietSince = undefined;
      } else {
        quietSince = quietSince ?? Date.now();
      }
      if (running || Date.now() - (quietSince ?? Date.now()) < FEED_GRACE_MS) {
        timer = setTimeout(tick, FEED_POLL_MS);
      }
    };
    void tick();
    return () => {
      cancelled = true;
      if (timer) {
        clearTimeout(timer);
      }
      if (publishTimer !== undefined) {
        clearTimeout(publishTimer);
      }
    };
  }, [client, idsKey]);

  return useMemo(
    () => ({ scanIds, feed, entering: events.entering, pulsing: events.pulsing }),
    [scanIds, feed, events]
  );
};
