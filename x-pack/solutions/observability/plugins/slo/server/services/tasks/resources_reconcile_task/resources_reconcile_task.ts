/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import type { CoreSetup, Logger, LoggerFactory } from '@kbn/core/server';
import type {
  ConcreteTaskInstance,
  TaskManagerSetupContract,
} from '@kbn/task-manager-plugin/server';
import { getDeleteTaskRunResult } from '@kbn/task-manager-plugin/server/task';
import type { SLOPluginStartDependencies } from '../../../types';
import { isAbortError } from '../../../utils/with_deadline';
import type { ResourceInstallState } from '../../resource_install_state';
import { migrateSliPipelines, parseMigrationState } from './migrate_sli_pipelines';

export const TYPE = 'slo:resources-reconcile-task';
export const RESOURCES_RECONCILE_TASK_ID = `${TYPE}:1.0.0`;

// The migration state of the per-SLO SLI pipelines; a run before the migration saved an empty state.
const stateSchemaV1 = schema.object(
  {
    cursor: schema.maybe(schema.string({ maxLength: 1024 })),
    lastFullScanAt: schema.maybe(schema.number()),
    lastScanCandidates: schema.maybe(schema.number()),
  },
  { unknowns: 'ignore' }
);

interface TaskSetupContract {
  core: CoreSetup;
  taskManager: TaskManagerSetupContract;
  logFactory: LoggerFactory;
  resourceInstallState: Pick<ResourceInstallState, 'reconcile'>;
}

/** Periodically reinstalls missing or outdated SLO shared resources and migrates the per-SLO SLI pipelines. */
export class ResourcesReconcileTask {
  private core: CoreSetup;
  private logger: Logger;
  private resourceInstallState: Pick<ResourceInstallState, 'reconcile'>;
  private wasStarted: boolean = false;

  constructor(setupContract: TaskSetupContract) {
    const { core, taskManager, logFactory, resourceInstallState } = setupContract;
    this.core = core;
    this.logger = logFactory.get(this.taskId);
    this.resourceInstallState = resourceInstallState;

    taskManager.registerTaskDefinitions({
      [TYPE]: {
        title: 'SLO resources reconcile task',
        description: 'Reinstalls missing or outdated SLO shared resources',
        timeout: '2m',
        maxAttempts: 1,
        stateSchemaByVersion: { 1: { schema: stateSchemaV1, up: (state) => state } },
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

  private get taskId() {
    return RESOURCES_RECONCILE_TASK_ID;
  }

  public async start(plugins: SLOPluginStartDependencies) {
    const hasCorrectLicense = (await plugins.licensing.getLicense()).hasAtLeast('platinum');
    if (!hasCorrectLicense) {
      this.logger.debug('Platinum license is required');
      return;
    }

    if (!plugins.taskManager) {
      this.logger.debug('Missing required service during start');
      return;
    }

    this.logger.debug('Scheduling task with [1h] interval');
    this.wasStarted = true;

    try {
      await plugins.taskManager.ensureScheduled({
        id: this.taskId,
        taskType: TYPE,
        scope: ['observability', 'slo'],
        schedule: {
          interval: '1h',
        },
        state: {},
        params: {},
      });
    } catch (e) {
      this.logger.debug(`Error scheduling task, error: ${e}`);
    }
  }

  public async runTask(taskInstance: ConcreteTaskInstance, signal?: AbortSignal) {
    if (!this.wasStarted) {
      this.logger.debug('runTask Aborted. Task not started yet');
      return;
    }

    if (taskInstance.id !== this.taskId) {
      this.logger.debug(
        `Outdated task version: Got [${taskInstance.id}], current version is [${this.taskId}]`
      );
      return getDeleteTaskRunResult();
    }

    const state = parseMigrationState(taskInstance.state);

    try {
      if (!(await this.resourceInstallState.reconcile(undefined, signal))) {
        this.logger.debug('SLO resources are being installed by another process');
      }
    } catch (err) {
      if (isAbortError(err)) {
        this.logger.debug('SLO resources reconcile was cancelled');
        return { state: { ...state } };
      }
      this.logger.warn(`Failed to reconcile SLO resources: ${err.message}`);
    }

    // Another process may hold the install lock: the migration only needs the routing pipeline to exist.
    try {
      const [coreStart] = await this.core.getStartServices();
      const nextState = await migrateSliPipelines(state, {
        esClient: coreStart.elasticsearch.client.asInternalUser,
        logger: this.logger,
        signal: signal ?? new AbortController().signal,
        now: new Date(),
      });
      return { state: { ...nextState } };
    } catch (err) {
      this.logger.warn(`Failed to migrate the SLI pipelines: ${err.message}`);
      return { state: { ...state } };
    }
  }
}
