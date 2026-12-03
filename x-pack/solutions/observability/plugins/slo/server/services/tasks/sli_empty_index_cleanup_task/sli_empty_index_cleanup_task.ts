/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, Logger, LoggerFactory } from '@kbn/core/server';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/server';
import type {
  ConcreteTaskInstance,
  TaskManagerSetupContract,
} from '@kbn/task-manager-plugin/server';
import { TaskCost, TaskPriority } from '@kbn/task-manager-plugin/server';
import type { RunResult } from '@kbn/task-manager-plugin/server/task';
import { getDeleteTaskRunResult } from '@kbn/task-manager-plugin/server/task';
import type { SLOConfig, SLOPluginStartDependencies } from '../../../types';
import { isAbortError } from '../../../utils/with_deadline';
import { checkTaskLicense } from '../utils/check_task_license';
import { runSliEmptyIndexCleanup } from './run_sli_empty_index_cleanup';

export const TYPE = 'slo:sli-empty-index-cleanup-task';
export const VERSION = '1.0.0';

interface TaskSetupContract {
  taskManager: TaskManagerSetupContract;
  core: CoreSetup;
  logFactory: LoggerFactory;
  config: SLOConfig;
}

export class SliEmptyIndexCleanupTask {
  private logger: Logger;
  private config: SLOConfig;
  private core: CoreSetup;
  private licensing?: LicensingPluginStart;

  constructor(setupContract: TaskSetupContract) {
    const { core, config, taskManager, logFactory } = setupContract;
    this.logger = logFactory.get(this.taskId);
    this.config = config;
    this.core = core;

    taskManager.registerTaskDefinitions({
      [TYPE]: {
        title: 'SLO empty SLI index cleanup task',
        description:
          'Deletes the empty dated SLI indices and the empty SLI base indices of older resources versions',
        timeout: '5m',
        maxAttempts: 1,
        cost: TaskCost.Normal,
        priority: TaskPriority.Maintenance,
        createTaskRunner: ({
          taskInstance,
          signal,
        }: {
          taskInstance: ConcreteTaskInstance;
          signal: AbortSignal;
        }) => {
          return {
            run: async () => {
              return this.runTask(taskInstance, signal);
            },
          };
        },
      },
    });
  }

  private get taskId(): string {
    return `${TYPE}:${VERSION}`;
  }

  public async start(plugins: SLOPluginStartDependencies): Promise<void> {
    if (!plugins.taskManager) {
      this.logger.debug('Missing required service during start');
      return;
    }

    this.licensing = plugins.licensing;

    if (!this.config.sliEmptyIndexCleanupTaskEnabled) {
      this.logger.debug('Unscheduling task');
      return await plugins.taskManager.removeIfExists(this.taskId);
    }

    this.logger.debug('Scheduling task with [1d] interval');

    try {
      await plugins.taskManager.ensureScheduled({
        id: this.taskId,
        taskType: TYPE,
        scope: ['observability', 'slo'],
        schedule: {
          interval: '1d',
        },
        state: {},
        params: {},
      });
    } catch (e) {
      this.logger.error(`Error scheduling task, error: ${e}`);
    }
  }

  public async runTask(
    taskInstance: ConcreteTaskInstance,
    signal: AbortSignal
  ): Promise<RunResult | undefined> {
    if (!this.licensing) {
      this.logger.debug(
        'Skipping empty SLI index cleanup run: the task is not started yet, so the license cannot be checked'
      );
      return;
    }

    if (taskInstance.id !== this.taskId) {
      this.logger.debug(
        `Outdated task version: Got [${taskInstance.id}], current version is [${this.taskId}]`
      );
      return getDeleteTaskRunResult();
    }

    const licenseStatus = await checkTaskLicense({ licensing: this.licensing, signal });
    if (licenseStatus === 'cancelled') {
      this.logger.debug('Empty SLI index cleanup run was cancelled while waiting for the license');
      return { state: {} };
    }
    if (licenseStatus === 'unavailable') {
      return {
        state: {},
        error: new Error(
          'Skipping empty SLI index cleanup run: the license is not available, the next run will check it again'
        ),
      };
    }
    if (licenseStatus === 'invalid') {
      this.logger.debug('Skipping empty SLI index cleanup run: a platinum license is required');
      return { state: {} };
    }

    try {
      const [coreStart] = await this.core.getStartServices();
      await runSliEmptyIndexCleanup({
        esClient: coreStart.elasticsearch.client.asInternalUser,
        logger: this.logger,
        signal,
        now: new Date(),
      });
    } catch (err) {
      if (!isAbortError(err)) {
        return { state: {}, error: err };
      }
      this.logger.debug('Empty SLI index cleanup was cancelled');
    }

    return { state: {} };
  }
}
