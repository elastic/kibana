/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { WORKFLOWS_UI_SETTING_ID } from '@kbn/workflows';
import type {
  CreateTinesWorkflowMigrationWorkflowsRequestBody,
  StartWorkflowMigrationResponse,
  StopWorkflowMigrationResponse,
} from '../../../../common/siem_migrations/workflows/types';
import { ExperimentalFeaturesService } from '../../../common/experimental_features_service';
import { licenseService } from '../../../common/hooks/use_license';
import * as i18n from './translations';
import * as api from '../api';
import { getMissingCapabilitiesToast } from '../../common/service/notifications/missing_capabilities_notification';
import { getNoConnectorToast } from '../../common/service/notifications/no_connector_notification';
import { SiemMigrationTaskStatus } from '../../../../common/siem_migrations/constants';
import type { CapabilitiesLevel, MissingCapability } from '../../common/service/capabilities';
import { getMissingCapabilitiesChecker } from '../../common/service/capabilities';
import { requiredWorkflowMigrationCapabilities } from './capabilities';
import { SiemMigrationsServiceBase } from '../../common/service';
import type { GetMigrationsStatsAllParams, GetMigrationStatsParams } from '../../common/types';
import { START_STOP_POLLING_SLEEP_SECONDS } from '../../common/constants';
import type { WorkflowMigrationStats } from '../types';
import { raiseSuccessToast } from './notification/success_notification';
import { WorkflowsAlreadyMigratedError } from './workflows_already_migrated_error';

export const CREATE_MIGRATION_BODY_BATCH_SIZE = 50;

export class SiemWorkflowMigrationsService extends SiemMigrationsServiceBase<WorkflowMigrationStats> {
  /** Accessor for the workflow migrations API client */
  public get api() {
    return api;
  }

  /** Returns any missing capabilities for the user to use this feature */
  public getMissingCapabilities(level?: CapabilitiesLevel): MissingCapability[] {
    const getMissingCapabilities = getMissingCapabilitiesChecker(
      requiredWorkflowMigrationCapabilities
    );
    return getMissingCapabilities(this.core.application.capabilities, level);
  }

  /**
   * Checks if the service is available based on the `license`, `capabilities`, `experimentalFeatures`
   * and the Workflows UI setting. The setting is read only when declared, because `get` throws for
   * an unrecognized setting (e.g. when the Workflows plugin is not available).
   */
  public isAvailable() {
    const { tinesWorkflowsMigration, siemMigrationsDisabled } = ExperimentalFeaturesService.get();
    return (
      tinesWorkflowsMigration &&
      !siemMigrationsDisabled &&
      licenseService.isEnterprise() &&
      this.isWorkflowsUiEnabled() &&
      !this.hasMissingCapabilities('minimum')
    );
  }

  /** Checks if the Workflows UI is turned on (`workflows:ui:enabled`), `false` when the setting is not declared */
  public isWorkflowsUiEnabled(): boolean {
    const { uiSettings } = this.core;
    return uiSettings.isDeclared(WORKFLOWS_UI_SETTING_ID)
      ? uiSettings.get<boolean>(WORKFLOWS_UI_SETTING_ID)
      : false;
  }

  /** Adds Tines stories to a workflow migration, batching the requests to avoid hitting the max payload size limit */
  public async addWorkflowsToMigration(
    migrationId: string,
    workflows: CreateTinesWorkflowMigrationWorkflowsRequestBody
  ) {
    const workflowsCount = workflows.length;
    if (workflowsCount === 0) {
      throw new Error(i18n.EMPTY_WORKFLOWS_ERROR);
    }

    const batches = [];
    for (let i = 0; i < workflowsCount; i += CREATE_MIGRATION_BODY_BATCH_SIZE) {
      const workflowsBatch = workflows.slice(i, i + CREATE_MIGRATION_BODY_BATCH_SIZE);
      batches.push(api.addTinesWorkflowsToMigration({ migrationId, body: workflowsBatch }));
    }
    const results = await Promise.allSettled(batches);
    const rejected = results.find(
      (result): result is PromiseRejectedResult => result.status === 'rejected'
    );
    if (rejected) {
      throw rejected.reason;
    }
  }

