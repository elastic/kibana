/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, CoreStart } from '@kbn/core/public';
import { isString, startsWith } from 'lodash';
import { LRUCache as LRU } from 'lru-cache';
import { Sha256 } from '@kbn/crypto-browser';
import { stableStringify } from '@kbn/std';
import type { FetchOptions } from './create_call_apm_api';

function fetchOptionsWithDebug(fetchOptions: FetchOptions, inspectableEsQueriesEnabled: boolean) {
  const debugEnabled =
    inspectableEsQueriesEnabled && startsWith(fetchOptions.pathname, '/internal/apm');

  const { body, ...rest } = fetchOptions;

  return {
    ...rest,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    query: {
      ...fetchOptions.query,
      ...(debugEnabled ? { _inspect: true } : {}),
    },
  };
}

const cache = new LRU<string, any>({ max: 100, ttl: 1000 * 60 * 60 });

export function clearCache() {
  cache.clear();
}

export type CallApi = typeof callApi;

export async function callApi<T = void>(
  { http, uiSettings }: CoreStart | CoreSetup,
  fetchOptions: FetchOptions
): Promise<T> {
  const inspectableEsQueriesEnabled: boolean =
    // For now this needs to be hardcoded as we cannot import the key, as it lives inside the observability plugin,
    // and refactoring it is outside the scope of this PR, but ideally this should be imported from the same place as the key is defined
    uiSettings?.get('observability:enableInspectEsQueries') ?? false;
  const cacheKey = getCacheKey(fetchOptions);
  const cacheResponse = cache.get(cacheKey);
  if (cacheResponse) {
    return cacheResponse;
  }

  const {
    pathname,
    method = 'get',
    ...options
  } = fetchOptionsWithDebug(fetchOptions, inspectableEsQueriesEnabled);

  const lowercaseMethod = method.toLowerCase() as 'get' | 'post' | 'put' | 'delete' | 'patch';

  const res = await http[lowercaseMethod]<T>(pathname, options);

  if (isCachable(fetchOptions)) {
    cache.set(cacheKey, res);
  }

  return res;
}

// only cache items that has a time range with `start` and `end` params,
// and where `end` is not a timestamp in the future
function isCachable(fetchOptions: FetchOptions) {
  if (fetchOptions.isCachable !== undefined) {
    return fetchOptions.isCachable;
  }

  if (!(fetchOptions.query && fetchOptions.query.start && fetchOptions.query.end)) {
    return false;
  }

  return (
    isString(fetchOptions.query.end) && new Date(fetchOptions.query.end).getTime() < Date.now()
  );
}

// Sort keys so that equal options produce the same cache key regardless of property order.
// Hash the result so that the in-memory key does not contain headers or other request data.
function getCacheKey(options: FetchOptions) {
  const { pathname, method, body, query, headers, version } = options;
  // Core treats an explicitly undefined Content-Type as a request to remove the default.
  const hasContentType = Object.hasOwn(headers ?? {}, 'Content-Type');
  return new Sha256()
    .update(stableStringify({ pathname, method, body, query, headers, version, hasContentType }))
    .digest('hex');
}
