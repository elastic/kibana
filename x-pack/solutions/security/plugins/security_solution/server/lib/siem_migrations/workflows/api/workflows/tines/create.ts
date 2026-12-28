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
import type {
  OriginalWorkflowReplacement,
  SpaceWorkflowStoryRef,
  WorkflowMigrationsDataWorkflowsClient,
} from '../../../data/workflow_migrations_data_workflows_client';
import { authz } from '../../util/authz';

type CreateMigrationWorkflowInput = CreateMigrationItemInput<WorkflowMigrationWorkflow>;

class MissingTinesStoryGuidError extends Error {
  constructor(storyName: string) {
    super(`Cannot store story "${storyName}" because the export has no guid`);
    this.name = 'MissingTinesStoryGuidError';
  }
}

interface UploadStory {
  readonly story: TinesStoryExport;
  readonly originalWorkflow: OriginalWorkflow;
}

interface KnownStory {
  readonly documentId: string;
  readonly migrationId: string;
}

const readGuid = (story: TinesStoryExport): string | undefined =>
  typeof story.guid === 'string' && story.guid.length > 0 ? story.guid : undefined;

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

/** Flattens embedded sub-stories, rejects a missing guid, and keeps the last copy of each guid. */
const storiesForUpload = (stories: readonly TinesStoryExport[]): UploadStory[] => {
  const byGuid = new Map<string, UploadStory>();
  for (const story of stories.flatMap(collectStories)) {
    const guid = readGuid(story);
    if (guid == null) {
      throw new MissingTinesStoryGuidError(story.name);
    }
    byGuid.set(guid, {
      story,
      originalWorkflow: transformTinesStoryToOriginalWorkflow(story, guid),
    });
  }
  return [...byGuid.values()];
};

const knownStories = (existing: readonly SpaceWorkflowStoryRef[]): Map<string, KnownStory> =>
  new Map(
    existing.map((story) => [
      story.originalWorkflowId,
      { documentId: story.documentId, migrationId: story.migrationId },
    ])
  );

const recordResources = async (
  resources: SiemMigrationsDataResourcesClient,
  storiesByMigration: ReadonlyMap<string, TinesStoryExport[]>
): Promise<void> => {
  for (const [ownerId, stories] of storiesByMigration) {
    const { resources: referenced } = collectResourceNames(stories);
    if (referenced.length > 0) {
      await resources.create(
        referenced.map((resource) => ({
          migration_id: ownerId,
          type: 'resource' as const,
          name: resource.name,
        }))
      );
    }
  }
};

const storeStories = async (
  items: WorkflowMigrationsDataWorkflowsClient,
  upload: readonly UploadStory[],
  known: ReadonlyMap<string, KnownStory>,
  migrationId: string
): Promise<Map<string, TinesStoryExport[]>> => {
  const storiesByMigration = new Map<string, TinesStoryExport[]>();
  const addStory = (story: TinesStoryExport, ownerMigrationId: string) => {
    const stories = storiesByMigration.get(ownerMigrationId) ?? [];
    stories.push(story);
    storiesByMigration.set(ownerMigrationId, stories);
  };

  const updates: OriginalWorkflowReplacement[] = [];
  const pending: UploadStory[] = [];
  for (const item of upload) {
    const existing = known.get(item.originalWorkflow.id);
    if (existing != null) {
      updates.push({ id: existing.documentId, original_workflow: item.originalWorkflow });
      addStory(item.story, existing.migrationId);
    } else {
      pending.push(item);
    }
  }
  if (updates.length > 0) {
    await items.replaceOriginalWorkflow(updates);
  }
  if (pending.length === 0) {
    return storiesByMigration;
  }

  const { conflicts } = await items.createWithStableIds(
    pending.map((item): CreateMigrationWorkflowInput => ({
      migration_id: migrationId,
      original_workflow: item.originalWorkflow,
    }))
  );
  const conflictIds = new Set(conflicts);
  const conflicted: UploadStory[] = [];
  for (const item of pending) {
    if (conflictIds.has(item.originalWorkflow.id)) {
      conflicted.push(item);
    } else {
      addStory(item.story, migrationId);
    }
  }
  if (conflicted.length === 0) {
    return storiesByMigration;
  }

  const winners = knownStories(
    await items.getSpaceStories(conflicted.map((item) => item.originalWorkflow.id))
  );
  const conflictUpdates: OriginalWorkflowReplacement[] = [];
  for (const item of conflicted) {
    const winner = winners.get(item.originalWorkflow.id);
    if (winner == null) {
      throw new Error(`Cannot store story "${item.story.name}" because its id is already in use`);
    }
    conflictUpdates.push({ id: winner.documentId, original_workflow: item.originalWorkflow });
    addStory(item.story, winner.migrationId);
  }
  await items.replaceOriginalWorkflow(conflictUpdates);

  return storiesByMigration;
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

            const known = knownStories(
              await items.getSpaceStories(upload.map((item) => item.originalWorkflow.id))
            );

            await siemMigrationAuditLogger.logAddWorkflows({
              migrationId,
              count: storyCount,
            });

            const storiesByMigration = await storeStories(items, upload, known, migrationId);
            await recordResources(workflowsMigrationsClient.data.resources, storiesByMigration);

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
            if (error instanceof MissingTinesStoryGuidError) {
              return res.badRequest({ body: error.message });
            }
            return res.customError({ statusCode: 500, body: error.message });
          }
        })
      )
    );
};
