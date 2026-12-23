/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ElasticsearchClient } from '@kbn/core/server';
import { isResponseError } from '@kbn/es-errors';
import { readKiDocumentLifecycleStatus, resolveKiStatus } from '../../common/ki_lifecycle_status';
import { kiIdFromUri, kiUri } from '../../common/ki_uri';
import { buildAiIndexSpaceFilter } from '../../common/space_filter';
import { MAX_KI_REFERENCES } from '../../common/step_types/ki';
import type { AiIndexDest } from '../../common/http_api/ai_indices';
import type {
  KiDocument,
  KiDocumentReference,
  KiReferenceTarget,
} from '../../common/http_api/knowledge_indicators';
import { isVisibleInSpace } from '../dreaming/permissions';
import { kiIdQuery, pickCurrentRevision, REVISION_TIE_WINDOW } from './ki_get';

/** A found KI with the title and type that label references to it. */
export interface FoundKiReferenceTarget extends KiReferenceTarget {
  title?: string;
  type?: string;
}

const TARGET_SOURCE = [
  'id',
  'title',
  'type',
  'expires_at',
  'governance.lifecycle.status',
  'permissions',
];

type TargetHit = estypes.SearchHit<KiDocument>;

/** Documents written before `id` existed are only known by `_id`. */
const withoutIdFieldQuery = (kiIds: string[]): estypes.QueryDslQueryContainer => ({
  bool: { filter: [{ ids: { values: kiIds } }], must_not: [{ exists: { field: 'id' } }] },
});

const hitKiId = ({ _id, _source: document }: TargetHit): string | undefined =>
  typeof document?.id === 'string' ? document.id : _id;

/** Like the space filter, `null` privileges or entries count as no privilege group. */
export const isKiDocumentVisible = (document: KiDocument | undefined, spaceId: string): boolean => {
  const privileges = [document?.permissions?.kibana?.privileges ?? []]
    .flat()
    .filter((group) => typeof group === 'object' && group !== null);
  return isVisibleInSpace({ kibana: { privileges } }, spaceId);
};

const NEWEST_FIRST: estypes.Sort = [{ '@timestamp': { order: 'desc', unmapped_type: 'date' } }];

/**
 * The current revision of each data stream KI. Matches `id` only: collapsing puts every document
 * without one into a single bucket.
 */
