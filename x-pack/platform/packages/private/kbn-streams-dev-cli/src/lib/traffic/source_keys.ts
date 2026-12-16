/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaDevClient } from '../clients/kibana_client';
import type { StateStore } from '../state/state_store';
import type { TrafficSource } from './sources';
import { SOURCE_TYPE_TRAITS } from './sources';

const SOURCE_KEYS_FILE = 'source_api_keys.json';

type SourceKeyCache = Record<string, string>;

const readCache = (state: StateStore): SourceKeyCache => {
  try {
    return JSON.parse(state.read(SOURCE_KEYS_FILE) ?? '{}');
  } catch {
    return {};
  }
};

export interface SourceKeyDeps {
  kibana: KibanaDevClient;
  state: StateStore;
}

/**
 * Returns an API key allowed to write to one source only, minted by Kibana with the request
 * the source flyout's "Generate API key" button makes. Keys are cached so that restarting
 * traffic does not mint a new one each time; pass `renew` after the cached one is refused.
 */
export const getSourceApiKey = async (
  { id: sourceId, type }: Pick<TrafficSource, 'id' | 'type'>,
  { kibana, state }: SourceKeyDeps,
  { renew = false }: { renew?: boolean } = {}
): Promise<string> => {
  const cached = readCache(state)[sourceId];
  if (cached && !renew) {
    return cached;
  }

  const { encodedApiKey } = await kibana.createSourceApiKey(
    sourceId,
    SOURCE_TYPE_TRAITS[type].slug
  );
  // Keys of several sources are minted at once, so the file is read again here, after the
  // only await: read and write then happen in one go, and no other key is overwritten.
  const cache = { ...readCache(state), [sourceId]: encodedApiKey };
  state.write(SOURCE_KEYS_FILE, JSON.stringify(cache, null, 2));
  return encodedApiKey;
};

/**
 * Forgets the keys of sources a newly published unit no longer has: Kibana revokes those
 * when it saves the unit, and a revoked key shows as authentication failures in the map if
 * the source comes back and traffic tries it.
 */
export const pruneSourceKeyCache = (state: StateStore, publishedSourceIds: string[]): void => {
  const kept = Object.entries(readCache(state)).filter(([id]) => publishedSourceIds.includes(id));
  state.write(SOURCE_KEYS_FILE, JSON.stringify(Object.fromEntries(kept), null, 2));
};

/** Forgets minted source keys, after Kibana revoked them. */
export const clearSourceKeyCache = (state: StateStore): void => state.remove(SOURCE_KEYS_FILE);