  /** Creates a workflow migration with a name and adds the stories to it, returning the migration ID */
  public async createWorkflowMigration(
    data: CreateTinesWorkflowMigrationWorkflowsRequestBody,
    migrationName: string
  ): Promise<string> {
    const workflowsCount = data.length;
    if (workflowsCount === 0) {
      throw new Error(i18n.EMPTY_WORKFLOWS_ERROR);
    }

    let migrationId: string | undefined;
    try {
      const { migration_id: createdMigrationId } = await api.createWorkflowMigration({
        name: migrationName,
      });
      migrationId = createdMigrationId;

      await this.addWorkflowsToMigration(migrationId, data);

      let stats: Awaited<ReturnType<typeof api.getWorkflowMigrationStats>> | undefined;
      try {
        stats = await api.getWorkflowMigrationStats({ migrationId });
      } catch (error) {
        const status =
          (error as { response?: { status?: number }; status?: number }).response?.status ??
          (error as { status?: number }).status;
        // 204 means the migration has no workflows. Any other failure leaves the migration in place.
        if (status !== 204) {
          return migrationId;
        }
      }
      if (stats != null && stats.items.total > 0) {
        return migrationId;
      }
      throw new WorkflowsAlreadyMigratedError();
    } catch (error) {
      if (migrationId) {
        await api.deleteWorkflowMigration({ migrationId }).catch(() => {});
      }
      throw error;
    }
  }

  /**
   * Starts a workflow migration task and waits for the task to start running.
   * Checks the `minimum` capabilities level, unlike Rules and Dashboards, which check `all`.
   */
  public async startWorkflowMigration({
    migrationId,
    settings,
  }: {
    migrationId: string;
    settings?: api.StartWorkflowsMigrationParams['settings'];
  }): Promise<StartWorkflowMigrationResponse> {
    const missingCapabilities = this.getMissingCapabilities('minimum');
    if (missingCapabilities.length > 0) {
      this.core.notifications.toasts.add(
        getMissingCapabilitiesToast(missingCapabilities, this.core)
      );
      return { started: false };
    }
    const connectorId = settings?.connectorId ?? this.connectorIdStorage.get();
    if (!connectorId) {
      this.core.notifications.toasts.add(getNoConnectorToast(this.core));
      return { started: false };
    }
    const params: api.StartWorkflowsMigrationParams = {
      migrationId,
      settings: { connectorId },
    };

    const traceOptions = this.traceOptionsStorage.get();
    if (traceOptions) {
      params.langSmithOptions = {
        project_name: traceOptions.langSmithProject,
        api_key: traceOptions.langSmithApiKey,
      };
    }

    const result = await api.startWorkflowMigration(params);

    await this.migrationTaskPollingUntil(
      migrationId,
      // the stats are empty (204) while the migration has no workflows
      (stats) => stats?.status === SiemMigrationTaskStatus.RUNNING,
      { sleepSecs: START_STOP_POLLING_SLEEP_SECONDS, timeoutSecs: 90 }
    );

    this.startPolling();

    return result;
  }

  /**
   * Stops a running workflow migration task and waits for the task to completely stop.
   * Checks the `minimum` capabilities level, unlike Rules and Dashboards, which check `all`.
   */
  public async stopWorkflowMigration({
    migrationId,
  }: {
    migrationId: string;
  }): Promise<StopWorkflowMigrationResponse> {
    const missingCapabilities = this.getMissingCapabilities('minimum');
    if (missingCapabilities.length > 0) {
      this.core.notifications.toasts.add(
        getMissingCapabilitiesToast(missingCapabilities, this.core)
      );
      return { stopped: false };
    }

    const result = await api.stopWorkflowMigration({ migrationId });

    await this.migrationTaskPollingUntil(
      migrationId,
      (stats) => stats?.status !== SiemMigrationTaskStatus.RUNNING,
      { sleepSecs: START_STOP_POLLING_SLEEP_SECONDS, timeoutSecs: 90 }
    );

    return result;
  }

  protected async startMigrationFromStats({
    connectorId,
    taskStats,
  }: {
    connectorId: string;
    taskStats: WorkflowMigrationStats;
  }): Promise<void> {
    await api.startWorkflowMigration({
      migrationId: taskStats.id,
      settings: { connectorId },
    });
  }

  protected async fetchMigrationStats({
    migrationId,
  }: GetMigrationStatsParams): Promise<WorkflowMigrationStats> {
    return api.getWorkflowMigrationStats({ migrationId });
  }

  protected async fetchMigrationsStatsAll(
    params: GetMigrationsStatsAllParams = {}
  ): Promise<WorkflowMigrationStats[]> {
    return api.getWorkflowMigrationAllStats(params);
  }

  protected sendFinishedMigrationNotification(taskStats: WorkflowMigrationStats) {
    raiseSuccessToast(taskStats, this.core);
  }

  /** Deletes a workflow migration by its ID, refreshing the stats to remove it from the list */
  public async deleteMigration({ migrationId }: { migrationId: string }): Promise<string> {
    await api.deleteWorkflowMigration({ migrationId });
    await this.getMigrationsStats();
    return migrationId;
  }
}
