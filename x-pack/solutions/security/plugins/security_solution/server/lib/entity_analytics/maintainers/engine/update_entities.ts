/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';

import type { ElasticsearchClient } from '@kbn/core/server';
import type { Logger } from '@kbn/logging';
import type { EntityUpdateClient, BulkObject } from '@kbn/entity-store/server';
import type { Entity } from '@kbn/entity-store/common/domain/definitions/entity.gen';
import { getEntitiesAlias, ENTITY_LATEST } from '@kbn/entity-store/common/domain/entity_index';

import type { EntityRelationshipRecord } from './types';
import { entityTypeFromEuid } from './types';
import { errMsg } from './es_errors';

/**
 * Candidate target EUIDs checked per search. Must stay below the entity index's
 * `index.max_result_window` (10,000 by default): one hit comes back per existing
 * ID, so a larger chunk is rejected outright rather than truncated.
 */
export const TARGET_VALIDATION_CHUNK_SIZE = 5_000;

// Must stay in sync with hashEuid in entity_store/common/domain/euid/hash_euid.ts.
// Avoids a cross-plugin import of a private module.
export const hashEntityId = (id: string): string => createHash('sha256').update(id).digest('hex');

type ValidRecord = EntityRelationshipRecord & { entityId: string };

interface MergedRelationships {
  [relType: string]: Set<string>;
}

function hasAnyTargets(record: EntityRelationshipRecord): boolean {
  return Object.values(record.relationships).some((rel) => rel.length > 0);
}

function filterValid(records: EntityRelationshipRecord[]): ValidRecord[] {
  return records.filter((r): r is ValidRecord => r.entityId !== null && hasAnyTargets(r));
}

function mergeRecords(records: ValidRecord[]): Map<string, MergedRelationships> {
  const merged = new Map<string, MergedRelationships>();
  for (const record of records) {
    let entity = merged.get(record.entityId);
    if (!entity) {
      entity = {};
      merged.set(record.entityId, entity);
    }
    for (const [relType, rel] of Object.entries(record.relationships)) {
      if (!entity[relType]) {
        entity[relType] = new Set();
      }
      for (const id of rel) {
        entity[relType].add(id);
      }
    }
  }
  return merged;
}

/**
 * Queries the entity index for a batch of candidate target EUIDs and returns
 * only those that exist as entity documents. Uses a `terms` query on
 * `entity.id` with `_source: false` — fetches nothing but the matched doc IDs.
 *
 * This is the target-validation step (Step 3.5) between mergeRecords and
 * bulkUpdateEntity. Without it, raw_identifiers-based maintainers would write
 * EUIDs derived from `host.name` values that have never been indexed as
 * entities, producing dangling IDs in `entity.relationships.*.ids`.
 *
 * Uses the `entities-latest-{namespace}` alias: it survives mapping-version rollovers
 * and, unlike the neutral wildcard pattern, still matches legacy `security_{namespace}`
 * indices before the shared-index migration runs — same name the raw_identifiers
 * query itself uses in Step 2.
 *
 * Candidates are checked in chunks of `TARGET_VALIDATION_CHUNK_SIZE`: a single
 * page can carry more unique targets than `index.max_result_window` allows in one
 * search (a Workday page of 3,500 managers routinely has 10k+ reports).
 *
 * A failed search is not logged here: it is rethrown with the failing chunk in the
 * message (original error kept as `cause`) so the engine's stage handler logs it once.
 */
export const matchExistingTargetIds = async (
  esClient: ElasticsearchClient,
  namespace: string,
  candidateIds: Set<string>
): Promise<Set<string>> => {
  if (candidateIds.size === 0) return new Set();

  const index = getEntitiesAlias(ENTITY_LATEST, namespace);
  const ids = Array.from(candidateIds);
  const chunkCount = Math.ceil(ids.length / TARGET_VALIDATION_CHUNK_SIZE);
  const existing = new Set<string>();

  for (let chunkIndex = 0; chunkIndex < chunkCount; chunkIndex++) {
    const chunk = ids.slice(
      chunkIndex * TARGET_VALIDATION_CHUNK_SIZE,
      (chunkIndex + 1) * TARGET_VALIDATION_CHUNK_SIZE
    );
    const result = await esClient
      .search({
        index,
        size: chunk.length,
        _source: false,
        query: { terms: { 'entity.id': chunk } },
        fields: ['entity.id'],
      })
      .catch((err: unknown) => {
        throw new Error(
          `Target ID validation failed on chunk ${chunkIndex + 1}/${chunkCount} ` +
            `(${chunk.length} of ${ids.length} candidates) against "${index}": ${errMsg(err)}`,
          { cause: err }
        );
      });

    for (const hit of result.hits.hits) {
      const fieldVal = (hit.fields as Record<string, unknown> | undefined)?.['entity.id'];
      const id = Array.isArray(fieldVal)
        ? (fieldVal[0] as string)
        : (fieldVal as string | undefined);
      if (id) existing.add(id);
    }
  }
  return existing;
};

