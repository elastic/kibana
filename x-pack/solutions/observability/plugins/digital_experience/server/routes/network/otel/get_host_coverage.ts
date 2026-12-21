/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { HostTraceCoverage } from '../../../../common/types/network';
import { OTEL_TRACE_ID } from '../../../../common/otel_data';
import { clusterOfIndex } from '../../../../common/indices';
import { DOMAIN_FIELD } from '../../../lib/otel/tab_filters';
import { isSearchComplete } from '../../../lib/otel/backend_spans';
import type { ApplicationSearch } from '../../application_tab_route';
import { countHostCoverage, type HostTraceSource } from './count_host_coverage';
import { httpRequestsSearch } from './search_requests';

export { MAX_BACKEND_CHECKED_PAGES } from './count_host_coverage';

export const PAGE_SIZE = 20000;

/**
 * Count each trace once per host (the domain of its requests) across all filtered requests of the
 * browser, independently of the top URLs. A trace with a backend span counts as reached for every
 * host it called, as the span is not tied to one of its requests.
 */
export const getHostCoverage = async (
  { esClient, ...params }: ApplicationSearch,
  backendIndices: string,
  logger: Logger
): Promise<HostTraceCoverage[]> => {
  const { query, aggs, ...defaults } = httpRequestsSearch(params);
  const sources = params.indices.traces.split(',').map((index): HostTraceSource => {
    const cluster = clusterOfIndex(index);
    return {
      cluster,
      fetchPage: async (after) => {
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
                after: after as Record<string, string> | undefined,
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
          return undefined;
        }
        return {
          buckets: pairs.buckets.map(({ key, first, last }) => ({
            trace: String(key.trace),
            host: String(key.host),
            cluster,
            first: first.value,
            last: last.value,
          })),
          isComplete: isSearchComplete(result),
          next:
            pairs.buckets.length === PAGE_SIZE && pairs.after_key
              ? { trace: String(pairs.after_key.trace), host: String(pairs.after_key.host) }
              : undefined,
        };
      },
    };
  });
  return countHostCoverage({
    esClient,
    logger,
    sources,
    backendIndices,
    start: params.start,
    end: params.end,
  });
};
