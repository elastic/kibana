/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, Logger, LoggerFactory, SavedObject } from '@kbn/core/server';
import { SavedObjectsClient } from '@kbn/core/server';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/server';
import { ALL_VALUE, sloDefinitionSchema } from '@kbn/slo-schema';
import type {
  ConcreteTaskInstance,
  TaskManagerSetupContract,
} from '@kbn/task-manager-plugin/server';
import { TaskCost, TaskPriority } from '@kbn/task-manager-plugin/server';
import type { RunResult } from '@kbn/task-manager-plugin/server/task';
import { getDeleteTaskRunResult } from '@kbn/task-manager-plugin/server/task';
import { merge } from 'lodash';
import pMap from 'p-map';
import type { StoredSLODefinition } from '../../../domain/models';
import { SO_SLO_TYPE, getEsqlExecutionId } from '../../../saved_objects';
import type { SLOConfig, SLOPluginStartDependencies } from '../../../types';
import { isAbortError } from '../../../utils/with_deadline';
import type { EsqlExecution } from '../../esql_rollup/esql_execution_repository';
import {
  createEsqlExecutionRepository,
  getFakeRequestForApiKey,
} from '../../esql_rollup/esql_execution_repository';
import type { EsqlSLODefinition } from '../../esql_rollup/is_esql_slo';
import { isEsqlSLO } from '../../esql_rollup/is_esql_slo';
import { runEsqlRollup } from '../../esql_rollup/run_esql_rollup';
import { checkTaskLicense } from '../utils/check_task_license';

export const TYPE = 'slo:esql-rollup-task';
export const VERSION = '1.0.0';

const CONCURRENCY = 3;
const PER_PAGE = 500;

interface TaskSetupContract {
  taskManager: TaskManagerSetupContract;
  core: CoreSetup<SLOPluginStartDependencies>;
  logFactory: LoggerFactory;
  config: SLOConfig;
}

interface EsqlSLOWithExecution {
  slo: EsqlSLODefinition;
  execution: EsqlExecution;
}

export class EsqlRollupTask {
  private logger: Logger;
  private config: SLOConfig;
  private core: CoreSetup<SLOPluginStartDependencies>;
  private licensing?: LicensingPluginStart;

