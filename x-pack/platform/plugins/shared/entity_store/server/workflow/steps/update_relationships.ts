/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import {
  createServerStepDefinition,
  type WorkflowsExtensionsServerPluginStart,
} from '@kbn/workflows-extensions/server';
import { ExecutionError, yieldToEventLoop } from '@kbn/workflows/server';
import type { SecurityPluginStart } from '@kbn/security-plugin-types-server';
import type { z } from '@kbn/zod/v4';
import { checkEntityStoreIndexPrivileges } from '../../routes/apis/utils/check_and_format_privileges';
import { ENTITY_ANALYTICS_KIBANA_FEATURE_PRIVILEGES } from '../../routes/constants';
import {
  updateRelationshipsStepCommonDefinition,
  type updateRelationshipsInputSchema,
} from '../../../common/workflow/steps/update_relationships';
import { ENTITY_LATEST, getEntitiesAlias } from '../../../common';
import { EntityType } from '../../../common/domain/definitions/entity_schema';
import { hashEuid } from '../../../common/domain/euid';
import {
  RELATIONSHIP_KINDS,
  RELATIONSHIP_OBSERVED_ACTION,
  type RelationshipKind,
  type RelationshipMetadataDoc,
} from '../../../common/domain/entity_metadata/relationship_metadata';
import type { BulkObject } from '../../domain/crud/crud_client';
import { formatBulkDropSummary } from '../../infra/elasticsearch/bulk_drop_aggregator';
import type { EntityStoreStartContract } from '../../types';

type UpdateRelationshipsInput = z.infer<typeof updateRelationshipsInputSchema>;
type TargetsCell = UpdateRelationshipsInput['values'][number][number];
type MergedRelationships = Map<RelationshipKind, Set<string>>;
type UpdateRelationshipsStage = 'entity-write' | 'metadata-write';

interface MetadataContext {
  scanId: string;
  observedAt: string;
  entitySource: string;
  lookbackWindow: string;
}

export interface UpdateRelationshipsStepDeps {
  getCreateCRUDClient: () => Promise<EntityStoreStartContract['createCRUDClient']>;
  getCreateEntityMetadataClient: () => Promise<
    EntityStoreStartContract['createEntityMetadataClient']
  >;
  getInternalEsClient: () => Promise<ElasticsearchClient>;
  getWorkflowsExtensionsStart: () => Promise<WorkflowsExtensionsServerPluginStart | undefined>;
  getSecurityStart: () => Promise<SecurityPluginStart>;
}

/**
 * Related EUIDs looked up per search. Below the `index.max_result_window` of the entities index
 * (10,000 by default): one hit comes back per EUID that exists, and a page can hold more than that.
 */
const TARGET_VALIDATION_CHUNK_SIZE = 5_000;

const HOST_EUID_PREFIX = 'host:';
const USER_EUID_PREFIX = 'user:';

const getEntityType = (entityId: string): EntityType => {
  const parsed = EntityType.safeParse(entityId.split(':')[0]);
  if (!parsed.success) {
    throw new ExecutionError({
      type: 'ValidationError',
      message: `Entity id "${entityId}" does not start with an Entity Store entity type.`,
      retryable: false,
    });
  }
  return parsed.data;
};

const toTargets = (cell: TargetsCell): string[] => {
  if (cell === null) {
    return [];
  }
  return Array.isArray(cell) ? cell : [cell];
};

/**
 * Merges the targets of every row by entity and relationship type, dropping empty ones. A row is
 * the entity id, then one cell per relationship column; `VALUES()` returns no targets as null and
 * a single target as a string. The input schema checks the column names and the row shape.
 */
const mergeRows = async (
  { columns, values }: Pick<UpdateRelationshipsInput, 'columns' | 'values'>,
  abortSignal: AbortSignal
): Promise<Map<string, MergedRelationships>> => {
  const kinds = columns
    .slice(1)
    .map(({ name }) => RELATIONSHIP_KINDS.find((kind) => kind === name));
  const merged = new Map<string, MergedRelationships>();
  for (const [entityId, ...cells] of values) {
    await yieldToEventLoop();
    if (abortSignal.aborted) {
      throw new ExecutionError({ type: 'AbortError', message: 'Operation was aborted' });
    }
    kinds.forEach((kind, position) => {
      const targets = toTargets(cells[position]);
      if (!kind || typeof entityId !== 'string' || targets.length === 0) {
        return;
      }
      const entityRelationships = merged.get(entityId) ?? new Map<RelationshipKind, Set<string>>();
      const mergedTargets = entityRelationships.get(kind) ?? new Set<string>();
      targets.forEach((target) => mergedTargets.add(target));
      entityRelationships.set(kind, mergedTargets);
      merged.set(entityId, entityRelationships);
    });
  }
  return merged;
};