/**
 * Result of a `writeEntityIds` call. Surfaces the three buckets that the
 * `bulkUpdateEntity` response distinguishes so the engine can include them
 * in its run summary instead of swallowing them in a debug log.
 *
 * - `updated`: entities whose relationships were merged + persisted.
 * - `notFound`: 404 responses — actor EUID isn't in the entity store yet
 *   (extraction lag, namespace mismatch, suppression). Not a write failure
 *   by itself, but persistent 404s burn work every run with no user signal,
 *   so we surface the count.
 * - `errors`: non-404 failures (5xx, 4xx other than 404) — these always
 *   warrant an investigation.
 * - `targetIdsNotInStore`: target EUIDs removed because they had no matching entity
 *   document in the store at write time (dangling-ID prevention).
 */
/** Accumulated metrics from a writeEntityIds call — safe to sum across pages. */
export interface WriteEntityIdsResult {
  updated: number;
  notFound: number;
  errors: number;
  /** Count of target EUIDs filtered out because they don't exist in the entity store. */
  targetIdsNotInStore: number;
  /**
   * Applied writes per relationship type, keyed by rel-type string
   * (e.g. `{ accesses_frequently: 40, accesses_infrequently: 25 }`).
   * Counted from the merged map after `bulkUpdateEntity`, excluding entities
   * whose bulk-update item failed. `BulkObjectResponse._id` is the hashed
   * EUID, so we hash each entityId to match against the failed-hash set.
   */
  relationshipTypeApplied: Record<string, number>;
  /**
   * Target ids written per relationship type, summed over the same entities that
   * `relationshipTypeApplied` counts. A write replaces the entity's list for that type,
   * so this is the size of the lists as written, not the number of ids that are new.
   */
  relationshipTypeLinks: Record<string, number>;
  /**
   * Ids the writes added to and removed from the stored lists, per relationship type, over the
   * same entities as `relationshipTypeLinks`. Holds an entry for every type written, unless the
   * type is in `relationshipTypesNotCompared`.
   */
  relationshipTypeLinkChanges: Record<string, LinkChanges>;
  /** Relationship types written without reading the stored lists first, so their changes are unknown. */
  relationshipTypesNotCompared: string[];
}

/** Ids a write added to and removed from the stored lists of one relationship type. */
export interface LinkChanges {
  added: number;
  removed: number;
}

/** Per-call state returned alongside WriteEntityIdsResult — not meaningful to accumulate across pages. */
export interface WriteEntityIdsPageState {
  /**
   * Set of target EUIDs confirmed to exist in the entity store. Only populated
   * when `validateTargetIds` was true. Callers can use this to filter downstream
   * writes (e.g. metadata) to the same validated set.
   */
  validTargetIds?: Set<string>;
  /**
   * Set of actor entity IDs whose bulk-update item succeeded (no error response).
   * Always populated — empty when no records were written. Used by the caller to
   * gate the metadata write so only actors that landed in the latest index get a
   * metadata record; prevents metadata from accumulating for actors that are 404
   * (not yet in the entity store).
   */
  succeededEntityIds: Set<string>;
}

/**
 * Removes target EUIDs not present in `existingIds` from every actor's
 * relationship sets. Deletes empty rel-type entries so downstream code can
 * skip actors whose all targets were pruned. Returns the count of removed IDs.
 */
function pruneNonExistingTargets(
  merged: Map<string, MergedRelationships>,
  existingIds: Set<string>
): number {
  let dropped = 0;
  for (const mergedRels of merged.values()) {
    for (const [relType, idSet] of Object.entries(mergedRels)) {
      for (const id of idSet) {
        if (!existingIds.has(id)) {
          idSet.delete(id);
          dropped++;
        }
      }
      if (idSet.size === 0) {
        delete mergedRels[relType];
      }
    }
  }
  return dropped;
}

const EMPTY_RESULT: WriteEntityIdsResult & WriteEntityIdsPageState = {
  updated: 0,
  notFound: 0,
  errors: 0,
  targetIdsNotInStore: 0,
  relationshipTypeApplied: {},
  relationshipTypeLinks: {},
  relationshipTypeLinkChanges: {},
  relationshipTypesNotCompared: [],
  succeededEntityIds: new Set(),
};

