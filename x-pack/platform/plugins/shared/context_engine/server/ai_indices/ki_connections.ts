/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { MAX_KI_CONNECTIONS } from '../../common/constants';
import { RELATIONSHIP_KI_TYPE, RELATIONSHIP_RELATION_ATTRIBUTE } from '../../common/dreaming';
import type { AiIndexDest } from '../../common/http_api/ai_indices';
import type {
  KiConnection,
  KiConnectionEnd,
  KiDocument,
  ListKiConnectionsResponse,
} from '../../common/http_api/knowledge_indicators';
import { readKiDocumentLifecycleStatus } from '../../common/ki_lifecycle_status';
import { kiIdFromUri, kiUri } from '../../common/ki_uri';
import { pickCurrentRevision, REVISION_TIE_WINDOW } from './ki_get';
import { findReferenceTargets, isKiDocumentVisible } from './ki_reference_targets';

const CONNECTION_SOURCE = [
  'id',
  'type',
  'title',
  'attributes',
  'references',
  'governance.lifecycle.status',
  'permissions',
  'updated_at',
];

const PAGE_SIZE = MAX_KI_CONNECTIONS + 1;

const NEWEST_REVISION_FIRST: estypes.Sort = [
  { '@timestamp': { order: 'desc', unmapped_type: 'date' } },
];

const NEWEST_UPDATED_FIRST: estypes.Sort = [
  { updated_at: { order: 'desc', unmapped_type: 'date' } },
  ...NEWEST_REVISION_FIRST,
];

type RelationshipHit = estypes.SearchHit<KiDocument>;

interface RelationshipLink {
  relation: string;
  otherId: string;
}

interface LinkedRelationship {
  hit: RelationshipHit;
  id: string;
  link: RelationshipLink;
}

/**
 * The current revision of each relationship that references the KI, most recently updated first.
 * Deleted relationships are kept. On a data stream the tombstone is the current revision, and
 * filtering it out in the query would surface the live revision before it.
 */
const searchLinkingRelationships = async (
  esClient: ElasticsearchClient,
  dest: AiIndexDest,
  kiId: string
): Promise<RelationshipHit[]> => {
  const response = await esClient.search<KiDocument>({
    index: dest.value,
    ignore_unavailable: true,
    allow_no_indices: true,
    size: PAGE_SIZE,
    _source: false,
    sort: NEWEST_UPDATED_FIRST,
    query: {
      bool: {
        filter: [
          { term: { type: RELATIONSHIP_KI_TYPE } },
          { term: { 'references.uri': kiUri(kiId) } },
        ],
      },
    },
    collapse: {
      field: 'id',
      inner_hits: {
        name: 'revisions',
        size: REVISION_TIE_WINDOW,
        sort: NEWEST_REVISION_FIRST,
        _source: CONNECTION_SOURCE,
      },
    },
  });
  return response.hits.hits.flatMap((hit) => {
    const revisions = (hit.inner_hits?.revisions?.hits.hits ?? []) as RelationshipHit[];
    const current = pickCurrentRevision(revisions);
    return current ? [current] : [];
  });
};

const isRelationship = ({ type }: KiDocument): boolean =>
  [type].flat().includes(RELATIONSHIP_KI_TYPE);

const isCurrent = (document: KiDocument | undefined, spaceId: string): document is KiDocument =>
  document !== undefined &&
  isRelationship(document) &&
  readKiDocumentLifecycleStatus(document) !== 'deleted' &&
  isKiDocumentVisible(document, spaceId);

const endIds = (document: KiDocument): string[] =>
  (document.references ?? []).flatMap(({ uri, relation }) =>
    relation === 'relates_to' && uri !== undefined ? (kiIdFromUri(uri) ?? []) : []
  );

/**
 * The id of the other `relates_to` end of a relationship whose one end is `kiId`. The search matches
 * `references.uri` under any relation, so a relationship `derived_from` the KI is not a link to it.
 */
const otherEndId = (document: KiDocument, kiId: string): string | undefined => {
  const ends = endIds(document);
  return ends.includes(kiId) ? ends.find((id) => id !== kiId) : undefined;
};

const linkOf = (document: KiDocument, kiId: string): RelationshipLink | undefined => {
  const relation = document.attributes?.[RELATIONSHIP_RELATION_ATTRIBUTE];
  const otherId = otherEndId(document, kiId);
  return typeof relation === 'string' && otherId !== undefined ? { relation, otherId } : undefined;
};

const linkedRelationship = (
  hit: RelationshipHit,
  kiId: string,
  spaceId: string
): LinkedRelationship | undefined => {
  const { _source: document } = hit;
  const id = document?.id;
  const link = isCurrent(document, spaceId) ? linkOf(document, kiId) : undefined;
  return typeof id === 'string' && link !== undefined ? { hit, id, link } : undefined;
};

export interface FindKiConnectionsOptions {
  dest: AiIndexDest;
  spaceId: string;
  kiId: string;
  logger: Logger;
}

/** The relationships that link a KI, most recently updated first, with the KI at the other end of each. */
export const findKiConnections = async (
  esClient: ElasticsearchClient,
  { dest, spaceId, kiId, logger }: FindKiConnectionsOptions
): Promise<ListKiConnectionsResponse> => {
  const hits = await searchLinkingRelationships(esClient, dest, kiId);
  const linked = hits.flatMap((hit) => {
    const relationship = linkedRelationship(hit, kiId, spaceId);
    return relationship ? [relationship] : [];
  });
  const page = linked.slice(0, MAX_KI_CONNECTIONS);

  const otherIds = [...new Set(page.map(({ link }) => link.otherId))];
  const targets =
    otherIds.length === 0
      ? {}
      : await findReferenceTargets(esClient, {
          dest,
          spaceId,
          references: otherIds.map((otherId) => ({ uri: kiUri(otherId) })),
        }).catch((error) => {
          logger.warn(
            `Could not look up the connected KIs of KI '${kiId}' in '${dest.value}', showing their ids only: ${
              error instanceof Error ? error.message : String(error)
            }`
          );
          return {};
        });

  const connections = page.map(({ hit, id, link }): KiConnection => {
    const title = hit._source?.title;
    const target = targets[kiUri(link.otherId)];
    const ki: KiConnectionEnd = target
      ? {
          id: link.otherId,
          index: target.index,
          status: target.status,
          ...(target.title !== undefined && { title: target.title }),
          ...(target.type !== undefined && { type: target.type }),
        }
      : { id: link.otherId };
    return {
      relationship: { id, index: hit._index, ...(typeof title === 'string' && { title }) },
      relation: link.relation,
      ki,
    };
  });
  return { connections, truncated: linked.length > MAX_KI_CONNECTIONS };
};