/**
 * Removes the related EUIDs that have no entity in the store, and the entities left with nothing
 * to write. Returns how many related EUIDs were removed.
 */
const dropTargetsNotInStore = async (
  merged: Map<string, MergedRelationships>,
  esClient: ElasticsearchClient,
  spaceId: string,
  abortSignal: AbortSignal
): Promise<number> => {
  const candidates = new Set<string>();
  for (const relationships of merged.values()) {
    for (const targets of relationships.values()) {
      targets.forEach((target) => candidates.add(target));
    }
  }

  const index = getEntitiesAlias(ENTITY_LATEST, spaceId);
  const candidateIds = Array.from(candidates);
  const inStore = new Set<string>();
  for (let start = 0; start < candidateIds.length; start += TARGET_VALIDATION_CHUNK_SIZE) {
    const chunk = candidateIds.slice(start, start + TARGET_VALIDATION_CHUNK_SIZE);
    const { hits } = await esClient.search(
      {
        index,
        size: chunk.length,
        _source: false,
        query: { terms: { 'entity.id': chunk } },
        fields: ['entity.id'],
      },
      { signal: abortSignal }
    );
    for (const { fields } of hits.hits) {
      const value: unknown = fields?.['entity.id'];
      const id = Array.isArray(value) ? value[0] : value;
      if (typeof id === 'string') {
        inStore.add(id);
      }
    }
  }

  let dropped = 0;
  for (const [entityId, relationships] of merged) {
    for (const [kind, targets] of relationships) {
      for (const target of targets) {
        if (!inStore.has(target)) {
          targets.delete(target);
          dropped++;
        }
      }
      if (targets.size === 0) {
        relationships.delete(kind);
      }
    }
    if (relationships.size === 0) {
      merged.delete(entityId);
    }
  }
  return dropped;
};

const toBulkObject = (entityId: string, relationships: MergedRelationships): BulkObject => ({
  type: getEntityType(entityId),
  doc: {
    entity: {
      id: entityId,
      relationships: Object.fromEntries(
        Array.from(relationships, ([kind, targets]) => [kind, { ids: Array.from(targets) }])
      ),
    },
  },
});

const getUserName = (entityId: string): string | undefined => {
  if (!entityId.startsWith(USER_EUID_PREFIX)) {
    return undefined;
  }
  return entityId.slice(USER_EUID_PREFIX.length).split('@')[0];
};

const getHostName = (entityId: string): string | undefined =>
  entityId.startsWith(HOST_EUID_PREFIX) ? entityId.slice(HOST_EUID_PREFIX.length) : undefined;

const toMetadataDoc = (
  entityId: string,
  kind: RelationshipKind,
  target: string,
  { scanId, observedAt, entitySource, lookbackWindow }: MetadataContext
): RelationshipMetadataDoc => {
  const doc: RelationshipMetadataDoc = {
    '@timestamp': observedAt,
    'event.kind': 'event',
    'event.action': RELATIONSHIP_OBSERVED_ACTION,
    'entity.id': entityId,
    'entity.source': entitySource,
    Maintainer: { kind, scan_id: scanId, lookback_window: lookbackWindow },
  };
  doc[`entity.relationships.${kind}.target`] = target;

  const userName = getUserName(entityId);
  if (userName) {
    doc['related.user'] = [userName];
  }
  const hostName = getHostName(target);
  if (hostName) {
    doc['related.hosts'] = [hostName];
  }
  return doc;
};

/** Tags a failure with the stage it happened in, which the workflow reports as telemetry. */
const runStage = async <T>(stage: UpdateRelationshipsStage, run: () => Promise<T>): Promise<T> => {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ExecutionError) {
      throw error;
    }
    throw new ExecutionError({
      type: 'ApiError',
      message: error instanceof Error ? error.message : 'Unknown error occurred',
      details: {
        stage,
        error:
          error instanceof Error
            ? { name: error.name, message: error.message }
            : { message: 'Unknown error occurred' },
      },
    });
  }
};

