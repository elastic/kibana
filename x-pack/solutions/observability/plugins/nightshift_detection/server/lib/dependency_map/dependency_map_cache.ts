/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { injectable } from 'inversify';
import type {
  DependencyCoverage,
  DependencyEdge,
  DependencyPartialReason,
} from '../../../common/dependency_map';
import { joinKey, KEY_SEPARATOR } from './constants';

/** One source's map as last read. */
export interface CachedMap {
  edges: DependencyEdge[];
  /**
   * The service nodes of the topology the edges come from, with or without an edge, so a service
   * with none can be told from a name the topology does not have. Kept with the edges, so a stale
   * map serves the nodes it was built with.
   */
  services: ReadonlySet<string>;
  /**
   * Never `unavailable`. A refresh that is not complete leaves the last complete map in place,
   * marked `partial`.
   */
  coverage: Exclude<DependencyCoverage, 'unavailable'>;
  /** Why the map is `partial`; unset when it is `complete`. */
  reason?: DependencyPartialReason;
  /** Epoch milliseconds the map was read. */
  observedAt: number;
  /** Epoch milliseconds of the last read that was complete, when this map comes from one. */
  completeAt?: number;
}

/** What the cache holds for one source of one space. */
export interface CacheEntry {
  map?: CachedMap;
  /** Until when the entry is served without a refresh, epoch milliseconds. */
  freshUntil: number;
  /** Refreshes in a row that were not complete; the retry waits longer after each. */
  failures?: number;
  /** The source is not an enabled source of the space; its look is recorded once, not every time. */
  unlisted?: boolean;
  /** The refresh in flight, shared by every caller that finds the entry stale. */
  refreshing?: Promise<void>;
}

const keyOf = (spaceId: string, sourceId: string): string => joinKey(spaceId, sourceId);

/**
 * The service dependency maps read so far, by space and source. It lives in memory: nothing is
 * stored, so each Kibana node reads its own and a restart starts empty. Bound as a singleton, so
 * the maps outlive the per-tick scopes that read them.
 */
@injectable()
export class DependencyMapCache {
  private readonly entries = new Map<string, CacheEntry>();

  get(spaceId: string, sourceId: string): CacheEntry | undefined {
    return this.entries.get(keyOf(spaceId, sourceId));
  }

  set(spaceId: string, sourceId: string, entry: CacheEntry): void {
    this.entries.set(keyOf(spaceId, sourceId), entry);
  }

  /**
   * Drops the space's entries for every source not in `listedSourceIds`. An entry whose refresh is
   * in flight stays: dropping it would let the next caller start a second refresh and reset its
   * backoff; the refresh settles it, and a later eviction drops it. An `unlisted` marker stays
   * while it is fresh, as dropping it would repeat the source's note at every other source's
   * refresh; once `now` is past its `freshUntil` it is dropped, so the cache holds no marker for a
   * source nobody asks about any more.
   */
  evictUnlisted({
    spaceId,
    listedSourceIds,
    now,
  }: {
    spaceId: string;
    listedSourceIds: ReadonlySet<string>;
    now: number;
  }): void {
    const prefix = `${spaceId}${KEY_SEPARATOR}`;
    for (const [key, entry] of [...this.entries]) {
      if (!key.startsWith(prefix) || entry.refreshing) {
        continue;
      }
      if (entry.unlisted) {
        if (entry.freshUntil <= now) {
          this.entries.delete(key);
        }
        continue;
      }
      if (!listedSourceIds.has(key.slice(prefix.length))) {
        this.entries.delete(key);
      }
    }
  }
}
