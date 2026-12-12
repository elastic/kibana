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

export interface CachedMap {
  edges: DependencyEdge[];
  /** Service nodes of the topology, with or without an edge; kept with the edges so a stale map serves its own. */
  services: ReadonlySet<string>;
  /** Never `unavailable`: a non-complete refresh leaves the last complete map, marked `partial`. */
  coverage: Exclude<DependencyCoverage, 'unavailable'>;
  reason?: DependencyPartialReason;
  /** Epoch milliseconds the map was read. */
  observedAt: number;
  /** Epoch milliseconds of the last complete read, when this map comes from one. */
  completeAt?: number;
}

export interface CacheEntry {
  map?: CachedMap;
  /** Epoch milliseconds until which the entry is served without a refresh. */
  freshUntil: number;
  /** Refreshes in a row that were not complete. */
  failures?: number;
  /** The source is not an enabled source of the space; recorded once, not on every look. */
  unlisted?: boolean;
  /** The refresh in flight, shared by every caller that finds the entry stale. */
  refreshing?: Promise<void>;
  /** The source list of the refresh in flight: the one step that uses the caller's account request. */
  listing?: Promise<unknown>;
}

const keyOf = (spaceId: string, sourceId: string): string => joinKey(spaceId, sourceId);

/** In-memory maps by space and source; a singleton so they outlive the per-tick scopes that read them. */
@injectable()
export class DependencyMapCache {
  private readonly entries = new Map<string, CacheEntry>();

  get(spaceId: string, sourceId: string): CacheEntry | undefined {
    return this.entries.get(keyOf(spaceId, sourceId));
  }

  set(spaceId: string, sourceId: string, entry: CacheEntry): void {
    this.entries.set(keyOf(spaceId, sourceId), entry);
  }

  /** Drops the space's entries for sources not listed, except refreshing ones and still-fresh `unlisted` markers. */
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
