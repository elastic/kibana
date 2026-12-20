/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { URL_FULL } from '@kbn/apm-types';
import type { HostTraceCoverage } from '../../../../common/types/network';
import { OTEL_TRACE_ID } from '../../../../common/otel_data';
import { clusterOfIndex } from '../../../../common/indices';
import { getBackendTraces, isSearchComplete } from '../../../lib/otel/backend_spans';
import type { ApplicationSearch } from '../../application_tab_route';
import { httpRequestsSearch } from './search_requests';
import { onCluster } from './with_backend_spans';

export const PAGE_SIZE = 20000;
/**
 * The pages whose traces are looked for in the backend indices, each a search over the whole range.
 * Past them the traces are counted as unchecked, so a busy application costs a bounded number of
 * backend searches while its hosts and denominators stay complete.
 */
export const MAX_BACKEND_CHECKED_PAGES = 10;

/** Count each trace once per host across all filtered requests, independently of the top URLs. */
export const getHostCoverage = async (
  { esClient, ...params }: ApplicationSearch,
  backendIndices: string
): Promise<HostTraceCoverage[]> => {
  const hosts = new Map<string, HostTraceCoverage>();
  let checkedPages = 0;
  const { query, aggs, ...defaults } = httpRequestsSearch(params);
  for (const index of params.indices.traces.split(',')) {
    const cluster = clusterOfIndex(index);
    const indices = cluster ? onCluster(backendIndices, cluster) : backendIndices;
    // Trace is the first composite key, so only the last trace can span pages.
    let lastTrace: string | undefined;
    const seenHosts = new Set<string>();
    let after: Record<string, string> | undefined;
    do {
      const result = await esClient.search('get_digital_experience_host_traces', {
        ...defaults,
        index,
        query: { bool: { filter: [...query.bool.filter, aggs.inEnvironment.filter] } },
        aggs: {
          pairs: {
            composite: {
              size: PAGE_SIZE,
              sources: [
                { trace: { terms: { field: OTEL_TRACE_ID } } },
                { url: { terms: { field: URL_FULL } } },
              ],
              after,
            },
          },
        },
      });
      const pairs = result.aggregations?.pairs;
      if (!pairs || !isSearchComplete(result)) {
        throw new Error('Incomplete browser trace search');
      }
      if (!pairs.buckets.length) break;
      const traceIds = [...new Set(pairs.buckets.map(({ key }) => String(key.trace)))];
      const backend =
        indices && checkedPages++ < MAX_BACKEND_CHECKED_PAGES
          ? await getBackendTraces({
              esClient,
              indices,
              traceIds,
              start: params.start,
              end: params.end,
            })
          : undefined;
      for (const { key } of pairs.buckets) {
        const trace = String(key.trace);
        if (trace !== lastTrace) {
          seenHosts.clear();
          lastTrace = trace;
        }
        const url = String(key.url);
        if (!URL.canParse(url)) continue;
        const { host } = new URL(url);
        if (!host || seenHosts.has(host)) continue;
        seenHosts.add(host);
        const row = hosts.get(host) ?? { host, checked: 0, reached: 0, unchecked: 0 };
        if (backend?.traces.has(trace)) {
          row.reached++;
          row.checked++;
        } else if (backend?.complete) {
          row.checked++;
        } else {
          row.unchecked++;
        }
        hosts.set(host, row);
      }
      after =
        pairs.buckets.length === PAGE_SIZE && pairs.after_key
          ? { trace: String(pairs.after_key.trace), url: String(pairs.after_key.url) }
          : undefined;
    } while (after);
  }
  return [...hosts.values()];
};
