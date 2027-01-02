/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import { isNotFoundError, isResponseError } from '@kbn/es-errors';
import type { StorageClientBulkIndexOccMetadata } from '@kbn/storage-adapter';
import { NonTerminalExecutionStatuses } from '@kbn/workflows';
import type { WorkflowExecutionListDto } from '@kbn/workflows';
import { buildWorkflowFilters, GLOBAL_WORKFLOW_SPACE_ID } from '@kbn/workflows/server';
import type {
  StepExecutionsDataClient,
  WorkflowExecutionsDataClient,
} from '@kbn/workflows-execution-engine/server';

import { WorkflowConflictError } from '@kbn/workflows-yaml';
import { bulkIndexWithOccRetry, type OccWorkflowHit } from './bulk_occ_index';
import { partitionBulkResults } from './bulk_response_helpers';
import type { WorkflowProperties, WorkflowStorage } from '../../storage/workflow_storage';
import { unscheduleWorkflowTasks } from '../../task_defs/unschedule_workflow_tasks';
import type { WorkflowTaskScheduler } from '../../tasks/workflow_task_scheduler';
import type { DeleteWorkflowsResponse } from '../workflows_management_api';
import type { SearchWorkflowExecutionsParams } from '../workflows_management_service';

type WorkflowStorageClient = ReturnType<WorkflowStorage['getClient']>;
interface WorkflowHit {
  _id?: string;
  _source?: WorkflowProperties;
  _seq_no?: number;
  _primary_term?: number;
}

const hasRunningExecutions = async (
  id: string,
  document: WorkflowProperties | undefined,
  spaceId: string,
  deps: {
    workflowExecutionsDataClient: WorkflowExecutionsDataClient;
    getWorkflowExecutions: (
      params: SearchWorkflowExecutionsParams,
      executionSpaceId: string
    ) => Promise<WorkflowExecutionListDto>;
  }
): Promise<boolean> => {
  if (document?.managed === true && document.spaceId === GLOBAL_WORKFLOW_SPACE_ID) {
    // Global definitions execute in callers' concrete spaces; deletion must check every space.
    const executions = await deps.workflowExecutionsDataClient.search({
      query: {
        bool: {
          filter: [
            { term: { workflowId: id } },
            { terms: { status: [...NonTerminalExecutionStatuses] } },
          ],
        },
      },
      size: 1,
      _source: false,
      allow_partial_search_results: false,
    });
    if (executions.timed_out || executions._shards.failed > 0) {
      throw new WorkflowConflictError(
        'Cannot delete the workflow: the active execution search was incomplete.',
        id
      );
    }
    return executions.hits.hits.length > 0;
  }
  const executions = await deps.getWorkflowExecutions(
    { workflowId: id, statuses: [...NonTerminalExecutionStatuses], size: 1 },
    spaceId
  );
  return executions.total > 0;
};

const concurrencyMetadata = (hit: WorkflowHit): StorageClientBulkIndexOccMetadata =>
  hit._seq_no !== undefined && hit._primary_term !== undefined
    ? { if_seq_no: hit._seq_no, if_primary_term: hit._primary_term }
    : {};

const prepareWorkflowsForDeletion = async (
  hits: WorkflowHit[],
  client: WorkflowStorageClient
): Promise<string[]> => {
  const disableOperations = hits
    .filter(
      (hit): hit is { _id: string; _source: WorkflowProperties } =>
        Boolean(hit._id) &&
        Boolean(hit._source) &&
        (hit._source?.enabled === true || hit._source?.access_control?.access_mode === 'private')
    )
    .map((hit) => ({
      index: {
        _id: hit._id,
        ...concurrencyMetadata(hit),
        document: {
          ...(hit._source satisfies WorkflowProperties),
          enabled: false,
          ...(hit._source.access_control?.access_mode === 'private' && {
            deleted_at: hit._source.deleted_at ?? new Date(),
          }),
        },
      },
    }));

  if (disableOperations.length > 0) {
    const response = await client.bulk({ operations: disableOperations, refresh: true });
    return disableOperations
      .filter((_, i) => {
        const item = response.items[i]?.index;
        const status = item?.status ?? 0;
        const hit = hits.find((candidate) => candidate._id === disableOperations[i].index._id);
        if (status >= 200 && status < 300 && hit) {
          hit._seq_no = item?._seq_no;
          hit._primary_term = item?._primary_term;
          return true;
        }
        return false;
      })
      .map((op) => op.index._id);
  }

  return [];
};

