/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IKibanaResponse, Logger } from '@kbn/core/server';
import { buildRouteValidationWithZod } from '@kbn/zod-helpers/v4';
import type {
  OriginalWorkflow,
  WorkflowMigrationWorkflow,
} from '../../../../../../../common/siem_migrations/model/workflow_migration.gen';
import { SIEM_WORKFLOW_MIGRATION_TINES_WORKFLOWS_PATH } from '../../../../../../../common/siem_migrations/workflows/constants';
import type { SiemMigrationResourceBase } from '../../../../../../../common/siem_migrations/model/common.gen';
import type { TinesStoryExport } from '../../../../../../../common/siem_migrations/model/vendor/workflows/tines.gen';
import {
  CreateTinesWorkflowMigrationWorkflowsRequestBody,
  CreateTinesWorkflowMigrationWorkflowsRequestParams,
} from '../../../../../../../common/siem_migrations/model/api/workflows/workflow_migration.gen';
import {
  collectResourceNames,
  collectStories,
} from '../../../../../../../common/siem_migrations/parsers/tines/parser';
import type { SecuritySolutionPluginRouter } from '../../../../../../types';
import type { CreateMigrationItemInput } from '../../../../common/data/siem_migrations_data_item_client';
import type { SiemMigrationsDataResourcesClient } from '../../../../common/data/siem_migrations_data_resources_client';
import { SiemMigrationAuditLogger } from '../../../../common/api/util/audit';
import { withLicense } from '../../../../common/api/util/with_license';
import { withExistingMigration } from '../../../../common/api/util/with_existing_migration_id';
import { transformTinesStoryToOriginalWorkflow } from '../../../vendors/tines/transforms';
import type { WorkflowMigrationsDataWorkflowsClient } from '../../../data/workflow_migrations_data_workflows_client';
import { authz } from '../../util/authz';

type CreateMigrationWorkflowInput = CreateMigrationItemInput<WorkflowMigrationWorkflow>;

interface UploadStory {
  readonly story: TinesStoryExport;
  readonly originalWorkflow: OriginalWorkflow;
}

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

/** Flattens embedded sub-stories and keeps the last copy of each original workflow id. */
const storiesForUpload = (stories: readonly TinesStoryExport[]): UploadStory[] => {
  const byId = new Map<string, UploadStory>();
  for (const story of stories.flatMap(collectStories)) {
    const originalWorkflow = transformTinesStoryToOriginalWorkflow(story);
    byId.set(originalWorkflow.id, { story, originalWorkflow });
  }
  return [...byId.values()];
};

const recordResources = async (
  resources: SiemMigrationsDataResourcesClient,
  migrationId: string,
  stories: readonly TinesStoryExport[]
): Promise<void> => {
  const { resources: referenced } = collectResourceNames(stories);
  if (referenced.length === 0) {
    return;
  }
  await resources.create(
    referenced.map((resource) => ({
      migration_id: migrationId,
      type: 'resource' as const,
      name: resource.name,
    }))
  );
};

/** Creates each story on the migration in the request. An id that already exists is not replaced. */
const storeStories = async (
  items: WorkflowMigrationsDataWorkflowsClient,
  upload: readonly UploadStory[],
  migrationId: string
): Promise<void> => {
  const { conflicts } = await items.createWithStableIds(
    upload.map((item): CreateMigrationWorkflowInput => ({
      migration_id: migrationId,
      original_workflow: item.originalWorkflow,
    }))
  );
  if (conflicts.length === 0) {
    return;
  }
  const conflictIds = new Set(conflicts);
  const name = upload.find((item) => conflictIds.has(item.originalWorkflow.id))?.story.name;
  throw new Error(`Cannot store story "${name ?? conflicts[0]}" because its id is already in use`);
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
            const workflowsMigrationsClient =
              ctx.securitySolution.siemMigrations.getWorkflowsClient();
            const items = workflowsMigrationsClient.data.items;
            const upload = storiesForUpload(req.body);
            storyCount = upload.length;
            if (storyCount === 0) {
              return res.noContent();
            }

            await siemMigrationAuditLogger.logAddWorkflows({
              migrationId,
              count: storyCount,
            });

            await storeStories(items, upload, migrationId);
            await recordResources(
              workflowsMigrationsClient.data.resources,
              migrationId,
              upload.map((item) => item.story)
            );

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
            return res.customError({ statusCode: 500, body: error.message });
          }
        })
      )
    );
};
