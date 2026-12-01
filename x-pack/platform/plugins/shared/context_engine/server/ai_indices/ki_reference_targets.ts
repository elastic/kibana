/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ElasticsearchClient } from '@kbn/core/server';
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
import { pickCurrentRevision, REVISION_TIE_WINDOW } from './ki_get';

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

/**
 * The current revision of each data stream KI. Matches `id` only: collapsing puts every document
 * without one into a single bucket.
 */
const searchDataStream = async (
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
          sort: [{ '@timestamp': { order: 'desc', unmapped_type: 'date' } }],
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
 * that is missing or hidden in the space is left out.
 */
export const findReferenceTargets = async (
  esClient: ElasticsearchClient,
  {
    dest,
    spaceId,
    references,
    abortSignal,
  }: {
    dest: AiIndexDest;
    spaceId: string;
    references: ReadonlyArray<KiDocumentReference | null> | undefined;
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
  for (const { _id, _index, _source: document } of hits) {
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
