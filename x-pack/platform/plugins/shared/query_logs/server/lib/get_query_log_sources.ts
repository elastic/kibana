/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import {
  QUERY_LOGS_INDEX,
  QUERY_LOGS_OPAQUE_ID,
  QUERY_LOGS_SELF_SEARCH,
  SOURCE_LIMIT,
} from '../../common/constants';
import {
  BACKGROUND_FILTER,
  CLUSTER_UUID_FIELD,
  DURATION_FIELD,
  PROBLEM_FILTER,
  RANGES,
} from '../../common/query_filters';
import type { QueryLogSource, SummaryRequest } from '../../common/types';

const PAGE_SIZE = 500;
type SourceKey = Record<'apiKey' | 'user', string | null>;

interface SourceBucket {
  key: SourceKey;
  doc_count: number;
  latency: { values: { '95.0': number | null } };
  problems: { doc_count: number };
}

interface SourcePage {
  after_key?: SourceKey;
  buckets: SourceBucket[];
}

export const getQueryLogSources = async (
  client: ElasticsearchClient,
  { range, to, clusterUuid, includeBackground }: SummaryRequest,
  signal: AbortSignal
): Promise<QueryLogSource[]> => {
  // Composite avoids shard-local top-N truncation. Keep only the ten leaders between pages.
  const leaders: SourceBucket[] = [];
  let after: SourceKey | undefined;
  do {
    signal.throwIfAborted();
    const result = await client.search<never, { sources: SourcePage }>(
      {
        index: QUERY_LOGS_INDEX,
        size: 0,
        track_total_hits: false,
        allow_partial_search_results: false,
        query: {
          bool: {
            filter: [
              { range: { '@timestamp': { gte: to - RANGES[range].duration, lt: to } } },
              ...(clusterUuid ? [{ term: { [CLUSTER_UUID_FIELD]: clusterUuid } }] : []),
            ],
            must_not: [QUERY_LOGS_SELF_SEARCH, ...(includeBackground ? [] : [BACKGROUND_FILTER])],
          },
        },
        aggs: {
          sources: {
            composite: {
              sources: [
                { apiKey: { terms: { field: 'apikey.name', missing_bucket: true } } },
                { user: { terms: { field: 'user.name', missing_bucket: true } } },
              ],
              size: PAGE_SIZE,
              ...(after && { after }),
            },
            aggs: {
              latency: { percentiles: { field: DURATION_FIELD, percents: [95] } },
              problems: { filter: PROBLEM_FILTER },
            },
          },
        },
      },
      { signal, opaqueId: QUERY_LOGS_OPAQUE_ID }
    );
    if (
      result.timed_out ||
      result.terminated_early ||
      result._shards.failed ||
      !result.aggregations
    ) {
      throw new Error('Incomplete query logs search');
    }
    const { buckets, after_key: next } = result.aggregations.sources;
    leaders.push(...buckets);
    leaders.sort((a, b) => b.doc_count - a.doc_count);
    if (leaders.length > SOURCE_LIMIT) leaders.length = SOURCE_LIMIT;
    if (buckets.length < PAGE_SIZE) break;
    if (!next || (after && next.apiKey === after.apiKey && next.user === after.user)) {
      throw new Error('Incomplete query logs source page');
    }
    after = next;
  } while (after);
  return leaders.map(({ key: { apiKey, user }, doc_count: count, latency, problems }) => ({
    apiKey: apiKey ?? undefined,
    user: user ?? undefined,
    count,
    p95: latency.values['95.0'],
    problems: problems.doc_count,
  }));
};
