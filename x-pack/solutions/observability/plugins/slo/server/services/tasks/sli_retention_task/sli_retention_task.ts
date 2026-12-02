/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, CoreStart, Logger, LoggerFactory } from '@kbn/core/server';
import { SavedObjectsClient } from '@kbn/core/server';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/server';
import { SLI_RETENTION_MAX_PERIOD_DAYS, SLI_RETENTION_MIN_PERIOD_DAYS } from '@kbn/slo-constants';
import { firstValueFrom, fromEvent, takeUntil } from 'rxjs';
import type {
  ConcreteTaskInstance,
  TaskManagerSetupContract,
} from '@kbn/task-manager-plugin/server';
import { TaskCost, TaskPriority } from '@kbn/task-manager-plugin/server';
import type { RunResult } from '@kbn/task-manager-plugin/server/task';
import { getDeleteTaskRunResult } from '@kbn/task-manager-plugin/server/task';
import { SO_SLO_GLOBAL_SETTINGS_TYPE } from '../../../saved_objects';
import type { SliRetention } from '../../../domain/models';
import type { SLOConfig, SLOPluginStartDependencies } from '../../../types';
import { isAbortError } from '../../../utils/with_deadline';
import {
  DefaultSLOGlobalSettingsRepository,
  getEffectiveSliRetention,
} from '../../global_settings';
import { runSliRetention } from './run_sli_retention';

export const TYPE = 'slo:sli-retention-task';
export const VERSION = '1.0.0';

interface TaskSetupContract {
  taskManager: TaskManagerSetupContract;
  core: CoreSetup;
  logFactory: LoggerFactory;
  config: SLOConfig;
}

export class SliRetentionTask {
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
        title: 'SLO SLI retention task',
        description: 'Deletes the dated SLI indices older than the SLI retention period',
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

    this.logger.debug('Scheduling task with [1d] interval');
    this.licensing = plugins.licensing;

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
        'Skipping SLI retention run: the task is not started yet, so the license cannot be checked'
      );
      return;
    }

    if (taskInstance.id !== this.taskId) {
      this.logger.debug(
        `Outdated task version: Got [${taskInstance.id}], current version is [${this.taskId}]`
      );
      return getDeleteTaskRunResult();
    }

    const license = await firstValueFrom(
      this.licensing.license$.pipe(takeUntil(fromEvent(signal, 'abort'))),
      { defaultValue: undefined }
    );
    if (!license) {
      if (signal.aborted) {
        this.logger.debug('SLI retention run was cancelled while waiting for the license');
        return { state: {} };
      }
      return {
        state: {},
        error: new Error(
          'Skipping SLI retention run: the license is not available, the next run will check it again'
        ),
      };
    }
    if (!license.hasAtLeast('platinum')) {
      this.logger.debug('Skipping SLI retention run: a platinum license is required');
      return { state: {} };
    }

    try {
      const [coreStart] = await this.core.getStartServices();
      const { sliRetention: override } = this.config;
      const stored = override ? undefined : await this.getStoredSliRetention(coreStart);
      const { enabled, periodDays, source } = getEffectiveSliRetention({ stored, override });

      if (!enabled) {
        this.logger.debug('SLI retention is disabled');
        return { state: {} };
      }

      if (
        periodDays < SLI_RETENTION_MIN_PERIOD_DAYS ||
        periodDays > SLI_RETENTION_MAX_PERIOD_DAYS
      ) {
        this.logger.warn(
          `Skipping SLI retention: invalid retention period of ${periodDays} days from ${source}`
        );
        return { state: {} };
      }

      await runSliRetention({
        esClient: coreStart.elasticsearch.client.asInternalUser,
        logger: this.logger,
        signal,
        now: new Date(),
        periodDays,
      });
    } catch (err) {
      if (!isAbortError(err)) {
        return { state: {}, error: err };
      }
      this.logger.debug('SLI retention was cancelled');
    }

    return { state: {} };
  }

  private async getStoredSliRetention(coreStart: CoreStart): Promise<SliRetention | undefined> {
    const soClient = new SavedObjectsClient(
      coreStart.savedObjects.createInternalRepository([SO_SLO_GLOBAL_SETTINGS_TYPE])
    );
    const { sliRetention } = await new DefaultSLOGlobalSettingsRepository(
      soClient,
      this.logger
    ).get();
    return sliRetention;
  }
}
