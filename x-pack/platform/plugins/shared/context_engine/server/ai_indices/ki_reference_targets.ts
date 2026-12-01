/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ElasticsearchClient } from '@kbn/core/server';
import { isResponseError } from '@kbn/es-errors';
import { readKiDocumentLifecycleStatus } from '../../common/ki_lifecycle_status';
import { kiIdFromUri, kiUri } from '../../common/ki_uri';
import { buildAiIndexSpaceFilter } from '../../common/space_filter';
import { MAX_KI_REFERENCES } from '../../common/step_types/ki';
import type { AiIndexDest } from '../../common/http_api/ai_indices';
import type {
  KiDocument,
  KiDocumentReference,
  KiReferenceTarget,
} from '../../common/http_api/knowledge_indicators';
import { kiIdQuery, pickCurrentRevision, REVISION_TIE_WINDOW } from './ki_get';

const TARGET_SOURCE = ['id', 'title', 'governance.lifecycle.status'];

type TargetHit = estypes.SearchHit<KiDocument>;

/** Matches KIs by `id`, or by `_id` for documents written before `id` existed. */
const kiIdsQuery = (kiIds: string[]): estypes.QueryDslQueryContainer => ({
  bool: {
    should: [
      { terms: { id: kiIds } },
      { bool: { filter: [{ ids: { values: kiIds } }], must_not: [{ exists: { field: 'id' } }] } },
    ],
    minimum_should_match: 1,
  },
});

const NEWEST_FIRST: estypes.Sort = [{ '@timestamp': { order: 'desc', unmapped_type: 'date' } }];

/**
 * The current revision of each data stream KI. Matches `id` only: collapsing puts every document
 * without one into a single bucket.
 */
const searchCollapsed = async (
  esClient: ElasticsearchClient,
  dest: AiIndexDest,
  kiIds: string[],
  spaceId: string,
  abortSignal?: AbortSignal
): Promise<TargetHit[]> => {
  const response = await esClient.search<KiDocument>(
    {
      index: dest.value,
      ignore_unavailable: true,
      allow_no_indices: true,
      size: kiIds.length,
      _source: false,
      query: { bool: { filter: [{ terms: { id: kiIds } }, buildAiIndexSpaceFilter(spaceId)] } },
      collapse: {
        field: 'id',
        inner_hits: {
          name: 'revisions',
          size: REVISION_TIE_WINDOW,
          sort: NEWEST_FIRST,
          _source: TARGET_SOURCE,
        },
      },
    },
    { signal: abortSignal }
  );
  return response.hits.hits.flatMap((hit) => {
    const revisions = (hit.inner_hits?.revisions?.hits.hits ?? []) as TargetHit[];
    const current = pickCurrentRevision(revisions);
    return current ? [current] : [];
  });
};

/** The current revision of each KI, one search per KI, for data streams that cannot collapse. */
const searchEach = async (
  esClient: ElasticsearchClient,
  dest: AiIndexDest,
  kiIds: string[],
  spaceId: string,
  abortSignal?: AbortSignal
): Promise<TargetHit[]> => {
  const { responses } = await esClient.msearch<KiDocument>(
    {
      searches: kiIds.flatMap((kiId) => [
        { index: dest.value, ignore_unavailable: true, allow_no_indices: true },
        {
          size: REVISION_TIE_WINDOW,
          sort: NEWEST_FIRST,
          _source: TARGET_SOURCE,
          query: { bool: { filter: [kiIdQuery(kiId), buildAiIndexSpaceFilter(spaceId)] } },
        },
      ]),
    },
    { signal: abortSignal }
  );
  return responses.flatMap((response) => {
    const current = 'error' in response ? undefined : pickCurrentRevision(response.hits.hits);
    return current ? [current] : [];
  });
};

/** Data streams whose `id` field cannot be collapsed on reject the search with a 400. */
const searchDataStream = async (
  esClient: ElasticsearchClient,
  dest: AiIndexDest,
  kiIds: string[],
  spaceId: string,
  abortSignal?: AbortSignal
): Promise<TargetHit[]> => {
  try {
    return await searchCollapsed(esClient, dest, kiIds, spaceId, abortSignal);
  } catch (error) {
    if (isResponseError(error) && error.statusCode === 400) {
      return searchEach(esClient, dest, kiIds, spaceId, abortSignal);
    }
    throw error;
  }
};

/** Not collapsed: each KI of an index is one document. */
const searchIndex = async (
  esClient: ElasticsearchClient,
  dest: AiIndexDest,
  kiIds: string[],
  spaceId: string,
  abortSignal?: AbortSignal
): Promise<TargetHit[]> => {
  const response = await esClient.search<KiDocument>(
    {
      index: dest.value,
      ignore_unavailable: true,
      allow_no_indices: true,
      size: kiIds.length * 2,
      _source: TARGET_SOURCE,
      query: { bool: { filter: [kiIdsQuery(kiIds), buildAiIndexSpaceFilter(spaceId)] } },
    },
    { signal: abortSignal }
  );
  return response.hits.hits;
};

/**
 * Looks up the KIs that `ki://` references point at, as the caller and in the given space. A KI
 * that is missing or hidden in the space is left out. Where backing indices share a KI id, the one
 * in `preferredIndex` wins.
 */
export const findReferenceTargets = async (
  esClient: ElasticsearchClient,
  {
    dest,
    spaceId,
    references,
    preferredIndex,
    abortSignal,
  }: {
    dest: AiIndexDest;
    spaceId: string;
    references: ReadonlyArray<KiDocumentReference | null> | undefined;
    preferredIndex?: string;
    abortSignal?: AbortSignal;
  }
): Promise<Record<string, KiReferenceTarget>> => {
  const kiIds = [
    ...new Set(
      (references ?? []).flatMap((reference) => {
        const kiId = typeof reference?.uri === 'string' ? kiIdFromUri(reference.uri) : undefined;
        return kiId !== undefined ? [kiId] : [];
      })
    ),
  ].slice(0, MAX_KI_REFERENCES);
  if (kiIds.length === 0) {
    return {};
  }

  const search = dest.type === 'data_stream' ? searchDataStream : searchIndex;
  const hits = await search(esClient, dest, kiIds, spaceId, abortSignal);
  const targets: Record<string, KiReferenceTarget> = {};
  const preferredFirst = [
    ...hits.filter(({ _index }) => _index === preferredIndex),
    ...hits.filter(({ _index }) => _index !== preferredIndex),
  ];
  for (const { _id, _index, _source: document } of preferredFirst) {
    const id = typeof document?.id === 'string' ? document.id : _id;
    if (id === undefined || !kiIds.includes(id)) {
      continue;
    }
    const uri = kiUri(id);
    if (targets[uri]) {
      continue;
    }
    const status = document ? readKiDocumentLifecycleStatus(document) : undefined;
    targets[uri] = {
      index: _index,
      ...(typeof document?.title === 'string' && { title: document.title }),
      ...(status !== undefined && { status }),
    };
  }
  return targets;
};