  constructor(setupContract: TaskSetupContract) {
    const { core, config, taskManager, logFactory } = setupContract;
    this.logger = logFactory.get(this.taskId);
    this.config = config;
    this.core = core;

    taskManager.registerTaskDefinitions({
      [TYPE]: {
        title: 'SLO ES|QL rollup task',
        description: 'Writes the rollup documents of the ES|QL SLOs',
        timeout: '1m',
        maxAttempts: 1,
        cost: TaskCost.Normal,
        priority: TaskPriority.Standard,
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

    if (!this.config.esqlRollupTaskEnabled) {
      this.logger.debug('Unscheduling task');
      return await plugins.taskManager.removeIfExists(this.taskId);
    }

    this.licensing = plugins.licensing;

    this.logger.debug('Scheduling task with [1m] interval');

    try {
      await plugins.taskManager.ensureScheduled({
        id: this.taskId,
        taskType: TYPE,
        scope: ['observability', 'slo'],
        schedule: {
          interval: '1m',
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
        'Skipping ES|QL rollup run: the task is not started yet, so the license cannot be checked'
      );
      return;
    }

    if (taskInstance.id !== this.taskId) {
      this.logger.debug(
        `Outdated task version: Got [${taskInstance.id}], current version is [${this.taskId}]`
      );
      return getDeleteTaskRunResult();
    }

    const licenseSkipResult = await checkTaskLicense({
      licensing: this.licensing,
      signal,
      logger: this.logger,
      runName: 'ES|QL rollup',
    });
    if (licenseSkipResult) {
      return licenseSkipResult;
    }

    try {
      const [coreStart, pluginsStart] = await this.core.getStartServices();
      const internalClient = coreStart.elasticsearch.client.asInternalUser;
      const executionRepository = createEsqlExecutionRepository({
        coreStart,
        encryptedSavedObjects: pluginsStart.encryptedSavedObjects,
        // the task only reads keys, granting is done by the SLO API
        canEncrypt: false,
        logger: this.logger,
      });
      const soClient = new SavedObjectsClient(coreStart.savedObjects.createInternalRepository());

      const slos = await this.findEsqlSLOs(soClient);
      if (slos.length === 0) {
        return { state: {} };
      }

      const executions = await executionRepository.bulkGet(
        slos.map((slo) => ({ sloId: slo.id, revision: slo.revision }))
      );
      const runnable: EsqlSLOWithExecution[] = [];
      for (const slo of slos) {
        const execution = executions.get(getEsqlExecutionId(slo.id, slo.revision));
        if (!execution) {
          // only the SLO lifecycle creates execution documents, with the key granted for its caller
          this.logger.warn(
            `ES|QL SLO [${slo.id}] revision [${slo.revision}] has no execution document: reset the SLO to resume its rollups`
          );
        } else {
          runnable.push({ slo, execution });
        }
      }
      // least recently attempted first, never attempted before everything else
      const sorted = runnable.sort((a, b) =>
        (a.execution.lastAttemptAt ?? '').localeCompare(b.execution.lastAttemptAt ?? '')
      );

      let succeeded = 0;
      let failed = 0;

      await pMap(
        sorted,
        async ({ slo, execution }) => {
          if (signal.aborted) {
            return;
          }
          const now = new Date();
          try {
            const apiKey = await executionRepository.getDecryptedApiKey(slo.id, slo.revision);
            if (!apiKey) {
              this.logger.debug(
                `ES|QL execution of SLO [${slo.id}] revision [${slo.revision}] was deleted, skipping`
              );
              return;
            }
            const queryClient = coreStart.elasticsearch.client.asScoped(
              getFakeRequestForApiKey(apiKey)
            ).asCurrentUser;
            const { checkpoint } = await runEsqlRollup({
              slo,
              checkpoint: execution.checkpoint,
              now,
              queryClient,
              internalClient,
              executionRepository,
              logger: this.logger,
              signal,
            });
            await executionRepository.updateProgress(slo.id, slo.revision, {
              checkpoint,
              lastAttemptAt: now.toISOString(),
              lastSuccessAt: now.toISOString(),
              lastError: null,
            });
            succeeded++;
          } catch (err) {
            if (isAbortError(err)) {
              return;
            }
            failed++;
            this.logger.warn(`ES|QL rollup of SLO [${slo.id}] failed: ${err.message}`);
            // the checkpoint saved by the completed chunks of this run is kept by the partial update
            // a progress write that fails must not stop the rollups of the other SLOs
            await executionRepository
              .updateProgress(slo.id, slo.revision, {
                lastAttemptAt: now.toISOString(),
                lastError: err.message,
              })
              .catch((progressErr) =>
                this.logger.warn(
                  `Failed to record the ES|QL rollup error of SLO [${slo.id}]: ${progressErr.message}`
                )
              );
          }
        },
        { concurrency: CONCURRENCY }
      );

      this.logger.debug(
        `ES|QL rollup run done: ${succeeded} succeeded, ${failed} failed, ${slos.length} SLOs`
      );
    } catch (err) {
      if (!isAbortError(err)) {
        this.logger.error(`ES|QL rollup run failed: ${err}`);
        return { state: {}, error: err };
      }
      this.logger.debug('ES|QL rollup was cancelled');
    }

    return { state: {} };
  }

  private async findEsqlSLOs(soClient: SavedObjectsClient): Promise<EsqlSLODefinition[]> {
    const finder = soClient.createPointInTimeFinder<StoredSLODefinition>({
      type: SO_SLO_TYPE,
      perPage: PER_PAGE,
      namespaces: ['*'],
      filter: `${SO_SLO_TYPE}.attributes.indicator.type: "sli.esql.custom" and ${SO_SLO_TYPE}.attributes.enabled: true`,
    });

    const slos: EsqlSLODefinition[] = [];
    try {
      for await (const response of finder.find()) {
        for (const so of response.saved_objects) {
          const slo = this.toEsqlSLO(so);
          if (slo) {
            slos.push(slo);
          }
        }
      }
    } finally {
      await finder.close();
    }
    return slos;
  }

  // same defaults as DefaultSLODefinitionRepository.toSLO; dashboards are not needed here
  private toEsqlSLO(so: SavedObject<StoredSLODefinition>): EsqlSLODefinition | undefined {
    const stored = so.attributes;
    const result = sloDefinitionSchema.safeParse({
      ...stored,
      groupBy: stored.groupBy ?? ALL_VALUE,
      version: stored.version ?? 1,
      settings: merge(
        { preventInitialBackfill: false, syncDelay: '1m', frequency: '1m' },
        stored.settings
      ),
      createdBy: stored.createdBy ?? so.created_by,
      updatedBy: stored.updatedBy ?? so.updated_by,
      artifacts: { dashboards: [] },
    });

    if (!result.success || !isEsqlSLO(result.data)) {
      this.logger.debug(`Skipping invalid stored ES|QL SLO [${stored.id}]`);
      return undefined;
    }
    return result.data;
  }
}
