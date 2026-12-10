/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { ENTITY_ID_FIELD } from '../../../common/domain/definitions/common_fields';
import { MAX_TERMS, type RelationshipsIndex } from './relationships_reader';

// The Entity Store's own format: each entity lists the targets of its relationships of a kind in
// entity.relationships.<kind>.ids. A search by target finds the entities whose arrays hold any of
// the targets, one terms query for each kind, and the targets are picked out of each array, since
// an array also holds targets that weren't asked for. Each terms query repeats the targets, so a
// search carries fewer of them than on the edges index, to keep requests the same size: with every
// kind's ids in one request, 25 kinds made requests of about 65 MB.

const IDS_PREFIX = 'entity.relationships.';
const IDS_SUFFIX = '.ids';
const idsField = (kind: string): string => `${IDS_PREFIX}${kind}${IDS_SUFFIX}`;

/** The kind whose relationships an ids field holds, or undefined for any other field. */
export const kindOfIdsField = (field: string): string | undefined =>
  field.startsWith(IDS_PREFIX) && field.endsWith(IDS_SUFFIX)
    ? field.slice(IDS_PREFIX.length, -IDS_SUFFIX.length)
    : undefined;

/**
 * The relationship arrays on the space's latest entities index, read for relationships of these
 * kinds. A kind without a field in the index's mapping has no relationships, so it's left out of
 * the search.
 */
export const relationshipArraysIndex = async (
  esClient: ElasticsearchClient,
  index: string,
  kinds: readonly string[]
): Promise<RelationshipsIndex> => {
  const mappings = await esClient.indices.getFieldMapping({ index, fields: kinds.map(idsField) });
  const mapped = new Set(
    Object.values(mappings).flatMap(({ mappings: fields }) => Object.keys(fields))
  );
  const fields = kinds
    .map((kind) => ({ kind, field: idsField(kind) }))
    .filter(({ field }) => mapped.has(field));

  return {
    index,
    chunkSize: Math.max(1, Math.floor(MAX_TERMS / Math.max(1, fields.length))),
    query: (targetIds) =>
      fields.length === 0
        ? { match_none: {} }
        : {
            bool: {
              filter: [
                {
                  bool: {
                    should: fields.map(({ field }) => ({ terms: { [field]: [...targetIds] } })),
                    minimum_should_match: 1,
                  },
                },
              ],
            },
          },
    queryAll:
      fields.length === 0
        ? { match_none: {} }
        : {
            bool: {
              filter: [
                {
                  bool: {
                    should: fields.map(({ field }) => ({ exists: { field } })),
                    minimum_should_match: 1,
                  },
                },
              ],
            },
          },
    docvalueFields: [ENTITY_ID_FIELD, ...fields.map(({ field }) => field)],
    relationshipsIn: (hit, targetIds) => {
      const entityId = String(hit[ENTITY_ID_FIELD]?.[0] ?? '');
      return fields.flatMap(({ kind, field }) =>
        ((hit[field] ?? []) as string[])
          .filter((targetEntityId) => !targetIds || targetIds.has(targetEntityId))
          .map((targetEntityId) => ({ entityId, kind, targetEntityId }))
      );
    },
  };
};
