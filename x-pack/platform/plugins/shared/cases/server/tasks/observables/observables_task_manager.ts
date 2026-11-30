/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { savedObjectId, schema, spaceId } from '@kbn/config-schema';
import type {
  CoreStart,
  ISavedObjectsSerializer,
  Logger,
  LogMeta,
  SavedObjectsClientContract,
} from '@kbn/core/server';
import {
  throwUnrecoverableError,
  type ConcreteTaskInstance,
  type TaskManagerSetupContract,
  type TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import type { UsageCollectionSetup } from '@kbn/usage-collection-plugin/server';
import type { IUsageCounter } from '@kbn/usage-collection-plugin/server/usage_counters/usage_counter';
import { CASE_OBSERVABLE_SAVED_OBJECT, MAX_DELETE_IDS_LENGTH } from '../../../common/constants';
import { ObservableService } from '../../services/observables';
import type { DeleteForCasesParams } from '../../services/observables';
import { CASES_OBSERVABLES_DELETE_TASK_TYPE } from './constants';

const MAX_ATTEMPTS = 3;

const deleteTaskParamsSchema = schema.object({
  caseIds: schema.arrayOf(savedObjectId(), { minSize: 1, maxSize: MAX_DELETE_IDS_LENGTH }),
  namespace: spaceId(),
});

interface ObservablesDeleteTaskLogMeta extends LogMeta {
  taskId: string;
  executionId?: string;
  namespace?: string;
  caseIds?: string[];
  attempts?: number;
  deleted?: number;
  durationMs?: number;
}

/** Registers, schedules and runs the background deletion of deleted cases' observables. */
export class ObservablesTaskManager {
  private readonly logger: Logger;
  private readonly usageCounter?: IUsageCounter;
  private taskManager?: TaskManagerStartContract;
  private internalSavedObjectsClient?: SavedObjectsClientContract;
  private savedObjectsSerializer?: ISavedObjectsSerializer;

  constructor(
    taskManager: TaskManagerSetupContract,
    logger: Logger,
    usageCollection?: UsageCollectionSetup
  ) {
    this.logger = logger.get('observables_delete_task');
    this.usageCounter = usageCollection?.createUsageCounter('CasesObservables');

    taskManager.registerTaskDefinitions({
      [CASES_OBSERVABLES_DELETE_TASK_TYPE]: {
        title: 'Cases observables delete',
        description: 'Deletes the observables of deleted cases',
        timeout: '30m',
        maxAttempts: MAX_ATTEMPTS,
        createTaskRunner: ({ taskInstance, signal, executionUuid }) => ({
          run: () => this.run({ taskInstance, signal, executionId: executionUuid }),
        }),
      },
    });
  }

  public start(core: CoreStart, taskManager: TaskManagerStartContract): void {
    this.taskManager = taskManager;
    this.internalSavedObjectsClient = core.savedObjects.getUnsafeInternalClient({
      includedHiddenTypes: [CASE_OBSERVABLE_SAVED_OBJECT],
    });
    this.savedObjectsSerializer = core.savedObjects.createSerializer();
  }

  /** Schedules one task that deletes the objects of the cases. */
  public readonly scheduleDeleteForCases = async (params: DeleteForCasesParams): Promise<void> => {
    if (this.taskManager == null) {
      throw new Error('Task Manager has not started');
    }

    const { id: taskId } = await this.taskManager.schedule({
      taskType: CASES_OBSERVABLES_DELETE_TASK_TYPE,
      params,
      state: {},
      scope: ['cases'],
    });

    this.logger.debug<ObservablesDeleteTaskLogMeta>(
      `[${params.namespace}] Scheduled task ${taskId} to delete the observables of deleted cases [${params.caseIds.join(
        ', '
      )}]`,
      { taskId, namespace: params.namespace, caseIds: params.caseIds }
    );
  };

  private async run({
    taskInstance: { id: taskId, attempts, params: rawParams },
    signal,
    executionId,
  }: {
    taskInstance: ConcreteTaskInstance;
    signal: AbortSignal;
    executionId: string;
  }): Promise<void> {
    let params: DeleteForCasesParams;

    try {
      params = deleteTaskParamsSchema.validate(rawParams);
    } catch (error) {
      this.logger.error<ObservablesDeleteTaskLogMeta>(
        `Task ${taskId} has invalid params, so it will not run again: ${error}`,
        { taskId, executionId, error }
      );
      return throwUnrecoverableError(error);
    }

    const { caseIds, namespace } = params;
    const casesLabel = `[${caseIds.join(', ')}]`;
    const meta: ObservablesDeleteTaskLogMeta = {
      taskId,
      executionId,
      namespace,
      caseIds,
      attempts,
    };
    const startedAt = Date.now();

    this.logger.info<ObservablesDeleteTaskLogMeta>(
      `[${namespace}] Deleting the observables of deleted cases ${casesLabel}`,
      meta
    );

    try {
      const deleted = await this.createObservableService(namespace).deleteForCases(caseIds, {
        signal,
      });

      this.logger.info<ObservablesDeleteTaskLogMeta>(
        `[${namespace}] Deleted ${deleted} observables of deleted cases ${casesLabel}`,
        { ...meta, deleted, durationMs: Date.now() - startedAt }
      );
      this.usageCounter?.incrementCounter({
        counterName: 'observablesDeleteTaskSuccess',
        incrementBy: 1,
      });
    } catch (error) {
      const isLastAttempt = attempts >= MAX_ATTEMPTS;

      this.usageCounter?.incrementCounter({
        counterName: 'observablesDeleteTaskError',
        incrementBy: 1,
      });
      if (isLastAttempt) {
        this.usageCounter?.incrementCounter({
          counterName: 'observablesDeleteTaskLastAttemptError',
          incrementBy: 1,
        });
      }
      this.logger.error<ObservablesDeleteTaskLogMeta>(
        isLastAttempt
          ? `[${namespace}] Failed to delete the observables of deleted cases ${casesLabel} on the last of ${MAX_ATTEMPTS} attempts, so they stay in the index: ${error}`
          : `[${namespace}] Failed to delete the observables of deleted cases ${casesLabel} on attempt ${attempts} of ${MAX_ATTEMPTS}, Task Manager will retry: ${error}`,
        { ...meta, durationMs: Date.now() - startedAt, error }
      );
      throw error;
    }
  }

  /** An observable service in the cases' space, with the internal client. */
  private createObservableService(namespace: string): ObservableService {
    if (this.internalSavedObjectsClient == null || this.savedObjectsSerializer == null) {
      throw new Error('The cases observables tasks have not started');
    }

    return new ObservableService({
      log: this.logger,
      unsecuredSavedObjectsClient: this.internalSavedObjectsClient.asScopedToNamespace(namespace),
      savedObjectsSerializer: this.savedObjectsSerializer,
      namespace,
    });
  }
}
