/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IKibanaResponse, Logger } from '@kbn/core/server';
import { buildRouteValidationWithZod } from '@kbn/zod-helpers/v4';
import type { WorkflowMigrationWorkflow } from '../../../../../../../common/siem_migrations/model/workflow_migration.gen';
import { SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH } from '../../../../../../../common/siem_migrations/workflows/constants';
import type { SiemMigrationResourceBase } from '../../../../../../../common/siem_migrations/model/common.gen';
import {
  CreateTinesWorkflowMigrationWorkflowsRequestBody,
  CreateTinesWorkflowMigrationWorkflowsRequestParams,
} from '../../../../../../../common/siem_migrations/model/api/workflows/workflow_migration.gen';
import { collectResourceNames } from '../../../../../../../common/siem_migrations/parsers/tines/parser';
import type { SecuritySolutionPluginRouter } from '../../../../../../types';
import type { CreateMigrationItemInput } from '../../../../common/data/siem_migrations_data_item_client';
import type { SiemMigrationsDataResourcesClient } from '../../../../common/data/siem_migrations_data_resources_client';
import { SiemMigrationAuditLogger } from '../../../../common/api/util/audit';
import { withLicense } from '../../../../common/api/util/with_license';
import { withExistingMigration } from '../../../../common/api/util/with_existing_migration_id';
import { StableWorkflowIdError } from '../../../util/stable_workflow_id';
import { transformTinesStoryToOriginalWorkflow } from '../../../vendors/tines/transforms';
import { assignStableWorkflowIds } from '../../../vendors/tines/assign_stable_ids';
import { authz } from '../../util/authz';

type CreateMigrationWorkflowInput = CreateMigrationItemInput<WorkflowMigrationWorkflow>;

const readMissingResources = async (
  resources: SiemMigrationsDataResourcesClient,
  migrationId: string
): Promise<SiemMigrationResourceBase[]> => {
  const batches = resources.searchBatches(migrationId, { filters: { hasContent: false } });
  const missingResources: SiemMigrationResourceBase[] = [];
  let page = await batches.next();
  while (page.length > 0) {
    missingResources.push(...page.map(({ type, name }) => ({ type, name })));
    page = await batches.next();
  }
  return missingResources;
};

export const registerSiemWorkflowMigrationsCreateTinesWorkflowsRoute = (
  router: SecuritySolutionPluginRouter,
  logger: Logger
) => {
  router.versioned
    .post({
      path: SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH,
      access: 'internal',
      security: { authz },
      options: { body: { maxBytes: 25 * 1024 * 1024 } }, // raise payload limit to 25MB
    })
    .addVersion(
      {
        version: '1',
        validate: {
          request: {
            body: buildRouteValidationWithZod(CreateTinesWorkflowMigrationWorkflowsRequestBody),
            params: buildRouteValidationWithZod(CreateTinesWorkflowMigrationWorkflowsRequestParams),
          },
        },
      },
      withLicense(
        withExistingMigration(async (context, req, res): Promise<IKibanaResponse> => {
          const { migration_id: migrationId } = req.params;
          if (req.body.length === 0) {
            return res.noContent();
          }

          const siemMigrationAuditLogger = new SiemMigrationAuditLogger(
            context.securitySolution,
            'workflows'
          );
          let storyCount = 0;
          try {
            const ctx = await context.resolve(['securitySolution']);
            const spaceId = ctx.securitySolution.getSpaceId();
            const workflowsMigrationsClient =
              ctx.securitySolution.siemMigrations.getWorkflowsClient();
            const existing = await workflowsMigrationsClient.data.items.getSpaceStories();
            const assigned = assignStableWorkflowIds(req.body, {
              spaceId,
              existing: existing.map(({ originalWorkflowId, title, data }) => ({
                originalWorkflowId,
                title,
                data,
              })),
            });
            storyCount = assigned.length;
            if (storyCount === 0) {
              return res.noContent();
            }

            await siemMigrationAuditLogger.logAddWorkflows({
              migrationId,
              count: storyCount,
            });

            const existingDocumentId = new Map(
              existing.map((item) => [item.originalWorkflowId, item.documentId])
            );
            const toCreate: CreateMigrationWorkflowInput[] = [];
            const toUpdate: Array<{
              id: string;
              original_workflow: WorkflowMigrationWorkflow['original_workflow'];
            }> = [];
            for (const { story, stableId } of assigned) {
              const originalWorkflow = transformTinesStoryToOriginalWorkflow(story, stableId);
              const documentId = existingDocumentId.get(stableId);
              if (documentId != null) {
                toUpdate.push({ id: documentId, original_workflow: originalWorkflow });
              } else {
                toCreate.push({ migration_id: migrationId, original_workflow: originalWorkflow });
              }
            }

            if (toCreate.length > 0) {
              await workflowsMigrationsClient.data.items.create(toCreate);
            }
            if (toUpdate.length > 0) {
              await workflowsMigrationsClient.data.items.update(toUpdate);
            }

            const { resources } = collectResourceNames(assigned.map(({ story }) => story));
            if (resources.length > 0) {
              await workflowsMigrationsClient.data.resources.create(
                resources.map((resource) => ({
                  migration_id: migrationId,
                  type: 'resource' as const,
                  name: resource.name,
                }))
              );
            }

            const missingResources = await readMissingResources(
              workflowsMigrationsClient.data.resources,
              migrationId
            );
            return res.ok({ body: missingResources });
          } catch (error) {
            logger.error(
              `Error creating Tines workflows for migration ID ${migrationId}: ${error}`
            );
            await siemMigrationAuditLogger.logAddWorkflows({
              migrationId,
              count: storyCount,
              error,
            });
            if (error instanceof StableWorkflowIdError) {
              return res.badRequest({ body: error.message });
            }
            return res.customError({ statusCode: 500, body: error.message });
          }
        })
      )
    );
};
