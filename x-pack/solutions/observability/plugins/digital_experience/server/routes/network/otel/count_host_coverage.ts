/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isRequestAbortedError } from '@kbn/es-errors';
import type { Logger } from '@kbn/core/server';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import type { HostTraceCoverage } from '../../../../common/types/network';
import { describeError } from '../../../lib/helpers/errors';
import { getBackendTraces, type BackendTracesResult } from '../../../lib/otel/backend_spans';
import { onCluster } from './with_backend_spans';

/**
 * The pages whose traces are looked for in the backend indices, each a search over the time of its
 * requests. Past them the traces are counted as unchecked, so a busy application costs a bounded
 * number of backend searches while its hosts and denominators stay complete.
 */
export const MAX_BACKEND_CHECKED_PAGES = 10;

/** A trace and a host it has a request to, with the time of those requests. */
export interface HostTraceBucket {
  trace: string;
  host: string;
  /** The remote cluster the trace was read from, whose backend indices it is looked for in. */
  cluster?: string;
  /** The time of the first and the last of the requests, in epoch milliseconds. */
  first: number | null;
  last: number | null;
}

/** A page of buckets in the order of their trace, and where the next page starts. */
export interface HostTracePage {
  buckets: HostTraceBucket[];
  /** Whether every shard and cluster the page was read from answered. */
  isComplete: boolean;
  /** Passed back to read the page after this one; unset on the last. */
  next?: unknown;
}

/** Where the buckets of an application are read from: this cluster, or a remote one. */
export interface HostTraceSource {
  /**
   * The remote cluster, or the pattern of them, the source reads. One that is skipped or fails
   * leaves its traces out, as it does the other views; a source of this cluster fails the count.
   */
  cluster?: string;
  /** Reads a page, or nothing when the search did not answer. */
  fetchPage: (cursor: unknown) => Promise<HostTracePage | undefined>;
}

type Outcome = 'reached' | 'checked' | 'unchecked';

/** A trace with a backend span is reached, one without it in a complete search checked. */
const outcomeOf = (backend: BackendTracesResult | undefined, trace: string): Outcome => {
  if (!backend) {
    return 'unchecked';
  }
  if (backend.traces.has(trace)) {
    return 'reached';
  }
  return backend.complete ? 'checked' : 'unchecked';
};

/**
 * The time of the requests of a page, instead of the whole tab range: the backend lookup reads
 * the indices of those days only, and `getBackendTraces` widens it by the margin of a trace.
 */
const windowOf = (buckets: HostTraceBucket[], range: { start: number; end: number }) => {
  const firsts = buckets.flatMap(({ first }) => (first === null ? [] : [first]));
  const lasts = buckets.flatMap(({ last }) => (last === null ? [] : [last]));
  return {
    start: firsts.length ? firsts.reduce((a, b) => Math.min(a, b)) : range.start,
    end: lasts.length ? lasts.reduce((a, b) => Math.max(a, b)) : range.end,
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

/**
 * Count each trace once per host (the domain of its requests) across the buckets of the sources:
 * how many have a backend span (reached), how many were looked for and have none (checked, with
 * the reached), and how many were not looked for (unchecked). A trace with a backend span counts as
 * reached for every host it called, as the span is not tied to one of its requests.
 */
export const countHostCoverage = async ({
  esClient,
  logger,
  sources,
  backendIndices,
  start,
  end,
  excludeServiceName,
}: {
  esClient: TracedElasticsearchClient;
  logger: Logger;
  sources: HostTraceSource[];
  /** The indices backend spans are in; each remote cluster's are made of them. */
  backendIndices: string;
  start: number;
  end: number;
  /** A mobile app's service name, to leave its own spans out of the count. */
  excludeServiceName?: string;
}): Promise<HostTraceCoverage[]> => {
  const hosts = new Map<string, HostTraceCoverage>();
  let checkedPages = 0;

  for (const source of sources) {
    const { cluster } = source;
    let cursor: unknown;
    // The last trace of the last page looked up: its hosts may go on to the next page, which must
    // not count them as unchecked, as it did not look for it.
    let boundary: { trace: string; outcome: Outcome } | undefined;
    let isIncompleteLogged = false;
    do {
      const page = await source.fetchPage(cursor);
      if (!page) {
        if (!cluster) {
          throw new Error('Incomplete trace search');
        }
        logger.warn(`Could not count the traces of the cluster ${cluster}: no answer`);
        break;
      }
      if (!page.isComplete) {
        if (!cluster) {
          throw new Error('Incomplete trace search');
        }
        // A remote cluster that is skipped or fails leaves its traces out, as it does the other
        // views. Under a wildcard, the clusters that answered still count.
        if (!isIncompleteLogged) {
          isIncompleteLogged = true;
          logger.warn(
            `Counted the traces of the cluster ${cluster} from the part of it that answered`
          );
        }
      }
      const { buckets } = page;
      if (!buckets.length) {
        break;
      }

      // Each cluster's traces are looked for in its own backend indices, and a cluster they leave
      // out has none to look in: a page of such traces costs no search, so it costs no budget.
      const bucketClusters = [...new Set(buckets.map((bucket) => bucket.cluster ?? ''))];
      const indicesOf = (bucketCluster: string) =>
        bucketCluster ? onCluster(backendIndices, bucketCluster) : backendIndices;
      const isChecked =
        bucketClusters.some((bucketCluster) => indicesOf(bucketCluster) !== '') &&
        checkedPages < MAX_BACKEND_CHECKED_PAGES;
      if (isChecked) {
        checkedPages++;
      }
      const backends = new Map<string, BackendTracesResult | undefined>();
      if (isChecked) {
        for (const bucketCluster of bucketClusters) {
          const indices = indicesOf(bucketCluster);
          const own = buckets.filter((bucket) => (bucket.cluster ?? '') === bucketCluster);
          backends.set(
            bucketCluster,
            indices
              ? await lookUpBackend({
                  esClient,
                  logger,
                  indices,
                  traceIds: [...new Set(own.map((bucket) => bucket.trace))],
                  excludeServiceName,
                  ...windowOf(own, { start, end }),
                })
              : undefined
          );
        }
      }

      for (const bucket of buckets) {
        const row = hosts.get(bucket.host) ?? {
          host: bucket.host,
          checked: 0,
          reached: 0,
          unchecked: 0,
        };
        let outcome: Outcome = 'unchecked';
        if (isChecked) {
          outcome = outcomeOf(backends.get(bucket.cluster ?? ''), bucket.trace);
        } else if (boundary?.trace === bucket.trace) {
          outcome = boundary.outcome;
        }
        if (outcome === 'reached') {
          row.reached++;
          row.checked++;
        } else if (outcome === 'checked') {
          row.checked++;
        } else {
          row.unchecked++;
        }
        hosts.set(bucket.host, row);
      }
      if (isChecked) {
        const last = buckets[buckets.length - 1];
        boundary = {
          trace: last.trace,
          outcome: outcomeOf(backends.get(last.cluster ?? ''), last.trace),
        };
      }
      cursor = page.next;
    } while (cursor !== undefined);
  }
  return [...hosts.values()];
};
