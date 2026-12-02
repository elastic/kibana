/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, Logger, LoggerFactory } from '@kbn/core/server';
import { SavedObjectsClient } from '@kbn/core/server';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/server';
import { SLI_RETENTION_MAX_PERIOD_DAYS, SLI_RETENTION_MIN_PERIOD_DAYS } from '@kbn/slo-constants';
import type {
  ConcreteTaskInstance,
  TaskManagerSetupContract,
} from '@kbn/task-manager-plugin/server';
import type { RunResult } from '@kbn/task-manager-plugin/server/task';
import { getDeleteTaskRunResult } from '@kbn/task-manager-plugin/server/task';
import { SO_SLO_GLOBAL_SETTINGS_TYPE } from '../../../saved_objects';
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

/** Daily task deleting the dated SLI indices older than the effective SLI retention period. */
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
    const hasCorrectLicense = (await plugins.licensing.getLicense()).hasAtLeast('platinum');
    if (!hasCorrectLicense) {
      this.logger.debug('Platinum license is required');
      return;
    }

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
      this.logger.debug('runTask Aborted. Task not started yet');
      return;
    }

    if (taskInstance.id !== this.taskId) {
      this.logger.debug(
        `Outdated task version: Got [${taskInstance.id}], current version is [${this.taskId}]`
      );
      return getDeleteTaskRunResult();
    }

    if (!(await this.licensing.getLicense()).hasAtLeast('platinum')) {
      this.logger.debug('Platinum license is required');
      return { state: {} };
    }

    try {
      const [coreStart] = await this.core.getStartServices();
      const soClient = new SavedObjectsClient(
        coreStart.savedObjects.createInternalRepository([SO_SLO_GLOBAL_SETTINGS_TYPE])
      );
      const { sliRetention } = await new DefaultSLOGlobalSettingsRepository(
        soClient,
        this.logger
      ).get();
      const { enabled, periodDays, source } = getEffectiveSliRetention({
        stored: sliRetention,
        override: this.config.sliRetention,
      });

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
      if (isAbortError(err)) {
        this.logger.debug('SLI retention was cancelled');
      } else {
        this.logger.error(`Failed to apply SLI retention: ${err.message}`);
      }
    }

    return { state: {} };
  }
}
