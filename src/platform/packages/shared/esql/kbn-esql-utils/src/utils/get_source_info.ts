/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import type { HttpStart } from '@kbn/core/public';
import { SOURCE_INFO_ROUTE } from '@kbn/esql-types';
import type { ESQLControlVariable } from '@kbn/esql-types';
import { LRUCache } from 'lru-cache';
import { shareESQLTimeFieldRequest } from './get_time_field';
import { getSourceCommandQueryFromESQLQuery } from './get_index_pattern_from_query';
import { getProjectRoutingFromEsqlQuery } from './set_instructions_helpers';

export interface ESQLSourceInfoColumn {
  name: string;
  esType: string;
  originalTypes?: string[];
  columnMeta?: Record<string, unknown>;
}

export interface ESQLSourceInfo {
  columns: ESQLSourceInfoColumn[];
  /** Set when the query failed (e.g. invalid or partial query); the request is not cached. */
  error?: { statusCode: number; message: string };
  /** Only when asked for: the time field of the query, `null` when it has none. */
  timeField?: string | null;
  /** Only when asked for: the columns of the queried dataset, the source command alone. */
  datasetColumns?: ESQLSourceInfoColumn[];
}

/** A shared request, aborted only once every caller waiting on it has aborted. */
interface SourceInfoRequest {
  promise: Promise<ESQLSourceInfo>;
  controller: AbortController;
  waiters: number;
  settled: boolean;
}

/** How long a source's schema is cached, like the ES|QL editor's fields cache: new fields show up without a reload. */
export const ESQL_SOURCE_INFO_CACHE_TTL = 10 * 60 * 1000;

const sourceInfoCache = new LRUCache<string, SourceInfoRequest>({
  max: 100,
  ttl: ESQL_SOURCE_INFO_CACHE_TTL,
});

/**
 * Strips the client-only `meta` field from ES|QL control variables and returns
 * a stable JSON cache key for `(query, projectRouting, variables)`.
 * `meta` must never reach the server and must not influence cache behaviour.
 */
export function buildEsqlSourceCacheKey(
  query: string,
  projectRouting: string | undefined,
  esqlVariables: ESQLControlVariable[] | undefined
): { cacheKey: string; cleanVariables: ESQLControlVariable[] | undefined } {
  // Use one representation for no variables in both source IDs and cache keys.
  const cleanVariables = esqlVariables?.length
    ? esqlVariables.map(({ key, value, type }) => ({ key, value, type }) as ESQLControlVariable)
    : undefined;
  return {
    cacheKey: JSON.stringify([query, projectRouting ?? null, cleanVariables ?? null]),
    cleanVariables,
  };
}

export function clearESQLSourceInfoCache(): void {
  sourceInfoCache.clear();
}

export async function getESQLSourceInfo({
  query,
  http,
  projectRouting,
  timeRange,
  timeFieldName,
  includeTimeField,
  includeDataset,
  esqlVariables,
  signal,
}: {
  query: string;
  http: HttpStart;
  projectRouting?: string;
  timeRange?: { from: string; to: string };
  timeFieldName?: string;
  /**
   * Also resolves the time field of the query in the same request, for `getESQLTimeField` to return.
   * Ignored when the time field or the schema is cached already.
   */
  includeTimeField?: boolean;
  /**
   * Also resolves the schema of the queried dataset (the source command alone) in the same request,
   * for the call that asks for it to return. Ignored when either schema is cached already.
   */
  includeDataset?: boolean;
  esqlVariables?: ESQLControlVariable[];
  /** Stops waiting; the request itself is aborted once all callers sharing it have aborted. */
  signal?: AbortSignal;
}): Promise<ESQLSourceInfo> {
  const { cacheKey, cleanVariables } = buildEsqlSourceCacheKey(
    query,
    projectRouting,
    esqlVariables
  );

  let request = sourceInfoCache.get(cacheKey);
  if (!request) {
    // What this request can answer next to its own schema. Each is asked for only when it is not
    // cached, kept when the response has it, and requested on its own when the response has not.
    const shareTimeField = includeTimeField
      ? shareESQLTimeFieldRequest({ query, http, projectRouting })
      : undefined;
    const shareDataset = includeDataset
      ? shareDatasetRequest({ query, http, projectRouting, cacheKey })
      : undefined;

    const controller = new AbortController();
    const response = postSourceInfo(
      http,
      {
        query,
        projectRouting,
        timeRange,
        timeFieldName,
        ...(shareTimeField && { includeTimeField: true }),
        ...(shareDataset && { includeDataset: true }),
        esqlVariables: cleanVariables,
      },
      controller.signal
    );
    // Read from the response itself: it can hold them for a query whose schema failed.
    shareTimeField?.(response.then(({ timeField }) => timeField));
    shareDataset?.(response.then(({ datasetColumns }) => datasetColumns));

    request = cacheRequest(cacheKey, response.then(failOnQueryError), controller);
  }

  return waitForRequest(request, cacheKey, signal);
}

