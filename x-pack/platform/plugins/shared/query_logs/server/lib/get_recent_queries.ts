/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { RECENT_QUERIES_LIMIT } from '../../common/constants';
import type { QueriesRequest, QueryLogRow } from '../../common/types';
import { QUERY_LOGS_INDEX, QUERY_LOGS_OPAQUE_ID, QUERY_LOGS_SELF_SEARCH } from '../constants';
import {
  BACKGROUND_FILTER,
  CLUSTER_UUID_FIELD,
  DURATION_FIELD,
  getSourceFilter,
  PROBLEM_FILTERS,
  RANGES,
  SLOW_FILTER,
  TYPE_FIELD,
} from '../../common/query_filters';
import { encodeQueryLogId } from './query_log_id';

const INDICES_FIELD = 'elasticsearch.querylog.indices';
const CLUSTER_NAME_FIELD = 'elasticsearch.cluster.name';

export const getRecentQueries = async (
  client: ElasticsearchClient,
  {
    range,
    to,
    clusterUuid,
    includeBackground,
    problem,
    slowOnly,
    queryType,
    source,
    sourceKind,
    sourceOwner,
    sortField,
    sortDirection,
  }: QueriesRequest,
  signal: AbortSignal
): Promise<QueryLogRow[]> => {
  const from = to - RANGES[range].duration;
  const result = await client.search<never>(
    {
      index: QUERY_LOGS_INDEX,
      size: RECENT_QUERIES_LIMIT,
      track_total_hits: false,
      allow_partial_search_results: false,
      _source: false,
      docvalue_fields: [
        { field: '@timestamp', format: 'epoch_millis' },
        DURATION_FIELD,
        TYPE_FIELD,
        INDICES_FIELD,
        CLUSTER_NAME_FIELD,
        CLUSTER_UUID_FIELD,
        'apikey.name',
        'user.name',
      ],
      query: {
        bool: {
          filter: [
            { range: { '@timestamp': { gte: from, lt: to } } },
            ...(clusterUuid ? [{ term: { [CLUSTER_UUID_FIELD]: clusterUuid } }] : []),
            ...(slowOnly ? [SLOW_FILTER] : []),
            ...(queryType ? [{ term: { [TYPE_FIELD]: queryType } }] : []),
            ...(source && sourceKind ? [getSourceFilter(source, sourceKind, sourceOwner)] : []),
          ],
          must_not: [QUERY_LOGS_SELF_SEARCH, ...(includeBackground ? [] : [BACKGROUND_FILTER])],
          // Label all problems by default, or require the selected category and label its matches.
          should: [{ bool: { filter: PROBLEM_FILTERS[problem ?? 'any'], _name: 'problem' } }],
          minimum_should_match: problem ? 1 : 0,
        },
      },
      sort:
        sortField === 'duration'
          ? [
              {
                [DURATION_FIELD]: { order: sortDirection, missing: '_last', unmapped_type: 'long' },
              },
              { '@timestamp': 'desc' },
            ]
          : [{ '@timestamp': sortDirection }],
    },
    { signal, opaqueId: QUERY_LOGS_OPAQUE_ID }
  );

  if (result.timed_out || result.terminated_early || result._shards.failed) {
    throw new Error('Incomplete query logs search');
  }
  return result.hits.hits.map(({ _index, _id, fields = {}, matched_queries }) => {
    if (!_id) throw new Error('Missing query log ID');
    const timestamp = fields['@timestamp']?.[0];
    return {
      id: encodeQueryLogId({ index: _index, id: _id }),
      timestamp: timestamp == null ? undefined : Number(timestamp),
      duration: fields[DURATION_FIELD]?.[0],
      queryType: fields[TYPE_FIELD]?.[0],
      indices: fields[INDICES_FIELD]?.filter(Boolean) ?? [],
      cluster: fields[CLUSTER_NAME_FIELD]?.[0] || fields[CLUSTER_UUID_FIELD]?.[0],
      userOrApiKey: fields['apikey.name']?.[0] || fields['user.name']?.[0],
      problem: Array.isArray(matched_queries) && matched_queries.includes('problem'),
    };
  });
};
