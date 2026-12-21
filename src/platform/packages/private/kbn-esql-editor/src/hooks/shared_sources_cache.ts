/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { CoreStart } from '@kbn/core/public';
import type { ILicense } from '@kbn/licensing-types';
import { SOURCES_TYPES, type ESQLSourceResult } from '@kbn/esql-types';
import { getESQLSourcesByLocation } from '@kbn/esql-utils';
import { CACHE_INVALIDATE_DELAY } from './use_memoized_caches';

// Sources that are not all there are kept for a shorter time: either request can fail, and with a
// project routing a failed request is reported as a list without indices.
export const INCOMPLETE_SOURCES_CACHE_DELAY = 60 * 1000;

const hasIndices = (sources: ESQLSourceResult[]): boolean =>
  sources.some(({ type }) => type !== SOURCES_TYPES.INTEGRATION);

type SourcesState =
  | { status: 'loading' }
  | { status: 'loaded'; sources: ESQLSourceResult[] }
  | { status: 'failed' };

interface SharedSourcesEntry {
  /** Resolves to no sources when the request fails. */
  local: Promise<ESQLSourceResult[]>;
  /** Resolves to no sources when the request fails. */
  remote: Promise<ESQLSourceResult[]>;
  localState: SourcesState;
  remoteState: SourcesState;
  expiresAt: number;
  controller: AbortController;
  consumers: Set<object>;
}

export interface FetchSharedSourcesParams {
  core: Pick<CoreStart, 'application' | 'http'>;
  getLicense?: () => Promise<ILicense | undefined>;
  enrichSources?: (sources: ESQLSourceResult[]) => Promise<ESQLSourceResult[]>;
  projectRouting?: string;
  /** The editor that waits for the sources, to pass to {@link releaseSharedSources} when it unmounts. */
  consumer: object;
}

export interface LoadedSharedSources {
  sources: ESQLSourceResult[];
  /** True when the remote sources are still loading and are not in `sources` yet. */
  hasPendingSources: boolean;
}

const entriesByProjectRouting = new Map<string, SharedSourcesEntry>();

const getEntry = (projectRouting: string = ''): SharedSourcesEntry | undefined => {
  for (const [key, { expiresAt }] of entriesByProjectRouting) {
    if (expiresAt <= Date.now()) entriesByProjectRouting.delete(key);
  }
  return entriesByProjectRouting.get(projectRouting);
};

const getLoaded = (state: SourcesState): ESQLSourceResult[] | undefined =>
  state.status === 'loaded' ? state.sources : undefined;

const getOrCreateEntry = ({
  core,
  getLicense,
  enrichSources,
  projectRouting,
  consumer,
}: FetchSharedSourcesParams): SharedSourcesEntry => {
  const existingEntry = getEntry(projectRouting);
  if (existingEntry) {
    existingEntry.consumers.add(consumer);
    return existingEntry;
  }

  const key = projectRouting ?? '';
  const controller = new AbortController();
  const requests = getESQLSourcesByLocation({
    core,
    getLicense,
    enrichSources,
    signal: controller.signal,
    projectRouting,
  });
  const entry: SharedSourcesEntry = {
    ...requests,
    localState: { status: 'loading' },
    remoteState: { status: 'loading' },
    expiresAt: Date.now() + CACHE_INVALIDATE_DELAY,
    controller,
    consumers: new Set([consumer]),
  };
  entriesByProjectRouting.set(key, entry);

  const expireSoon = () => {
    entry.expiresAt = Date.now() + INCOMPLETE_SOURCES_CACHE_DELAY;
  };
  // Clusters that only query remote clusters have no local indices, so the check waits for both.
  const expireSoonWithoutIndices = () => {
    const loadedLocal = getLoaded(entry.localState);
    const loadedRemote = getLoaded(entry.remoteState);
    if (loadedLocal && loadedRemote && !hasIndices([...loadedLocal, ...loadedRemote])) {
      expireSoon();
    }
  };
  // A failed request is kept as failed until the entry expires, so that typing does not fetch again.
  const track = (
    request: Promise<ESQLSourceResult[]>,
    setState: (state: SourcesState) => void
  ): Promise<ESQLSourceResult[]> =>
    request.then(
      (loaded) => {
        setState({ status: 'loaded', sources: loaded });
        expireSoonWithoutIndices();
        return loaded;
      },
      () => {
        setState({ status: 'failed' });
        expireSoon();
        return [];
      }
    );
  entry.local = track(requests.local, (state) => {
    entry.localState = state;
  });
  entry.remote = track(requests.remote, (state) => {
    entry.remoteState = state;
  });

  return entry;
};

/**
 * Fetches the sources once for all the editors that use the same project routing. Resolves as
 * soon as the local sources are loaded, without waiting for the remote clusters.
 */
export const fetchSharedSources = async (
  params: FetchSharedSourcesParams
): Promise<LoadedSharedSources> => {
  const entry = getOrCreateEntry(params);
  const local = await entry.local;

  return {
    sources: [...local, ...(getLoaded(entry.remoteState) ?? [])],
    hasPendingSources: entry.remoteState.status === 'loading',
  };
};

/** Fetches the sources like {@link fetchSharedSources}, and waits for the remote ones too. */
export const fetchAllSharedSources = async (
  params: FetchSharedSourcesParams
): Promise<ESQLSourceResult[]> => {
  const entry = getOrCreateEntry(params);
  const [local, remote] = await Promise.all([entry.local, entry.remote]);

  return [...local, ...remote];
};

/** Returns the shared sources when all of them are loaded and they include indices. */
export const getLoadedSharedSources = (projectRouting?: string): ESQLSourceResult[] | undefined => {
  const entry = getEntry(projectRouting);
  if (!entry) return undefined;
  const loadedLocal = getLoaded(entry.localState);
  const loadedRemote = getLoaded(entry.remoteState);
  if (!loadedLocal || !loadedRemote) return undefined;

  const sources = [...loadedLocal, ...loadedRemote];
  return hasIndices(sources) ? sources : undefined;
};

/** Aborts the sources requests that only the given consumer was waiting for. */
export const releaseSharedSources = (consumer: object): void => {
  for (const [key, entry] of entriesByProjectRouting) {
    entry.consumers.delete(consumer);
    const isLoading =
      entry.localState.status === 'loading' || entry.remoteState.status === 'loading';
    if (isLoading && entry.consumers.size === 0) {
      entry.controller.abort();
      entriesByProjectRouting.delete(key);
    }
  }
};

/** Forgets the shared sources, so that the next request fetches them again. */
export const clearSharedSources = (): void => {
  entriesByProjectRouting.clear();
};
