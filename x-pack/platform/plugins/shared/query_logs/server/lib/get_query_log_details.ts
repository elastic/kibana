/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { get } from 'lodash';
import type { ElasticsearchClient } from '@kbn/core/server';
import type { QueryLogDetails } from '../../common/types';
import { QUERY_LOGS_INDEX, QUERY_LOGS_OPAQUE_ID, QUERY_LOGS_SELF_SEARCH } from '../constants';
import type { QueryLogId } from './query_log_id';

const fields = {
  query: 'elasticsearch.querylog.query',
  filter: 'elasticsearch.querylog.filter',
  params: 'elasticsearch.querylog.params',
  errorType: 'error.type',
  errorMessage: 'error.message',
  timedOut: 'elasticsearch.querylog.timed_out',
  cancelled: 'elasticsearch.querylog.cancelled',
  failedShards: 'elasticsearch.querylog.shards.failed',
  remoteClusters: 'elasticsearch.querylog.clusters.remote_count',
  failedClusters: 'elasticsearch.querylog.clusters.failed',
  partialClusters: 'elasticsearch.querylog.clusters.partial',
  traceId: 'trace.id',
  opaqueId: 'http.request.headers.x_opaque_id',
  cpuNs: 'elasticsearch.querylog.resources.cpu_ns',
  waitNs: 'elasticsearch.querylog.resources.wait_ns',
  loadNs: 'elasticsearch.querylog.resources.load_ns',
  peakMemoryBytes: 'elasticsearch.querylog.resources.peak_memory_bytes',
} as const satisfies Record<keyof QueryLogDetails, string>;

export const getQueryLogDetails = async (
  client: ElasticsearchClient,
  { index, id }: QueryLogId,
  signal: AbortSignal
): Promise<QueryLogDetails | undefined> => {
  const result = await client.search(
    {
      index: QUERY_LOGS_INDEX,
      size: 1,
      track_total_hits: false,
      allow_partial_search_results: false,
      allow_no_indices: true,
      _source: Object.values(fields),
      query: {
        bool: {
          filter: [{ term: { _index: index } }, { ids: { values: [id] } }],
          must_not: [QUERY_LOGS_SELF_SEARCH],
        },
      },
    },
    { signal, opaqueId: QUERY_LOGS_OPAQUE_ID }
  );
  if (result.timed_out || result.terminated_early || result._shards.failed) {
    throw new Error('Incomplete query logs search');
  }
  const [hit] = result.hits.hits;
  // Elasticsearch can resolve aliases in an _index term. Require the exact backing index.
  if (!hit || hit._index !== index || hit._id !== id) return;
  const source = hit._source;
  const text = (path: string) => {
    const value = get(source, path);
    return typeof value === 'string' ? value : undefined;
  };
  const number = (path: string) => {
    const value = get(source, path);
    return typeof value === 'number' ? value : undefined;
  };
  const flag = (path: string) => {
    const value = get(source, path);
    return typeof value === 'boolean' ? value : undefined;
  };
  const params = get(source, fields.params);
  return {
    query: text(fields.query),
    filter: text(fields.filter),
    params: params == null ? undefined : JSON.stringify(params, null, 2),
    errorType: text(fields.errorType),
    errorMessage: text(fields.errorMessage),
    timedOut: flag(fields.timedOut),
    cancelled: flag(fields.cancelled),
    failedShards: number(fields.failedShards),
    remoteClusters: number(fields.remoteClusters),
    failedClusters: number(fields.failedClusters),
    partialClusters: number(fields.partialClusters),
    traceId: text(fields.traceId),
    opaqueId: text(fields.opaqueId),
    cpuNs: number(fields.cpuNs),
    waitNs: number(fields.waitNs),
    loadNs: number(fields.loadNs),
    peakMemoryBytes: number(fields.peakMemoryBytes),
  };
};
