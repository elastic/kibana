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
import { collectResourceNames } from '../../../../../../../common/siem_migrations/parsers/tines/parser';
import type { SecuritySolutionPluginRouter } from '../../../../../../types';
import type { CreateMigrationItemInput } from '../../../../common/data/siem_migrations_data_item_client';
import type { SiemMigrationsDataResourcesClient } from '../../../../common/data/siem_migrations_data_resources_client';
import { SiemMigrationAuditLogger } from '../../../../common/api/util/audit';
import { withLicense } from '../../../../common/api/util/with_license';
import { withExistingMigration } from '../../../../common/api/util/with_existing_migration_id';
import { StableWorkflowIdError } from '../../../util/stable_workflow_id';
import { transformTinesStoryToOriginalWorkflow } from '../../../vendors/tines/transforms';
import {
  assignStableWorkflowIds,
  collectStableIdLookupKeys,
  type AssignedTinesStory,
  type ExistingSpaceWorkflow,
} from '../../../vendors/tines/assign_stable_ids';
import type {
  SpaceWorkflowStoryRef,
  WorkflowMigrationsDataWorkflowsClient,
} from '../../../data/workflow_migrations_data_workflows_client';
import { authz } from '../../util/authz';

type CreateMigrationWorkflowInput = CreateMigrationItemInput<WorkflowMigrationWorkflow>;

const MAX_STABLE_ID_CREATE_ATTEMPTS = 3;

interface StoryWrite {
  readonly story: TinesStoryExport;
  readonly originalWorkflow: OriginalWorkflow;
}

