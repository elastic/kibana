/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AuthenticatedUser, KibanaRequest, Logger } from '@kbn/core/server';
import type {
  WorkflowMigration,
  WorkflowMigrationWorkflow,
} from '../../../../../common/siem_migrations/model/workflow_migration.gen';
import type { SiemMigrationVendor } from '../../../../../common/siem_migrations/model/common.gen';
import type { SiemMigrationsClientDependencies } from '../../common/types';
import { SiemMigrationTaskRunner } from '../../common/task/siem_migrations_task_runner';
import type { WorkflowMigrationsDataClient } from '../data/workflow_migrations_data_client';
import type { StoredWorkflowMigrationWorkflow } from '../types';
import { getWorkflowMigrationAgent } from './agent/graph';
import type {
  MigrateWorkflowConfigSchema,
  WorkflowMigrationTaskInput,
  WorkflowMigrationTaskOutput,
} from './agent/types';
import { WorkflowMigrationTelemetryClient } from './workflow_migrations_telemetry_client';

export type { WorkflowMigrationTaskInput, WorkflowMigrationTaskOutput };

export class WorkflowMigrationTaskRunner extends SiemMigrationTaskRunner<
  WorkflowMigration,
  WorkflowMigrationWorkflow,
  WorkflowMigrationTaskInput,
  MigrateWorkflowConfigSchema,
  WorkflowMigrationTaskOutput
> {
  protected readonly taskConcurrency = 3;

  constructor(
    public readonly migrationId: string,
    protected readonly vendor: SiemMigrationVendor,
    protected readonly request: KibanaRequest,
    public readonly startedBy: AuthenticatedUser,
    public readonly abortController: AbortController,
    protected readonly data: WorkflowMigrationsDataClient,
    protected readonly logger: Logger,
    protected readonly dependencies: SiemMigrationsClientDependencies,
    /** Space the migration runs in: the generator and stable workflow ids use it. */
    protected readonly spaceId: string
  ) {
    super(migrationId, vendor, request, startedBy, abortController, data, logger, dependencies);
  }

  /** Resolves the connector model and installs the translation graph. */
  public async setup(connectorId: string): Promise<void> {
    const { workflowsManagement } = this.dependencies;
    if (!workflowsManagement) {
      throw new Error('Workflows management is not available');
    }
    const model = await this.actionsClientChat.createScopedModel({
      connectorId,
      migrationType: 'workflows',
      migrationId: this.migrationId,
      abortController: this.abortController,
    });
    this.telemetry = new WorkflowMigrationTelemetryClient(
      this.dependencies.telemetry,
      this.logger,
      this.migrationId,
      this.actionsClientChat.getModelName(model.chatModel),
      this.vendor
    );
    const agent = getWorkflowMigrationAgent({
      model,
      workflowsApi: workflowsManagement,
      dataClient: this.data,
      migrationId: this.migrationId,
      request: this.request,
      spaceId: this.spaceId,
      logger: this.logger,
    });
    this.task = (input, config) => agent.invoke(input, config);
  }

  protected async prepareTaskInput(
    migrationWorkflow: StoredWorkflowMigrationWorkflow
  ): Promise<WorkflowMigrationTaskInput> {
    return { id: migrationWorkflow.id, original_workflow: migrationWorkflow.original_workflow };
  }

  protected processTaskOutput(
    migrationWorkflow: StoredWorkflowMigrationWorkflow,
    migrationOutput: WorkflowMigrationTaskOutput
  ): StoredWorkflowMigrationWorkflow {
    return {
      ...migrationWorkflow,
      elastic_workflow: migrationOutput.elastic_workflow,
      translation_result: migrationOutput.translation_result,
      comments: migrationOutput.comments,
    };
  }
}
