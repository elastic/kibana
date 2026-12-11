/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  type CoreSetup,
  type Logger,
  type LoggerFactory,
  SavedObjectsClient,
} from '@kbn/core/server';
import type { BulkDeleteParams, BulkDeleteStatusResponse } from '@kbn/slo-schema';
import type { RunContext, TaskManagerSetupContract } from '@kbn/task-manager-plugin/server';
import type { EventOrigin, SloTelemetryService } from '../../../lib/telemetry';
import { toEventOrigin } from '../../../lib/telemetry';
import type { SLOPluginStartDependencies } from '../../../types';
import { SO_SLO_ESQL_ROLLUP_STATE_TYPE } from '../../../saved_objects';
import { DeleteSLO } from '../../delete_slo';
import { createEsqlRollupApiKeyService } from '../../esql_rollup/esql_rollup_api_key';
import { EsqlRollupStateRepository } from '../../esql_rollup/esql_rollup_state_repository';
import { DefaultSLODefinitionRepository } from '../../slo_definition_repository';
import type { ITransformParamsGenerator } from '../../transform_manager';
import { TransformManager } from '../../transform_manager';
import { runBulkDelete } from './run_bulk_delete';

export const TYPE = 'slo:bulk-delete-task';

const uninstallOnlyGenerator: ITransformParamsGenerator = {
  generate: () => {
    throw new Error('Transform generation is not supported by the bulk delete task');
  },
};

export interface BulkDeleteTaskParams extends BulkDeleteParams {
  origin?: EventOrigin;
}

interface TaskSetupContract {
  core: CoreSetup<SLOPluginStartDependencies>;
  logFactory: LoggerFactory;
  taskManager: TaskManagerSetupContract;
  telemetryService: SloTelemetryService;
}

export class BulkDeleteTask {
  private logger: Logger;
  private telemetryService: SloTelemetryService;

  constructor(setupContract: TaskSetupContract) {
    const { core, taskManager, logFactory, telemetryService } = setupContract;
    this.logger = logFactory.get(TYPE);
    this.telemetryService = telemetryService;

    this.logger.debug('Registering task with [10m] timeout');

    taskManager.registerTaskDefinitions({
      [TYPE]: {
        title: 'SLO bulk delete',
        timeout: '10m',
        maxAttempts: 1,
        createTaskRunner: ({ taskInstance, fakeRequest, signal }: RunContext) => {
          return {
            run: async () => {
              this.logger.debug(`starting bulk delete operation`);

              if (!fakeRequest) {
                this.logger.debug('fakeRequest is not defined');
                return;
              }

              const state = taskInstance.state as BulkDeleteStatusResponse;
              if (state.isDone) {
                // The task was done in the previous run,
                // we only rescheduled it once for keeping an ephemeral state for the user
                return;
              }

              const [coreStart, pluginStart] = await core.getStartServices();

              const scopedClusterClient = coreStart.elasticsearch.client.asScoped(fakeRequest);
              const scopedSoClient = coreStart.savedObjects.getScopedClient(fakeRequest);
              const esqlRollupStateRepository = new EsqlRollupStateRepository(
                new SavedObjectsClient(
                  coreStart.savedObjects.createInternalRepository([SO_SLO_ESQL_ROLLUP_STATE_TYPE])
                )
              );
              const rulesClient = await pluginStart.alerting.getRulesClientWithRequest(fakeRequest);

              const repository = new DefaultSLODefinitionRepository(scopedSoClient, this.logger);
              const transformManager = new TransformManager(
                uninstallOnlyGenerator,
                scopedClusterClient,
                this.logger,
                { transformType: 'rollup' }
              );
              const summaryTransformManager = new TransformManager(
                uninstallOnlyGenerator,
                scopedClusterClient,
                this.logger,
                { transformType: 'summary' }
              );

              const params = taskInstance.params as BulkDeleteTaskParams;
              const telemetry = this.telemetryService.getReporter(
                params.origin ?? toEventOrigin(fakeRequest)
              );

              const deleteSLO = new DeleteSLO(
                repository,
                transformManager,
                summaryTransformManager,
                scopedClusterClient,
                rulesClient,
                this.logger,
                telemetry,
                esqlRollupStateRepository,
                createEsqlRollupApiKeyService({
                  coreStart,
                  encryptedSavedObjects: pluginStart.encryptedSavedObjects,
                  canEncrypt: false,
                  logger: this.logger,
                }),
                signal
              );

              try {
                const results = await runBulkDelete(params, {
                  deleteSLO,
                  scopedClusterClient,
                  rulesClient,
                  logger: this.logger,
                  signal,
                });

                return {
                  runAt: new Date(Date.now() + 60 * 60 * 1000),
                  state: {
                    isDone: true,
                    results,
                  } satisfies BulkDeleteStatusResponse,
                };
              } catch (err) {
                this.logger.debug(`Error: ${err}`);
                return {
                  runAt: new Date(Date.now() + 60 * 60 * 1000),
                  state: {
                    isDone: true,
                    error: err.message,
                  } satisfies BulkDeleteStatusResponse,
                };
              }
            },
          };
        },
      },
    });
  }
}
