/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors as esErrors } from '@elastic/elasticsearch';
import type { ShardStatistics } from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient } from '@kbn/core/server';
import { CASE_OBSERVABLE_SAVED_OBJECT } from '../../../common/constants';
import type { ObservablePersistedAttributes } from '../../common/types/observable';
import type { ObservableKey } from '../../services/observables/types';
import {
  buildPreviewAggregations,
  caseObservablesQuery,
  OBSERVABLE_KEY_FIELDS,
  ownersFilter,
  type PreviewAggregations,
} from '../../services/observables/utils';

interface Scope {
  spaceId: string;
  owner: string;
}

interface PreviewHit {
  _source?: {
    [CASE_OBSERVABLE_SAVED_OBJECT]: Pick<ObservablePersistedAttributes, 'type_key' | 'value'>;
  };
}

export const observableScopeFilters = ({ spaceId, owner }: Scope) => [
  { term: { type: CASE_OBSERVABLE_SAVED_OBJECT } },
  { term: { namespaces: spaceId } },
  ...ownersFilter([owner]),
];

export const assertComplete = (
  operation: string,
  response: { _shards?: ShardStatistics; timed_out?: boolean; terminated_early?: boolean }
): void => {
  if (response.timed_out) throw new esErrors.TimeoutError(`Timed out during ${operation}`);
  if (response.terminated_early || !response._shards?.total || response._shards.failed) {
    throw new Error(`Incomplete ${operation}`);
  }
};

/** Reads the oldest standalone observables for one page of cases with the same space and owner. */
export const readStandaloneKeys = async (
  {
    esClient,
    sourceIndex,
    spaceId,
    owner,
    signal,
  }: Scope & {
    esClient: ElasticsearchClient;
    sourceIndex: string;
    signal: AbortSignal;
  },
  ids: string[],
  size: number
): Promise<Map<string, ObservableKey[]>> => {
  if (!size || !ids.length) return new Map();
  const response = await esClient.search<never, PreviewAggregations<PreviewHit>>(
    {
      index: sourceIndex,
      size: 0,
      track_total_hits: false,
      allow_partial_search_results: false,
      query: caseObservablesQuery(ids, observableScopeFilters({ spaceId, owner })),
      aggs: buildPreviewAggregations(ids, size, Object.values(OBSERVABLE_KEY_FIELDS)),
    },
    { signal }
  );
  assertComplete('case observable search', response);
  const caseIds = response.aggregations?.refs.cases.caseIds;
  if (!caseIds?.buckets || caseIds.sum_other_doc_count) {
    throw new Error('Incomplete case observable aggregation');
  }
  return new Map(
    caseIds.buckets.map(({ key, reverse }) => {
      const hits = reverse.oldest?.hits.hits;
      if (!hits || hits.length !== Math.min(reverse.doc_count, size)) {
        throw new Error('Incomplete case observable top hits');
      }
      return [
        key,
        hits.map(({ _source }) => {
          const observable = _source?.[CASE_OBSERVABLE_SAVED_OBJECT];
          if (typeof observable?.type_key !== 'string' || typeof observable.value !== 'string') {
            throw new Error('Missing type key or value in case observable search');
          }
          return { typeKey: observable.type_key, value: observable.value };
        }),
      ];
    })
  );
};