const postSourceInfo = (
  http: HttpStart,
  body: Record<string, unknown>,
  signal: AbortSignal
): Promise<ESQLSourceInfo> =>
  http.post<ESQLSourceInfo>(SOURCE_INFO_ROUTE, { body: JSON.stringify(body), signal });

// Query errors are answered with 200 to keep the console clean; still fail, uncached.
const failOnQueryError = (info: ESQLSourceInfo): ESQLSourceInfo => {
  if (info.error) {
    throw new Error(info.error.message);
  }
  return info;
};

const cacheRequest = (
  cacheKey: string,
  promise: Promise<ESQLSourceInfo>,
  controller: AbortController
): SourceInfoRequest => {
  const request: SourceInfoRequest = { promise, controller, waiters: 0, settled: false };
  promise.then(
    () => {
      request.settled = true;
    },
    () => {
      request.settled = true;
      if (sourceInfoCache.get(cacheKey) === request) {
        sourceInfoCache.delete(cacheKey);
      }
    }
  );
  sourceInfoCache.set(cacheKey, request);
  return request;
};

/**
 * For the request of a query, which can also answer the schema of its dataset: returns how to hand
 * that answer over, or nothing when the query is its own dataset or the schema is cached or requested
 * already. The answer is the columns, or `undefined` when the request could not tell, in which case
 * the schema is requested on its own. It is kept as the request of the source command, with the
 * routing the query sets, which is how `EsqlSource` asks for the fields of a dataset.
 */
const shareDatasetRequest = ({
  query,
  http,
  projectRouting,
  cacheKey: queryCacheKey,
}: {
  query: string;
  http: HttpStart;
  projectRouting: string | undefined;
  cacheKey: string;
}): ((answer: Promise<ESQLSourceInfoColumn[] | undefined>) => void) | undefined => {
  const datasetQuery = getSourceCommandQueryFromESQLQuery(query);
  const datasetRouting = getProjectRoutingFromEsqlQuery(query) ?? projectRouting;
  const { cacheKey } = buildEsqlSourceCacheKey(datasetQuery, datasetRouting, undefined);
  if (!datasetQuery || cacheKey === queryCacheKey || sourceInfoCache.has(cacheKey)) {
    return undefined;
  }
  const controller = new AbortController();
  const askTheApi = () =>
    postSourceInfo(
      http,
      { query: datasetQuery, projectRouting: datasetRouting },
      controller.signal
    ).then(failOnQueryError);
  return (answer) => {
    const request = cacheRequest(
      cacheKey,
      answer.then((columns) => (columns ? { columns } : askTheApi()), askTheApi),
      controller
    );
    // The query's request waits for it too, so a caller that aborts does not drop the answer.
    request.waiters++;
  };
};

function waitForRequest(
  request: SourceInfoRequest,
  cacheKey: string,
  signal: AbortSignal | undefined
): Promise<ESQLSourceInfo> {
  request.waiters++;
  if (!signal) {
    return request.promise;
  }

  const release = () => {
    request.waiters--;
    if (request.waiters === 0 && !request.settled) {
      request.controller.abort();
      if (sourceInfoCache.get(cacheKey) === request) {
        sourceInfoCache.delete(cacheKey);
      }
    }
  };

  return new Promise((resolve, reject) => {
    const onAbort = () => {
      release();
      reject(new DOMException('The request was aborted', 'AbortError'));
    };
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    request.promise.then(
      (info) => {
        signal.removeEventListener('abort', onAbort);
        resolve(info);
      },
      (error) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      }
    );
  });
}