const searchCollapsed = async (
  esClient: ElasticsearchClient,
  dest: AiIndexDest,
  kiIds: string[],
  abortSignal?: AbortSignal
): Promise<TargetHit[]> => {
  const response = await esClient.search<KiDocument>(
    {
      index: dest.value,
      ignore_unavailable: true,
      allow_no_indices: true,
      size: kiIds.length,
      _source: false,
      query: { terms: { id: kiIds } },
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

/** The hits of one search per KI, in one `msearch`. A missing index has no hits; other failures throw. */
const searchPerKi = async (
  esClient: ElasticsearchClient,
  dest: AiIndexDest,
  kiIds: string[],
  searchFor: (kiId: string) => estypes.SearchSearchRequestBody,
  abortSignal?: AbortSignal
): Promise<TargetHit[][]> => {
  const { responses } = await esClient.msearch<KiDocument>(
    {
      searches: kiIds.flatMap((kiId) => [
        { index: dest.value, ignore_unavailable: true, allow_no_indices: true },
        searchFor(kiId),
      ]),
    },
    { signal: abortSignal }
  );
  return responses.map((response) => {
    if (!('error' in response)) {
      return response.hits.hits;
    }
    if (response.status === 404) {
      return [];
    }
    throw new Error(
      `Could not look up referenced KIs (${response.status}): ${
        response.error.reason ?? response.error.type
      }`
    );
  });
};

/** The current revision of each KI, one search per KI, for data streams that cannot collapse. */
const searchEach = async (
  esClient: ElasticsearchClient,
  dest: AiIndexDest,
  kiIds: string[],
  abortSignal?: AbortSignal
): Promise<TargetHit[]> => {
  const hitsPerKi = await searchPerKi(
    esClient,
    dest,
    kiIds,
    (kiId) => ({
      size: REVISION_TIE_WINDOW,
      sort: NEWEST_FIRST,
      _source: TARGET_SOURCE,
      query: kiIdQuery(kiId),
    }),
    abortSignal
  );
  return hitsPerKi.flatMap((hits) => {
    const current = pickCurrentRevision(hits);
    return current ? [current] : [];
  });
};

/** Data stream KIs without an `id` field: each is one document, so there is no revision to pick. */
const searchWithoutIdField = async (
  esClient: ElasticsearchClient,
  dest: AiIndexDest,
  kiIds: string[],
  abortSignal?: AbortSignal
): Promise<TargetHit[]> => {
  const response = await esClient.search<KiDocument>(
    {
      index: dest.value,
      ignore_unavailable: true,
      allow_no_indices: true,
      size: kiIds.length,
      _source: TARGET_SOURCE,
      query: withoutIdFieldQuery(kiIds),
    },
    { signal: abortSignal }
  );
  return response.hits.hits;
};

/**
 * Not filtered by space: a KI is hidden when its current revision is, so that is checked after.
 * Data streams whose `id` field cannot be collapsed on reject the search with a 400.
 */
const searchDataStream = async (
  esClient: ElasticsearchClient,
  dest: AiIndexDest,
  kiIds: string[],
  abortSignal?: AbortSignal
): Promise<TargetHit[]> => {
  const collapsed = await searchCollapsed(esClient, dest, kiIds, abortSignal).catch((error) => {
    if (isResponseError(error) && error.statusCode === 400) {
      return undefined;
    }
    throw error;
  });
  if (collapsed === undefined) {
    return searchEach(esClient, dest, kiIds, abortSignal);
  }
  const found = new Set(collapsed.map(hitKiId));
  const missing = kiIds.filter((kiId) => !found.has(kiId));
  if (missing.length === 0) {
    return collapsed;
  }
  return [...collapsed, ...(await searchWithoutIdField(esClient, dest, missing, abortSignal))];
};

/**
 * Each KI of an index is one document. One search per KI, so copies of one KI in several backing
 * indices cannot crowd out another; the copy in `preferredIndex` ranks first.
 */
const searchIndex = async (
  esClient: ElasticsearchClient,
  dest: AiIndexDest,
  kiIds: string[],
  spaceId: string,
  preferredIndex?: string,
  abortSignal?: AbortSignal
): Promise<TargetHit[]> => {
  const hitsPerKi = await searchPerKi(
    esClient,
    dest,
    kiIds,
    (kiId) => ({
      size: 1,
      _source: TARGET_SOURCE,
      query: {
        bool: {
          filter: [kiIdQuery(kiId), buildAiIndexSpaceFilter(spaceId)],
          ...(preferredIndex !== undefined && { should: [{ term: { _index: preferredIndex } }] }),
        },
      },
    }),
    abortSignal
  );
  return hitsPerKi.flat();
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
): Promise<Record<string, FoundKiReferenceTarget>> => {
  const kiIds = [
    ...new Set(
      (Array.isArray(references) ? references : []).flatMap((reference) => {
        const kiId = typeof reference?.uri === 'string' ? kiIdFromUri(reference.uri) : undefined;
        return kiId !== undefined ? [kiId] : [];
      })
    ),
  ].slice(0, MAX_KI_REFERENCES);
  if (kiIds.length === 0) {
    return {};
  }

  const hits =
    dest.type === 'data_stream'
      ? await searchDataStream(esClient, dest, kiIds, abortSignal)
      : await searchIndex(esClient, dest, kiIds, spaceId, preferredIndex, abortSignal);
  const targets: Record<string, FoundKiReferenceTarget> = {};
  const preferredFirst = [
    ...hits.filter(({ _index }) => _index === preferredIndex),
    ...hits.filter(({ _index }) => _index !== preferredIndex),
  ];
  for (const hit of preferredFirst) {
    const { _index, _source: document } = hit;
    const id = hitKiId(hit);
    if (id === undefined || !kiIds.includes(id) || !isKiDocumentVisible(document, spaceId)) {
      continue;
    }
    const uri = kiUri(id);
    if (targets[uri]) {
      continue;
    }
    const lifecycleStatus = document ? readKiDocumentLifecycleStatus(document) : undefined;
    targets[uri] = {
      index: _index,
      status: resolveKiStatus(
        lifecycleStatus,
        typeof document?.expires_at === 'string' ? document.expires_at : undefined
      ),
      ...(typeof document?.title === 'string' && { title: document.title }),
      ...(typeof document?.type === 'string' && { type: document.type }),
    };
  }
  return targets;
};
