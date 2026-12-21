/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isRequestAbortedError } from '@kbn/es-errors';
import type { Logger } from '@kbn/core/server';
import type { HostTraceCoverage } from '../../../../common/types/network';
import { OTEL_TRACE_ID } from '../../../../common/otel_data';
import { clusterOfIndex } from '../../../../common/indices';
import { DOMAIN_FIELD } from '../../../lib/otel/tab_filters';
import { describeError } from '../../../lib/helpers/errors';
import {
  getBackendTraces,
  isSearchComplete,
  type BackendTracesResult,
} from '../../../lib/otel/backend_spans';
import type { ApplicationSearch } from '../../application_tab_route';
import { httpRequestsSearch } from './search_requests';
import { onCluster } from './with_backend_spans';

export const PAGE_SIZE = 20000;
/**
 * The pages whose traces are looked for in the backend indices, each a search over the time of its
 * requests.
 * Past them the traces are counted as unchecked, so a busy application costs a bounded number of
 * backend searches while its hosts and denominators stay complete.
 */
export const MAX_BACKEND_CHECKED_PAGES = 10;

/**
 * Count each trace once per host (the domain of its requests) across all filtered requests,
 * independently of the top URLs. A trace with a backend span counts as reached for every host it
 * called, as the span is not tied to one of its requests.
 */
export const getHostCoverage = async (
  { esClient, ...params }: ApplicationSearch,
  backendIndices: string,
  logger: Logger
): Promise<HostTraceCoverage[]> => {
  const hosts = new Map<string, HostTraceCoverage>();
  let checkedPages = 0;
  const { query, aggs, ...defaults } = httpRequestsSearch(params);
  for (const index of params.indices.traces.split(',')) {
    const cluster = clusterOfIndex(index);
    const indices = cluster ? onCluster(backendIndices, cluster) : backendIndices;
    let after: Record<string, string> | undefined;
    // The last trace of the last page looked up: its hosts may go on to the next page, which must
    // not count them as unchecked, as it did not look for it.
    let boundary: { trace: string; outcome: Outcome } | undefined;
    let isIncompleteLogged = false;
    do {
      const result = await esClient.search('get_digital_experience_host_traces', {
        ...defaults,
        index,
        query: { bool: { filter: [...query.bool.filter, aggs.inEnvironment.filter] } },
        aggs: {
          pairs: {
            // The host is the domain the Network tab filters by, so the rows match its values.
            composite: {
              size: PAGE_SIZE,
              sources: [
                { trace: { terms: { field: OTEL_TRACE_ID } } },
                { host: { terms: { field: DOMAIN_FIELD } } },
              ],
              after,
            },
            aggs: {
              first: { min: { field: '@timestamp' } },
              last: { max: { field: '@timestamp' } },
            },
          },
        },
      });
      const pairs = result.aggregations?.pairs;
      if (!pairs) {
        if (!cluster) {
          throw new Error('Incomplete browser trace search');
        }
        logger.warn(`Could not count the browser traces of the cluster ${cluster}: no answer`);
        break;
      }
      if (!isSearchComplete(result)) {
        if (!cluster) {
          throw new Error('Incomplete browser trace search');
        }
        // A remote cluster that is skipped or fails leaves its traces out, as it does the other
        // views. Under a wildcard, the clusters that answered still count.
        if (!isIncompleteLogged) {
          isIncompleteLogged = true;
          logger.warn(
            `Counted the browser traces of the cluster ${cluster} from the part of it that answered`
          );
        }
      }
      if (!pairs.buckets.length) break;
      const isChecked = Boolean(indices) && checkedPages < MAX_BACKEND_CHECKED_PAGES;
      if (isChecked) {
        checkedPages++;
      }
      const backend = isChecked
        ? await lookUpBackend({
            esClient,
            logger,
            indices,
            traceIds: [...new Set(pairs.buckets.map(({ key }) => String(key.trace)))],
            ...pageWindow(pairs.buckets, params),
          })
        : undefined;
      for (const { key } of pairs.buckets) {
        const trace = String(key.trace);
        const host = String(key.host);
        const row = hosts.get(host) ?? { host, checked: 0, reached: 0, unchecked: 0 };
        const outcome = backend
          ? outcomeOf(backend, trace)
          : boundary?.trace === trace
            ? boundary.outcome
            : 'unchecked';
        if (outcome === 'reached') {
          row.reached++;
          row.checked++;
        } else if (outcome === 'checked') {
          row.checked++;
        } else {
          row.unchecked++;
        }
        hosts.set(host, row);
      }
      if (backend) {
        const lastTrace = String(pairs.buckets[pairs.buckets.length - 1].key.trace);
        boundary = { trace: lastTrace, outcome: outcomeOf(backend, lastTrace) };
      }
      after =
        pairs.buckets.length === PAGE_SIZE && pairs.after_key
          ? { trace: String(pairs.after_key.trace), host: String(pairs.after_key.host) }
          : undefined;
    } while (after);
  }
  return [...hosts.values()];
};

type Outcome = 'reached' | 'checked' | 'unchecked';

/** A trace with a backend span is reached, one without it in a complete search checked. */
const outcomeOf = (backend: BackendTracesResult, trace: string): Outcome => {
  if (backend.traces.has(trace)) {
    return 'reached';
  }
  return backend.complete ? 'checked' : 'unchecked';
};

/**
 * The time of the requests of a page, instead of the whole tab range: the backend lookup reads
 * the indices of those days only, and `getBackendTraces` widens it by the margin of a trace.
 */
const pageWindow = (
  buckets: Array<{ first: { value: number | null }; last: { value: number | null } }>,
  { start, end }: { start: number; end: number }
) => {
  const firsts = buckets.flatMap(({ first }) => (first.value === null ? [] : [first.value]));
  const lasts = buckets.flatMap(({ last }) => (last.value === null ? [] : [last.value]));
  return {
    start: firsts.length ? firsts.reduce((a, b) => Math.min(a, b)) : start,
    end: lasts.length ? lasts.reduce((a, b) => Math.max(a, b)) : end,
  };
};

/**
 * The backend spans of a page of traces. A failed search leaves the page unchecked, with the
 * failure logged, as the other views do: the hosts and the traces of the page are still counted.
 */
const lookUpBackend = async ({
  logger,
  ...search
}: Parameters<typeof getBackendTraces>[0] & { logger: Logger }) => {
  try {
    return await getBackendTraces(search);
  } catch (error) {
    if (isRequestAbortedError(error)) {
      throw error;
    }
    logger.warn(`Could not count the backend spans of the host traces: ${describeError(error)}`);
    return undefined;
  }
};