interface StoredEntity {
  entity?: {
    id?: string;
    relationships?: Record<string, { ids?: string | string[] } | undefined>;
  };
}

/** Stored relationship ids per entity id, then per relationship type. */
type StoredRelationshipIds = Map<string, Record<string, Set<string>>>;

const toStoredIdSets = (
  relationships: NonNullable<StoredEntity['entity']>['relationships']
): Record<string, Set<string>> => {
  const idSets: Record<string, Set<string>> = {};
  for (const [relType, relationship] of Object.entries(relationships ?? {})) {
    const ids = relationship?.ids ?? [];
    idSets[relType] = new Set(Array.isArray(ids) ? ids : [ids]);
  }
  return idSets;
};

/**
 * Reads the relationship ids the store holds for the entities about to be written, so the
 * write can be counted as ids added and removed. Returns undefined when the read fails: the
 * counts are telemetry and must not stop the write.
 *
 * Goes through the CRUD client so the read hits the index the write goes to. Earlier writes
 * of the same run are visible because `bulkUpdateEntity` waits for a refresh.
 */
const readStoredRelationshipIds = async (
  crudClient: EntityUpdateClient,
  logger: Logger,
  merged: Map<string, MergedRelationships>,
  logPrefix: string
): Promise<StoredRelationshipIds | undefined> => {
  const entityIds = Array.from(merged.keys());
  const relTypes = new Set(Array.from(merged.values()).flatMap((rels) => Object.keys(rels)));
  const source = [
    'entity.id',
    ...Array.from(relTypes, (relType) => `entity.relationships.${relType}.ids`),
  ];
  const stored: StoredRelationshipIds = new Map();

  try {
    for (let start = 0; start < entityIds.length; start += TARGET_VALIDATION_CHUNK_SIZE) {
      const chunk = entityIds.slice(start, start + TARGET_VALIDATION_CHUNK_SIZE);
      const { entities } = await crudClient.listEntities({
        filter: { terms: { 'entity.id': chunk } },
        size: chunk.length,
        source,
      });
      for (const { entity } of entities as StoredEntity[]) {
        if (entity?.id) {
          stored.set(entity.id, toStoredIdSets(entity.relationships));
        }
      }
    }
    return stored;
  } catch (err) {
    logger.warn(
      `${logPrefix} Could not read the stored relationship ids, so ids added and removed ` +
        `are not counted for this page: ${errMsg(err)}`
    );
    return undefined;
  }
};

const countLinkChanges = (written: Set<string>, stored: Set<string> | undefined): LinkChanges => {
  if (!stored) return { added: written.size, removed: 0 };
  let kept = 0;
  for (const id of written) {
    if (stored.has(id)) kept++;
  }
  return { added: written.size - kept, removed: stored.size - kept };
};

/**
 * Counts what the bulk update landed, per relationship type: entities written, ids written,
 * and ids added and removed against `storedIds`. Leaves out entities whose bulk item failed.
 * `bulkUpdateEntity` returns hashed EUIDs in `_id`, so each entity id is hashed to match.
 */
const tallyAppliedWrites = (
  merged: Map<string, MergedRelationships>,
  failedHashes: Set<string>,
  storedIds: StoredRelationshipIds | undefined
): Pick<
  WriteEntityIdsResult,
  | 'relationshipTypeApplied'
  | 'relationshipTypeLinks'
  | 'relationshipTypeLinkChanges'
  | 'relationshipTypesNotCompared'
> &
  Pick<WriteEntityIdsPageState, 'succeededEntityIds'> => {
  const relationshipTypeApplied: Record<string, number> = {};
  const relationshipTypeLinks: Record<string, number> = {};
  const relationshipTypeLinkChanges: Record<string, LinkChanges> = {};
  const succeededEntityIds = new Set<string>();

  for (const [entityId, mergedRels] of merged) {
    if (!failedHashes.has(hashEntityId(entityId))) {
      succeededEntityIds.add(entityId);
      for (const [relType, idSet] of Object.entries(mergedRels)) {
        // A bucketed record carries an empty list for the bucket the actor is not in. Nothing
        // is written for it, so it is not an applied write.
        if (idSet.size > 0) {
          relationshipTypeApplied[relType] = (relationshipTypeApplied[relType] ?? 0) + 1;
          relationshipTypeLinks[relType] = (relationshipTypeLinks[relType] ?? 0) + idSet.size;
          if (storedIds) {
            const { added, removed } = countLinkChanges(idSet, storedIds.get(entityId)?.[relType]);
            const changes = relationshipTypeLinkChanges[relType] ?? { added: 0, removed: 0 };
            relationshipTypeLinkChanges[relType] = {
              added: changes.added + added,
              removed: changes.removed + removed,
            };
          }
        }
      }
    }
  }

  return {
    relationshipTypeApplied,
    relationshipTypeLinks,
    relationshipTypeLinkChanges,
    relationshipTypesNotCompared: storedIds ? [] : Object.keys(relationshipTypeApplied),
    succeededEntityIds,
  };
};