interface StoryIdentity {
  readonly documentIdByStableId: Map<string, string>;
  readonly migrationIdByStableId: Map<string, string>;
  readonly guidByStableId: Map<string, string>;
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

const knownExisting = (identity: StoryIdentity): ExistingSpaceWorkflow[] =>
  [...identity.documentIdByStableId.keys()].map((originalWorkflowId) => {
    const guid = identity.guidByStableId.get(originalWorkflowId);
    return {
      originalWorkflowId,
      ...(guid != null ? { guid } : {}),
    };
  });

const rememberStory = (identity: StoryIdentity, story: SpaceWorkflowStoryRef): void => {
  identity.documentIdByStableId.set(story.originalWorkflowId, story.documentId);
  identity.migrationIdByStableId.set(story.originalWorkflowId, story.migrationId);
  if (story.guid != null) {
    identity.guidByStableId.set(story.originalWorkflowId, story.guid);
  }
};

const rememberCreated = (identity: StoryIdentity, item: StoryWrite, migrationId: string): void => {
  const stableId = item.originalWorkflow.id;
  identity.documentIdByStableId.set(stableId, stableId);
  identity.migrationIdByStableId.set(stableId, migrationId);
  if (item.originalWorkflow.guid != null) {
    identity.guidByStableId.set(stableId, item.originalWorkflow.guid);
  }
};

const toStoryWrite = (story: TinesStoryExport, stableId: string): StoryWrite => ({
  story,
  originalWorkflow: transformTinesStoryToOriginalWorkflow(story, stableId),
});

const ownerMigrationId = (identity: StoryIdentity, stableId: string, migrationId: string): string =>
  identity.migrationIdByStableId.get(stableId) ?? migrationId;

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

const reassignConflicts = (
  conflicts: readonly StoryWrite[],
  identity: StoryIdentity,
  spaceId: string
): { updates: StoryWrite[]; creates: StoryWrite[] } => {
  const assigned = assignStableWorkflowIds(
    conflicts.map(({ story }) => story),
    { spaceId, existing: knownExisting(identity) }
  );
  const updates: StoryWrite[] = [];
  const creates: StoryWrite[] = [];
  for (const item of assigned) {
    const write = toStoryWrite(item.story, item.stableId);
    if (identity.documentIdByStableId.has(item.stableId)) {
      updates.push(write);
    } else {
      creates.push(write);
    }
  }
  return { updates, creates };
};

const storeStories = async (
  items: WorkflowMigrationsDataWorkflowsClient,
  assigned: readonly AssignedTinesStory[],
  identity: StoryIdentity,
  migrationId: string,
  spaceId: string
): Promise<Map<string, TinesStoryExport[]>> => {
  const storiesByMigration = new Map<string, TinesStoryExport[]>();
  const addStory = (story: TinesStoryExport, stableId: string) => {
    const ownerId = ownerMigrationId(identity, stableId, migrationId);
    const stories = storiesByMigration.get(ownerId) ?? [];
    stories.push(story);
    storiesByMigration.set(ownerId, stories);
  };

  const updates: Array<{ id: string; original_workflow: OriginalWorkflow }> = [];
  let pending: StoryWrite[] = [];
  for (const item of assigned) {
    const write = toStoryWrite(item.story, item.stableId);
    const documentId = identity.documentIdByStableId.get(item.stableId);
    if (documentId != null) {
      updates.push({ id: documentId, original_workflow: write.originalWorkflow });
      addStory(write.story, item.stableId);
    } else {
      pending.push(write);
    }
  }
  if (updates.length > 0) {
    await items.replaceOriginalWorkflow(updates);
  }

  for (let attempt = 0; pending.length > 0 && attempt < MAX_STABLE_ID_CREATE_ATTEMPTS; attempt++) {
    const { conflicts } = await items.createWithStableIds(
      pending.map((item): CreateMigrationWorkflowInput => ({
        migration_id: migrationId,
        original_workflow: item.originalWorkflow,
      }))
    );
    const conflictIds = new Set(conflicts);
    const conflicted = pending.filter((item) => conflictIds.has(item.originalWorkflow.id));
    for (const item of pending) {
      if (!conflictIds.has(item.originalWorkflow.id)) {
        rememberCreated(identity, item, migrationId);
        addStory(item.story, item.originalWorkflow.id);
      }
    }
    if (conflicted.length === 0) {
      pending = [];
      break;
    }
    if (attempt === MAX_STABLE_ID_CREATE_ATTEMPTS - 1) {
      throw new StableWorkflowIdError(
        'Cannot store a story because its stable id is already in use'
      );
    }
    const winners = await items.getSpaceStories({ guids: [], ids: conflicts });
    for (const winner of winners) {
      rememberStory(identity, winner);
    }
    const retried = reassignConflicts(conflicted, identity, spaceId);
    if (retried.updates.length > 0) {
      await items.replaceOriginalWorkflow(
        retried.updates.map((item) => ({
          id:
            identity.documentIdByStableId.get(item.originalWorkflow.id) ?? item.originalWorkflow.id,
          original_workflow: item.originalWorkflow,
        }))
      );
      for (const item of retried.updates) {
        addStory(item.story, item.originalWorkflow.id);
      }
    }
    pending = retried.creates;
  }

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
            const spaceId = ctx.securitySolution.getSpaceId();
            const workflowsMigrationsClient =
              ctx.securitySolution.siemMigrations.getWorkflowsClient();
            const items = workflowsMigrationsClient.data.items;
            const lookup = collectStableIdLookupKeys(req.body, spaceId);
            const existing = await items.getSpaceStories(lookup);
            const identity: StoryIdentity = {
              documentIdByStableId: new Map(),
              migrationIdByStableId: new Map(),
              guidByStableId: new Map(),
            };
            for (const story of existing) {
              rememberStory(identity, story);
            }
            const assigned = assignStableWorkflowIds(req.body, {
              spaceId,
              existing: knownExisting(identity),
            });
            storyCount = assigned.length;
            if (storyCount === 0) {
              return res.noContent();
            }

            await siemMigrationAuditLogger.logAddWorkflows({
              migrationId,
              count: storyCount,
            });

            const storiesByMigration = await storeStories(
              items,
              assigned,
              identity,
              migrationId,
              spaceId
            );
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
            if (error instanceof StableWorkflowIdError) {
              return res.badRequest({ body: error.message });
            }
            return res.customError({ statusCode: 500, body: error.message });
          }
        })
      )
    );
};