const restoreDisabledWorkflows = async (
  hits: WorkflowHit[],
  disabledIds: string[],
  client: WorkflowStorageClient,
  logger: Logger
): Promise<void> => {
  if (disabledIds.length === 0) {
    return;
  }

  const restoreOperations = hits
    .filter(
      (hit): hit is { _id: string; _source: WorkflowProperties } =>
        Boolean(hit._id) && Boolean(hit._source) && disabledIds.includes(String(hit._id))
    )
    .map((hit) => ({
      index: {
        _id: hit._id,
        ...concurrencyMetadata(hit),
        document: hit._source satisfies WorkflowProperties,
      },
    }));

  if (restoreOperations.length > 0) {
    try {
      await client.bulk({ operations: restoreOperations, refresh: true });
    } catch (error) {
      logger.warn(
        `Failed to restore disabled workflows after hard-delete conflict: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }
};

const VERSION_CONFLICT_PURGE_ATTEMPTS = 3;

interface PurgeDeleteResponse {
  timed_out?: boolean;
  version_conflicts?: number;
  failures?: Array<{ cause?: { type?: string } }>;
}

class HistoryCleanupIncompleteError extends Error {
  constructor(response: PurgeDeleteResponse) {
    super(
      `History cleanup incomplete: timed_out=${response.timed_out ?? false}, ` +
        `version_conflicts=${response.version_conflicts ?? 0}, ` +
        `failures=${response.failures?.length ?? 0}`
    );
  }
}

const isVersionConflictOnly = (response: PurgeDeleteResponse | undefined): boolean => {
  if (!response?.version_conflicts || response.timed_out) {
    return false;
  }
  return (response.failures ?? []).every(
    (failure) => failure.cause?.type === 'version_conflict_engine_exception'
  );
};

const thrownVersionConflict = (error: unknown): boolean => {
  if (typeof error !== 'object' || error === null || !('statusCode' in error)) {
    return false;
  }
  const { statusCode, body } = error as { statusCode?: unknown; body?: PurgeDeleteResponse };
  return statusCode === 409 && isVersionConflictOnly(body);
};

const purgeWorkflowRelatedData = async (
  workflowIds: string[],
  spaceId: string,
  workflowExecutionsDataClient: WorkflowExecutionsDataClient,
  stepExecutionsDataClient: StepExecutionsDataClient,
  { strict, logger }: { strict: boolean; logger: Logger }
): Promise<void> => {
  if (workflowIds.length === 0) {
    return;
  }

  const query = {
    bool: {
      must: [{ terms: { workflowId: workflowIds } }, { term: { spaceId } }],
    },
  };

  const deleteByQueryRequest = {
    query,
    refresh: true,
    conflicts: strict ? 'abort' : 'proceed',
  } as const;

  const purge = async (
    dataClient: WorkflowExecutionsDataClient | StepExecutionsDataClient,
    label: string
  ) => {
    if (!strict) {
      try {
        await dataClient.deleteByQuery(deleteByQueryRequest);
      } catch (error) {
        logger.warn(
          `Failed to purge ${label} for workflows [${workflowIds.join(', ')}]: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }
      return;
    }

    for (let attempt = 1; attempt <= VERSION_CONFLICT_PURGE_ATTEMPTS; attempt++) {
      try {
        // Execution writes skip refresh, and delete-by-query deletes by the versions in the last
        // refreshed snapshot. An aborted request does not refresh, so without this every attempt
        // conflicts on the same stale version.
        await dataClient.refresh();
        const response = await dataClient.deleteByQuery(deleteByQueryRequest);
        const incomplete = Boolean(
          response.timed_out || response.version_conflicts || response.failures?.length
        );
        if (!incomplete) {
          return;
        }
        if (!(isVersionConflictOnly(response) && attempt < VERSION_CONFLICT_PURGE_ATTEMPTS)) {
          throw new HistoryCleanupIncompleteError(response);
        }
        logger.warn(
          `Retrying ${label} purge for workflows [${workflowIds.join(
            ', '
          )}] after a version conflict (${attempt}/${VERSION_CONFLICT_PURGE_ATTEMPTS})`
        );
      } catch (error) {
        if (error instanceof HistoryCleanupIncompleteError) {
          throw error;
        }
        if (!(thrownVersionConflict(error) && attempt < VERSION_CONFLICT_PURGE_ATTEMPTS)) {
          throw error;
        }
        logger.warn(
          `Retrying ${label} purge for workflows [${workflowIds.join(
            ', '
          )}] after a version conflict (${attempt}/${VERSION_CONFLICT_PURGE_ATTEMPTS})`
        );
      }
    }
  };

  if (strict) {
    // Keep execution records until their steps are gone, and keep the ACL until both are gone.
    await purge(stepExecutionsDataClient, 'step executions');
    await purge(workflowExecutionsDataClient, 'executions');
  } else {
    await Promise.all([
      purge(workflowExecutionsDataClient, 'executions'),
      purge(stepExecutionsDataClient, 'step executions'),
    ]);
  }
};

