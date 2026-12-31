/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { MAX_KI_CONNECTIONS } from '../../common/constants';
import {
  RELATIONSHIP_FROM_ATTRIBUTE,
  RELATIONSHIP_KI_TYPE,
  RELATIONSHIP_RELATION_ATTRIBUTE,
  RELATIONSHIP_TO_ATTRIBUTE,
} from '../../common/dreaming';
import type { AiIndexDest } from '../../common/http_api/ai_indices';
import type {
  KiConnection,
  KiConnectionDirection,
  KiConnectionEnd,
  KiDocument,
  ListKiConnectionsResponse,
} from '../../common/http_api/knowledge_indicators';
import { readKiDocumentLifecycleStatus } from '../../common/ki_lifecycle_status';
import { kiUri } from '../../common/ki_uri';
import { pickCurrentRevision, REVISION_TIE_WINDOW } from './ki_get';
import { findReferenceTargets, isKiDocumentVisible } from './ki_reference_targets';
import { relationshipEndsFilter } from './ki_relationships';

const CONNECTION_SOURCE = [
  'id',
  'type',
  'title',
  'attributes',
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
  direction: KiConnectionDirection;
  otherId: string;
}

interface LinkedRelationship {
  hit: RelationshipHit;
  id: string;
  link: RelationshipLink;
}

/**
 * The current revision of each relationship that goes from or to the KI, most recently updated first.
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
        filter: [{ term: { type: RELATIONSHIP_KI_TYPE } }, relationshipEndsFilter([kiId])],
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

const linkOf = (document: KiDocument, kiId: string): RelationshipLink | undefined => {
  const {
    [RELATIONSHIP_RELATION_ATTRIBUTE]: relation,
    [RELATIONSHIP_FROM_ATTRIBUTE]: from,
    [RELATIONSHIP_TO_ATTRIBUTE]: to,
  } = document.attributes ?? {};
  if (typeof relation !== 'string' || typeof from !== 'string' || typeof to !== 'string') {
    return undefined;
  }
  if (from === kiId) {
    return { relation, direction: 'outgoing', otherId: to };
  }
  return to === kiId ? { relation, direction: 'incoming', otherId: from } : undefined;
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
      relationship: { id, ...(typeof title === 'string' && { title }) },
      relation: link.relation,
      direction: link.direction,
      ki,
    };
  });
  return { connections, truncated: linked.length > MAX_KI_CONNECTIONS };
};
