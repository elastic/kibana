/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import { LRUCache } from 'lru-cache';
import { stableStringify } from '@kbn/std';

const DISCOVERY_CACHE_TTL_MS = 5 * 60 * 1000;
const DISCOVERY_CACHE_MAX_ENTRIES = 100;

// Holds promises so that callers asking at the same time share one request to the server.
const discoveryCache = new LRUCache<string, Promise<unknown>>({
  max: DISCOVERY_CACHE_MAX_ENTRIES,
  ttl: DISCOVERY_CACHE_TTL_MS,
});

/**
 * Keys a discovery result by connector, user and a hash of the connector's settings. What a server
 * lists can depend on who is asking, and changing the settings (URL, credentials) changes the key,
 * so an edited connector never serves the listing of its earlier settings.
 */
export const getDiscoveryCacheKey = ({
  connectorId,
  profileUid,
  config,
  secrets,
}: {
  connectorId: string;
  profileUid?: string;
  config: Record<string, unknown>;
  secrets: Record<string, unknown>;
}): string => {
  const settingsHash = createHash('sha256')
    .update(stableStringify({ config, secrets }))
    .digest('hex');
  return `${connectorId}:${profileUid ?? 'no-user'}:${settingsHash}`;
};

/** Runs `load` unless a recent result is cached. Failures are never cached. */
export const withDiscoveryCache = <T>({
  key,
  refresh,
  load,
}: {
  key: string;
  refresh: boolean;
  load: () => Promise<T>;
}): Promise<T> => {
  if (!refresh) {
    const cached = discoveryCache.get(key);
    if (cached) {
      return cached as Promise<T>;
    }
  }
  const pending = load();
  discoveryCache.set(key, pending);
  pending.catch(() => {
    if (discoveryCache.get(key) === pending) {
      discoveryCache.delete(key);
    }
  });
  return pending;
};

export const clearDiscoveryCache = (): void => discoveryCache.clear();