const hardDeleteWorkflows = async (
  ids: string[],
  hits: WorkflowHit[],
  client: WorkflowStorageClient,
  spaceId: string,
  failures: Array<{ id: string; error: string }>,
  deps: {
    afterPurge?: (document: WorkflowProperties) => Promise<void>;
    acknowledgeAclLoss?: boolean;
    workflowExecutionsDataClient: WorkflowExecutionsDataClient;
    stepExecutionsDataClient: StepExecutionsDataClient;
    taskScheduler: WorkflowTaskScheduler | null;
    logger: Logger;
    getWorkflowExecutions: (
      params: SearchWorkflowExecutionsParams,
      sp: string
    ) => Promise<WorkflowExecutionListDto>;
  }
): Promise<DeleteWorkflowsResponse> => {
  const { workflowExecutionsDataClient, stepExecutionsDataClient, taskScheduler, logger } = deps;
  const foundIds = hits.map((hit) => hit._id).filter(Boolean) as string[];

  const privateIds = hits
    .filter((hit) => hit._source?.access_control?.access_mode === 'private')
    .map((hit) => hit._id)
    .filter((id): id is string => Boolean(id));
  if (privateIds.length > 0 && !deps.acknowledgeAclLoss) {
    throw new WorkflowConflictError(
      'Hard deletion removes workflow access controls. Any remaining execution data will use Workflows feature privileges. Set acknowledgeAclLoss=true to confirm.',
      privateIds[0]
    );
  }

  const disabledIds = await prepareWorkflowsForDeletion(hits, client);
  if (
    hits.some(
      (hit) =>
        hit._id &&
        (hit._source?.enabled || privateIds.includes(hit._id)) &&
        !disabledIds.includes(hit._id)
    )
  ) {
    await restoreDisabledWorkflows(hits, disabledIds, client, logger);
    throw new WorkflowConflictError('A workflow changed during deletion. Try again.', foundIds[0]);
  }

  let executionChecks: Array<{ id: string; hasRunning: boolean }>;
  try {
    executionChecks = await Promise.all(
      foundIds.map(async (id) => {
        const hasRunning = await hasRunningExecutions(
          id,
          hits.find((hit) => hit._id === id)?._source,
          spaceId,
          deps
        );
        return { id, hasRunning };
      })
    );
  } catch (error) {
    await restoreDisabledWorkflows(hits, disabledIds, client, logger);
    throw error;
  }

  const runningIds = executionChecks.filter((c) => c.hasRunning).map((c) => c.id);
  if (runningIds.length > 0) {
    await restoreDisabledWorkflows(hits, disabledIds, client, logger);
    throw new WorkflowConflictError(
      `Cannot force-delete workflows with running executions: [${runningIds.join(', ')}]`,
      runningIds[0]
    );
  }

  try {
    await purgeWorkflowRelatedData(
      privateIds,
      spaceId,
      workflowExecutionsDataClient,
      stepExecutionsDataClient,
      { strict: true, logger }
    );
  } catch (error) {
    await restoreDisabledWorkflows(
      hits,
      disabledIds.filter((id) => !privateIds.includes(id)),
      client,
      logger
    );
    throw new WorkflowConflictError(
      `Could not delete workflow history. Workflow documents and access controls were retained. ` +
        `Private workflows remain soft-deleted and disabled. ${
          error instanceof Error ? error.message : String(error)
        }`,
      privateIds[0]
    );
  }

  const successfulIds: string[] = [];
  for (const hit of hits) {
    const id = hit._id;
    if (!id) throw new Error('Workflow document is missing its ID');
    const version = concurrencyMetadata(hit);
    try {
      const deletion = await client.delete({ id, ...version }).catch(async (error) => {
        if (version.if_seq_no !== undefined && isResponseError(error) && error.statusCode === 409) {
          try {
            await client.get({ id });
          } catch (getError) {
            if (isNotFoundError(getError)) return null;
          }
        }
        throw error;
      });
      successfulIds.push(id);
      if (deletion !== null && hit._source) await deps.afterPurge?.(hit._source);
    } catch (error) {
      failures.push({
        id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  await unscheduleWorkflowTasks(successfulIds, taskScheduler);
  await purgeWorkflowRelatedData(
    successfulIds.filter((id) => !privateIds.includes(id)),
    spaceId,
    workflowExecutionsDataClient,
    stepExecutionsDataClient,
    { strict: false, logger }
  );

  return {
    total: ids.length,
    deleted: successfulIds.length,
    failures,
    successfulIds,
  };
};

const softDeleteWorkflows = async (
  ids: string[],
  hits: WorkflowHit[],
  client: WorkflowStorageClient,
  failures: Array<{ id: string; error: string }>,
  deps: {
    taskScheduler: WorkflowTaskScheduler | null;
    logger: Logger;
  }
): Promise<DeleteWorkflowsResponse> => {
  const now = new Date();
  const successfulIds: string[] = [];

  const validHits = hits.filter(
    (hit): hit is { _id: string; _source: WorkflowProperties } =>
      Boolean(hit._id) && Boolean(hit._source)
  );

  const bulkOperations = validHits.map((hit) => ({
    index: {
      _id: hit._id,
      ...concurrencyMetadata(hit),
      document: {
        ...(hit._source satisfies WorkflowProperties),
        deleted_at: now,
        enabled: false,
      },
    },
  }));

  if (bulkOperations.length > 0) {
    try {
      const bulkResponse = await client.bulk({
        operations: bulkOperations,
        refresh: true,
      });

      const { successIds, failures: bulkFailures } = partitionBulkResults(bulkResponse.items);
      successfulIds.push(...successIds);
      failures.push(...bulkFailures);

      await unscheduleWorkflowTasks(successfulIds, deps.taskScheduler);
    } catch (error) {
      bulkOperations.forEach((op) => {
        failures.push({
          id: op.index._id ?? 'unknown',
          error: error instanceof Error ? error.message : String(error),
        });
      });
    }
  }

  return {
    total: ids.length,
    deleted: successfulIds.length,
    failures,
    successfulIds,
  };
};

/** Cleans up only successfully deleted workflows, sharing purge requests across a batch. */
export const cleanupDeletedWorkflows = async (
  ids: string[],
  params: Pick<
    Parameters<typeof deleteWorkflows>[0],
    | 'force'
    | 'spaceId'
    | 'taskScheduler'
    | 'workflowExecutionsDataClient'
    | 'stepExecutionsDataClient'
    | 'logger'
    | 'purgeExecutions'
  >
): Promise<void> => {
  await unscheduleWorkflowTasks(ids, params.taskScheduler);
  if (params.force && params.purgeExecutions !== false) {
    await purgeWorkflowRelatedData(
      ids,
      params.spaceId,
      params.workflowExecutionsDataClient,
      params.stepExecutionsDataClient,
      { strict: false, logger: params.logger }
    );
  }
};

interface GuardedWorkflowDeletion {
  id: string;
  document: WorkflowProperties;
  seqNo: number;
  primaryTerm: number;
  deleteDocument: (seqNo: number, primaryTerm: number) => Promise<void>;
}

const deleteBoundWorkflow = async (
  guarded: GuardedWorkflowDeletion,
  params: Parameters<typeof deleteWorkflows>[0]
): Promise<DeleteWorkflowsResponse> => {
  const { id, document } = guarded;
  params.assertCanDelete?.(document, id);
  const isPrivate = document.access_control?.access_mode === 'private';
  if (params.force && isPrivate && !params.acknowledgeAclLoss) {
    throw new WorkflowConflictError(
      'Hard deletion removes workflow access controls. Set acknowledgeAclLoss=true to confirm.',
      id
    );
  }
  const client = params.storage.getClient();
  const write = async (
    source: WorkflowProperties,
    revision: { seqNo: number; primaryTerm: number }
  ) => {
    const response = await client.index({
      id,
      document: source,
      if_seq_no: revision.seqNo,
      if_primary_term: revision.primaryTerm,
      refresh: true,
    });
    if (response._seq_no == null || response._primary_term == null) {
      throw new Error(`Missing revision after disabling workflow ${id}.`);
    }
    return { seqNo: response._seq_no, primaryTerm: response._primary_term };
  };

  if (params.force) {
    const disabledRevision = await write(
      {
        ...document,
        enabled: false,
        ...(isPrivate && { deleted_at: document.deleted_at ?? new Date() }),
      },
      guarded
    );
    let retainPrivateAcl = false;
    try {
      // Retain the check after disabling to catch executions started after the preflight.
      if (await hasRunningExecutions(id, document, params.spaceId, params)) {
        throw new WorkflowConflictError(
          `Cannot force-delete workflow with running executions: ${id}`,
          id
        );
      }
      if (isPrivate && params.purgeExecutions !== false) {
        retainPrivateAcl = true;
        await purgeWorkflowRelatedData(
          [id],
          params.spaceId,
          params.workflowExecutionsDataClient,
          params.stepExecutionsDataClient,
          { strict: true, logger: params.logger }
        );
      }
      await guarded.deleteDocument(disabledRevision.seqNo, disabledRevision.primaryTerm);
    } catch (error) {
      if (retainPrivateAcl) {
        throw new WorkflowConflictError(
          `Could not complete workflow deletion. The private workflow remains soft-deleted with its access controls. ${
            error instanceof Error ? error.message : String(error)
          }`,
          id
        );
      }
      try {
        // Restore only our own disabled revision, never overwrite a concurrent editor.
        await write(document, disabledRevision);
      } catch (restoreError) {
        params.logger.warn(
          `Could not restore workflow ${id} after rejected deletion: ${String(restoreError)}`
        );
      }
      throw error;
    }
    await params.afterPurge?.(document);
  } else {
    await write({ ...document, enabled: false, deleted_at: new Date() }, guarded);
  }
  if (!params.deferCleanup) {
    await cleanupDeletedWorkflows([id], { ...params, force: params.force && !isPrivate });
  }
  return { total: 1, deleted: 1, failures: [], successfulIds: [id] };
};

/**
 * Deletes workflows by IDs. Dispatches to soft or hard delete based on the `force` option.
 */
export const deleteWorkflows = async (params: {
  ids: string[];
  spaceId: string;
  force: boolean;
  /** When false, the workflow document is removed and its executions are left in place. */
  purgeExecutions?: boolean;
  acknowledgeAclLoss?: boolean;
  assertCanDelete?: (workflow: WorkflowProperties, id: string) => void;
  afterPurge?: (document: WorkflowProperties) => Promise<void>;
  guardedDelete?: GuardedWorkflowDeletion;
  guardedBatch?: OccWorkflowHit[];
  deferCleanup?: boolean;
  storage: WorkflowStorage;
  workflowExecutionsDataClient: WorkflowExecutionsDataClient;
  stepExecutionsDataClient: StepExecutionsDataClient;
  taskScheduler: WorkflowTaskScheduler | null;
  logger: Logger;
  getWorkflowExecutions: (
    p: SearchWorkflowExecutionsParams,
    sp: string
  ) => Promise<WorkflowExecutionListDto>;
}): Promise<DeleteWorkflowsResponse> => {
  if (params.guardedDelete) return deleteBoundWorkflow(params.guardedDelete, params);
  if (params.guardedBatch) {
    if (params.force) throw new Error('Guarded batch writes only support soft deletion.');
    const now = new Date();
    const result = await bulkIndexWithOccRetry({
      client: params.storage.getClient(),
      hits: params.guardedBatch,
      mutate: (hit) => {
        params.assertCanDelete?.(hit._source, hit._id);
        return { ...hit._source, enabled: false, deleted_at: now };
      },
      maxRetries: 0,
    });
    if (!params.deferCleanup) await cleanupDeletedWorkflows(result.successIds, params);
    return {
      total: params.ids.length,
      deleted: result.successIds.length,
      failures: result.failures,
      successfulIds: result.successIds,
    };
  }
  const {
    ids,
    spaceId,
    force,
    storage,
    workflowExecutionsDataClient,
    stepExecutionsDataClient,
    taskScheduler,
    logger,
    getWorkflowExecutions,
  } = params;
  const failures: Array<{ id: string; error: string }> = [];
  const client = storage.getClient();

  const { must } = buildWorkflowFilters({
    ids,
    space: { id: spaceId },
  });
  const searchResponse = await client.search({
    query: { bool: { must } },
    size: ids.length,
    track_total_hits: false,
    seq_no_primary_term: true,
  });

  const hits = searchResponse.hits.hits;
  for (const hit of hits) {
    if (hit._source) {
      if (!hit._id) throw new Error('Missing workflow ID in deletion result.');
      params.assertCanDelete?.(hit._source, hit._id);
    }
  }

  if (force) {
    return hardDeleteWorkflows(ids, hits, client, spaceId, failures, {
      afterPurge: params.afterPurge,
      acknowledgeAclLoss: params.acknowledgeAclLoss,
      workflowExecutionsDataClient,
      stepExecutionsDataClient,
      taskScheduler,
      logger,
      getWorkflowExecutions,
    });
  }

  return softDeleteWorkflows(ids, hits, client, failures, { taskScheduler, logger });
};