export const writeEntityIds = async (
  crudClient: EntityUpdateClient,
  logger: Logger,
  records: EntityRelationshipRecord[],
  esClient: ElasticsearchClient,
  namespace: string,
  validateTargetIds = false,
  logPrefix = '',
  /** Read the stored lists before writing, to count the ids the write adds and removes. */
  compareWithStoredIds = false
): Promise<WriteEntityIdsResult & WriteEntityIdsPageState> => {
  if (records.length === 0) return EMPTY_RESULT;

  const valid = filterValid(records);
  if (valid.length === 0) return EMPTY_RESULT;

  const merged = mergeRecords(valid);

  // Step 3.5 — target validation (opt-in): collect all unique candidate target
  // EUIDs, query the entity index to find which exist, then prune the rest so
  // we never write dangling IDs into `*.relationships.*.ids`. Only enabled for
  // raw_identifiers-based maintainers whose targets are derived from free-text
  // fields — log-based maintainers derive targets from real ECS identity fields
  // that extraction already indexed, so the round-trip is unnecessary there.
  let targetIdsNotInStore = 0;
  let validTargetIds: Set<string> | undefined;
  if (validateTargetIds) {
    const allCandidateIds = new Set<string>();
    for (const mergedRels of merged.values()) {
      for (const idSet of Object.values(mergedRels)) {
        for (const id of idSet) {
          allCandidateIds.add(id);
        }
      }
    }

    validTargetIds = await matchExistingTargetIds(esClient, namespace, allCandidateIds);
    targetIdsNotInStore = pruneNonExistingTargets(merged, validTargetIds);
    if (targetIdsNotInStore > 0) {
      logger.info(
        `${logPrefix} Dropped ${targetIdsNotInStore} target EUIDs that have no entity document in the store`
      );
    }
  }

  const objects: BulkObject[] = [];
  for (const [entityId, mergedRels] of merged) {
    const relationships: Record<string, { ids: string[] }> = {};
    for (const [relType, idSet] of Object.entries(mergedRels)) {
      if (idSet.size > 0) {
        relationships[relType] = { ids: Array.from(idSet) };
      }
    }
    if (Object.keys(relationships).length > 0) {
      objects.push({
        type: entityTypeFromEuid(entityId),
        doc: {
          entity: {
            id: entityId,
            relationships,
          },
        } as unknown as Entity,
      });
    }
  }

  if (objects.length === 0)
    return {
      updated: 0,
      notFound: 0,
      errors: 0,
      targetIdsNotInStore,
      relationshipTypeApplied: {},
      relationshipTypeLinks: {},
      relationshipTypeLinkChanges: {},
      relationshipTypesNotCompared: [],
      validTargetIds,
      succeededEntityIds: new Set<string>(),
    };

  const storedIds = compareWithStoredIds
    ? await readStoredRelationshipIds(crudClient, logger, merged, logPrefix)
    : undefined;

  logger.info(`${logPrefix} Writing relationship ids for ${objects.length} entity records`);
  const responseErrors = await crudClient.bulkUpdateEntity({ objects, force: true });

  const missingErrors = responseErrors.filter((e) => e.status === 404);
  const realErrors = responseErrors.filter((e) => e.status !== 404);
  const updated = objects.length - responseErrors.length;

  // Promote 404s from `debug` to `info` when non-trivial: a single 404 is
  // expected during entity extraction lag, but a sustained run with many
  // 404s indicates a config/namespace problem worth surfacing in the run
  // summary so the caller (task scheduler, alerting) can react.
  if (missingErrors.length > 0) {
    logger.info(
      `${logPrefix} Skipped ${missingErrors.length} records: actor entities not yet in store ` +
        `(extraction lag, namespace mismatch, or suppression)`
    );
  }
  if (realErrors.length > 0) {
    logger.error(
      `${logPrefix} Failed to write ${realErrors.length} records: ${JSON.stringify(realErrors)}`
    );
  }

  logger.info(`${logPrefix} Wrote relationship ids for ${updated} entities`);

  const failedHashes = new Set(responseErrors.map((e) => e._id));

  return {
    updated,
    notFound: missingErrors.length,
    errors: realErrors.length,
    targetIdsNotInStore,
    validTargetIds,
    ...tallyAppliedWrites(merged, failedHashes, storedIds),
  };
};
