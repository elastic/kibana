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
import type { ESQLSourceResult } from '@kbn/esql-types';
import { getESQLSources } from '@kbn/esql-utils';
import { CACHE_INVALIDATE_DELAY } from './use_memoized_caches';

// An empty list can be a failed request, which getESQLSources reports as no sources.
export const EMPTY_SOURCES_CACHE_DELAY = 60 * 1000;

interface SharedSourcesEntry {
  result: Promise<ESQLSourceResult[]>;
  loaded?: ESQLSourceResult[];
  expiresAt: number;
  controller: AbortController;
  consumers: Set<object>;
}

interface FetchSharedSourcesParams {
  core: Pick<CoreStart, 'application' | 'http'>;
  getLicense?: () => Promise<ILicense | undefined>;
  enrichSources?: (sources: ESQLSourceResult[]) => Promise<ESQLSourceResult[]>;
  projectRouting?: string;
  /** The editor that waits for the sources, to pass to {@link releaseSharedSources} when it unmounts. */
  consumer: object;
}

const entriesByProjectRouting = new Map<string, SharedSourcesEntry>();

const getEntry = (projectRouting: string = ''): SharedSourcesEntry | undefined => {
  for (const [key, { expiresAt }] of entriesByProjectRouting) {
    if (expiresAt <= Date.now()) entriesByProjectRouting.delete(key);
  }
  return entriesByProjectRouting.get(projectRouting);
};

/** Fetches the sources once for all the editors that use the same project routing. */
export const fetchSharedSources = ({
  core,
  getLicense,
  enrichSources,
  projectRouting,
  consumer,
}: FetchSharedSourcesParams): Promise<ESQLSourceResult[]> => {
  const existingEntry = getEntry(projectRouting);
  if (existingEntry) {
    existingEntry.consumers.add(consumer);
    return existingEntry.result;
  }

  const key = projectRouting ?? '';
  const controller = new AbortController();
  const entry: SharedSourcesEntry = {
    result: getESQLSources(core, getLicense, enrichSources, controller.signal, projectRouting),
    expiresAt: Date.now() + CACHE_INVALIDATE_DELAY,
    controller,
    consumers: new Set([consumer]),
  };
  entriesByProjectRouting.set(key, entry);

  entry.result.then(
    (loaded) => {
      entry.loaded = loaded;
      if (!loaded.length) entry.expiresAt = Date.now() + EMPTY_SOURCES_CACHE_DELAY;
    },
    () => {
      if (entriesByProjectRouting.get(key) === entry) entriesByProjectRouting.delete(key);
    }
  );

  return entry.result;
};

/** Returns the shared sources when they are already loaded. */
export const getLoadedSharedSources = (projectRouting?: string): ESQLSourceResult[] | undefined =>
  getEntry(projectRouting)?.loaded;

/** Aborts the sources requests that only the given consumer was waiting for. */
export const releaseSharedSources = (consumer: object): void => {
  for (const [key, entry] of entriesByProjectRouting) {
    entry.consumers.delete(consumer);
    if (!entry.loaded && entry.consumers.size === 0) {
      entry.controller.abort();
      entriesByProjectRouting.delete(key);
    }
  }
};

/** Forgets the shared sources, so that the next request fetches them again. */
export const clearSharedSources = (): void => {
  entriesByProjectRouting.clear();
};
