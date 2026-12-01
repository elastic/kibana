/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import Boom from '@hapi/boom';
import type { Logger } from '@kbn/core/server';

import { bulkIndexWithOccRetry, toOccHit } from './bulk_occ_index';
import { paginateWithSearchAfter } from './paginate_with_search_after';
import { updateWorkflowYamlFields } from '../../../common/lib/yaml';
import type { WorkflowProperties, WorkflowStorage } from '../../storage/workflow_storage';
import { unscheduleWorkflowTasks } from '../../task_defs/unschedule_workflow_tasks';
import type { WorkflowTaskScheduler } from '../../tasks/workflow_task_scheduler';

export const mutateWorkflowToDisabled = (source: WorkflowProperties): WorkflowProperties => {
  const updatedYaml = updateWorkflowYamlFields(source.yaml, { enabled: false }, false);
  return {
    ...source,
    enabled: false,
    yaml: updatedYaml,
  };
};

/**
 * Disables all enabled workflows. When `spaceId` is set, scopes the operation
 * to that space (user-initiated opt-out); otherwise operates across all spaces
 * for system availability (license / config). Sets `enabled: false`, patches
 * YAML accordingly, and unschedules any scheduled tasks.
 */
export const disableAllWorkflows = async (params: {
  storage: WorkflowStorage;
  accessControlFilter?: estypes.QueryDslQueryContainer;
  assertCanEdit?: (workflow: WorkflowProperties, id: string) => void;
  taskScheduler: WorkflowTaskScheduler | null;
  /**
   * Decides, when Task Manager is about to delete a disabled workflow's task, whether the
   * workflow is still disabled as written here. Without it, tasks are removed unconditionally.
   */
  shouldRemoveTask?: (id: string, document: WorkflowProperties) => Promise<boolean>;
  logger: Logger;
  spaceId?: string;
  canModifyBoundWorkflows?: boolean;
}): Promise<{
  total: number;
  disabled: number;
  failures: Array<{ id: string; error: string }>;
  disabledWorkflows: Array<{ id: string; document: WorkflowProperties }>;
}> => {
  const {
    storage,
    taskScheduler,
    shouldRemoveTask,
    logger,
    spaceId,
    accessControlFilter,
    assertCanEdit,
    canModifyBoundWorkflows = true,
  } = params;
  const bumpVersion = Boolean(spaceId);
  const client = storage.getClient();
  const pageSize = 1000;
  const failures: Array<{ id: string; error: string }> = [];
  const disabledIds: string[] = [];
  const disabledWorkflows: Array<{ id: string; document: WorkflowProperties }> = [];

  const query = {
    bool: {
      must: [
        { term: { enabled: true } },
        ...(spaceId ? [{ term: { spaceId } }] : []),
        ...(accessControlFilter ? [accessControlFilter] : []),
      ],
      must_not: [{ exists: { field: 'deleted_at' } }],
    },
  };
  const sort = [{ updated_at: { order: 'desc' as const } }, '_shard_doc'];

  const { totalProcessed } = await paginateWithSearchAfter<WorkflowProperties>(
    {
      search: (searchAfter) =>
        client.search({
          query,
          size: pageSize,
          sort,
          _source: true,
          seq_no_primary_term: true,
          track_total_hits: false,
          ...(searchAfter ? { search_after: searchAfter } : {}),
        }),
      pageSize,
      logger,
      operationName: 'disableAllWorkflows',
    },
    async (hits) => {
      try {
        const occHits = hits.map((hit) => toOccHit(hit));
        const {
          successIds,
          successfulDocuments,
          failures: bulkFailures,
        } = await bulkIndexWithOccRetry({
          client,
          hits: occHits,
          mutate: (hit) => {
            assertCanEdit?.(hit._source, hit._id);
            // This runs again on the refreshed document after an OCC conflict.
            if (hit._source.definition?.settings?.run_as && !canModifyBoundWorkflows) {
              throw Boom.forbidden(
                'Modifying a service-account workflow requires manage_security.'
              );
            }
            return mutateWorkflowToDisabled(hit._source);
          },
          logger,
          bumpVersion,
        });

        failures.push(...bulkFailures);

        if (successIds.length > 0) {
          disabledWorkflows.push(...successfulDocuments);
          disabledIds.push(...successIds);
          const disabledById = new Map(
            successfulDocuments.map(({ id, document }) => [id, document])
          );
          await unscheduleWorkflowTasks(
            successIds,
            taskScheduler,
            shouldRemoveTask
              ? (id) => {
                  const document = disabledById.get(id);
                  return document ? shouldRemoveTask(id, document) : Promise.resolve(false);
                }
              : undefined
          );
        }
      } catch (error) {
        hits.forEach((hit) => {
          failures.push({
            id: hit._id,
            error: error instanceof Error ? error.message : String(error),
          });
        });
      }
    }
  );

  logger.info(
    `Disabled ${disabledIds.length} workflows${
      spaceId ? ` in space ${spaceId}` : ' across all spaces'
    } (${failures.length} failures)`
  );

  return {
    total: totalProcessed,
    disabled: disabledIds.length,
    failures,
    disabledWorkflows,
  };
};