export const getUpdateRelationshipsStepDefinition = ({
  getCreateCRUDClient,
  getCreateEntityMetadataClient,
  getInternalEsClient,
  getWorkflowsExtensionsStart,
  getSecurityStart,
}: UpdateRelationshipsStepDeps) =>
  createServerStepDefinition({
    ...updateRelationshipsStepCommonDefinition,
    handler: async (context) => {
      const {
        entity_source: entitySource,
        lookback_window: lookbackWindow,
        columns,
        values,
        validate_target_ids: validateTargetIds,
      } = context.input;
      const { workflow, execution } = context.contextManager.getContext();
      const fakeRequest = context.contextManager.getFakeRequest();

      const {
        has_write_permissions: hasWritePermissions,
        has_kibana_feature_access: hasKibanaFeatureAccess,
      } = await checkEntityStoreIndexPrivileges({
        request: fakeRequest,
        security: await getSecurityStart(),
        spaceId: workflow.spaceId,
        kibanaFeaturePrivileges: ENTITY_ANALYTICS_KIBANA_FEATURE_PRIVILEGES,
      });
      if (!hasWritePermissions || !hasKibanaFeatureAccess) {
        throw new ExecutionError({
          type: 'PermissionError',
          message: 'You do not have permission to update entity relationships in this space.',
          retryable: false,
        });
      }

      const scopedEsClient = context.contextManager.getScopedEsClient();
      const merged = await mergeRows({ columns, values }, context.abortSignal);
      const targetIdsNotInStore = validateTargetIds
        ? await runStage('entity-write', () =>
            dropTargetsNotInStore(merged, scopedEsClient, workflow.spaceId, context.abortSignal)
          )
        : 0;
      if (targetIdsNotInStore > 0) {
        context.logger.info(
          `Left out ${targetIdsNotInStore} related entity ids that have no entity in the store`
        );
      }
      const objects = Array.from(merged, ([entityId, relationships]) =>
        toBulkObject(entityId, relationships)
      );
      if (objects.length === 0) {
        return {
          output: {
            updated: 0,
            not_found: 0,
            errors: 0,
            target_ids_not_in_store: targetIdsNotInStore,
            relationship_type_applied: {},
            metadata_docs_attempted: 0,
            metadata_docs_applied: 0,
            metadata_docs_failed: 0,
          },
        };
      }

      const workflowsExtensions = await getWorkflowsExtensionsStart();
      const createCRUDClient = await getCreateCRUDClient();
      const crudClient = createCRUDClient(
        scopedEsClient,
        workflow.spaceId,
        workflowsExtensions ? () => workflowsExtensions.getClient(fakeRequest) : undefined
      );

      // `force: true` is required because relationships are not marked `allowAPIUpdate` in the
      // Entity Store field retention definitions.
      const responseErrors = await runStage('entity-write', () =>
        crudClient.bulkUpdateEntity({ objects, force: true })
      );
      const notFound = responseErrors.filter(({ status }) => status === 404).length;
      const errors = responseErrors.length - notFound;
      if (errors > 0) {
        context.logger.error(
          `Failed to write the relationships of ${errors} entities: ${JSON.stringify(
            responseErrors.filter(({ status }) => status !== 404)
          )}`
        );
      }

      // Metadata is only written for the entities that were updated, so the metadata data stream
      // never describes a relationship that is missing from the entity.
      const failedIds = new Set(responseErrors.map(({ _id: id }) => id));
      const metadataContext: MetadataContext = {
        scanId: execution.id,
        observedAt: new Date(execution.startedAt).toISOString(),
        entitySource,
        lookbackWindow,
      };
      const relationshipTypeApplied: Record<string, number> = {};
      const metadataDocs: RelationshipMetadataDoc[] = [];
      for (const [entityId, relationships] of merged) {
        if (!failedIds.has(hashEuid(entityId))) {
          for (const [kind, targets] of relationships) {
            relationshipTypeApplied[kind] = (relationshipTypeApplied[kind] ?? 0) + 1;
            for (const target of targets) {
              metadataDocs.push(toMetadataDoc(entityId, kind, target, metadataContext));
            }
          }
        }
      }

      // The metadata data stream is written as the internal user, as the entity maintainers do:
      // the user the workflow runs as was checked above and has no privileges on the data stream.
      const createEntityMetadataClient = await getCreateEntityMetadataClient();
      const entityMetadataClient = createEntityMetadataClient(
        await getInternalEsClient(),
        workflow.spaceId
      );
      const { successful, failed, dropsByType } = await runStage('metadata-write', () =>
        entityMetadataClient.bulkAppendMetadata(metadataDocs)
      );
      if (failed > 0) {
        const reasons = dropsByType?.length
          ? ` Failures by type: ${formatBulkDropSummary(dropsByType)}`
          : '';
        context.logger.error(
          `Failed to append ${failed} of ${metadataDocs.length} relationship metadata documents.${reasons}`
        );
      }

      return {
        output: {
          updated: objects.length - responseErrors.length,
          not_found: notFound,
          errors,
          target_ids_not_in_store: targetIdsNotInStore,
          relationship_type_applied: relationshipTypeApplied,
          metadata_docs_attempted: metadataDocs.length,
          metadata_docs_applied: successful,
          metadata_docs_failed: failed,
        },
      };
    },
  });
