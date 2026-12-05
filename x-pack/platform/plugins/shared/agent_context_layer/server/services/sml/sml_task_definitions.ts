/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  TaskManagerSetupContract,
  TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import { TaskPriority } from '@kbn/task-manager-plugin/server';
import type { ElasticsearchServiceStart } from '@kbn/core-elasticsearch-server';
import type { SavedObjectsServiceStart } from '@kbn/core-saved-objects-server';
import type { UiSettingsServiceStart } from '@kbn/core-ui-settings-server';
import type { Logger } from '@kbn/logging';
import { CONTEXT_ENGINE_ENABLED_SETTING_ID } from '@kbn/management-settings-ids';
import type { SmlService } from './types';

/**
 * Security model:
 *
 * The SML crawler runs as a Task Manager background task with internal
 * credentials (`asInternalUser` / `createInternalRepository`). This is the
 * standard Kibana pattern for background tasks that have no user context.
 *
 * The crawler indexes ALL content across ALL spaces into the SML system index.
 * Access control is enforced at **query time**, not index time:
 *
 *  1. `searchSml` filters results to the requesting user's current space.
 *  2. `filterResultsByPermissions` batch-checks the user's Kibana privileges
 *     against each result's `permissions` array.
 *  3. `checkItemsAccess` (used by `sml_attach`) performs the same privilege
 *     check before allowing attachment resolution.
 *
 * When the security plugin is absent (development/testing), all results are
 * returned unfiltered, following the standard Kibana open-access convention.
 *
 * SML type implementers are responsible for setting correct `permissions`
 * arrays in their `getSmlData` hook (see `SmlTypeDefinition`).
 */
export const SML_CRAWLER_TASK_TYPE = 'agent_context_layer:sml_crawler';

export interface SmlCrawlerTaskParams {
  attachmentType: string;
}

export interface SmlCrawlerDepsProvider {
  smlService: SmlService;
  elasticsearch: ElasticsearchServiceStart;
  savedObjects: SavedObjectsServiceStart;
  uiSettings: UiSettingsServiceStart;
  logger: Logger;
}

/**
 * Register the SML crawler task type with task manager.
 * Must be called during plugin setup.
 */
export const registerSmlCrawlerTaskDefinition = ({
  taskManager,
  getCrawlerDeps,
}: {
  taskManager: TaskManagerSetupContract;
  getCrawlerDeps: () => Promise<SmlCrawlerDepsProvider> | SmlCrawlerDepsProvider;
}) => {
  taskManager.registerTaskDefinitions({
    [SML_CRAWLER_TASK_TYPE]: {
      title: 'Agent Context Layer: SML Crawler',
      timeout: '10m',
      maxAttempts: 3,
      priority: TaskPriority.Low,
      createTaskRunner: (context) => {
        const { taskInstance, abortController } = context;
        const { attachmentType } = (taskInstance.params ?? {}) as Partial<SmlCrawlerTaskParams>;

        return {
          run: async () => {
            if (!attachmentType) {
              return { state: {} };
            }

            const { smlService, elasticsearch, savedObjects, uiSettings, logger } =
              await getCrawlerDeps();

            const soClient = savedObjects.createInternalRepository();
            const uiSettingsClient = uiSettings.asScopedToClient(soClient);
            const contextEngineEnabled = await uiSettingsClient.get<boolean>(
              CONTEXT_ENGINE_ENABLED_SETTING_ID
            );
            if (!contextEngineEnabled) {
              logger.debug(
                `SML crawler: Context Engine disabled — skipping crawl for type '${attachmentType}'`
              );
              return { state: {} };
            }

            logger.debug(`SML crawler task starting for type '${attachmentType}'`);

            const definition = smlService.getTypeDefinition(attachmentType);
            if (!definition) {
              logger.warn(
                `SML crawler task: type definition '${attachmentType}' not found — skipping. Registered types: [${smlService
                  .listTypeDefinitions()
                  .map((t) => t.id)
                  .join(', ')}]`
              );
              return { state: {} };
            }

            const esClient = elasticsearch.client.asInternalUser;
            const soRepository = savedObjects.createInternalRepository();

            try {
              await smlService.getCrawler().crawl({
                definition,
                esClient,
                savedObjectsClient: soRepository,
                abortSignal: abortController.signal,
              });
              logger.debug(`SML crawler task completed for type '${attachmentType}'`);
            } catch (error) {
              logger.error(
                `SML crawler task failed for type '${attachmentType}': ${(error as Error).message}`
              );
            }

            return { state: {} };
          },
        };
      },
    },
  });
};

const getSmlCrawlerTaskId = (typeId: string): string => `${SML_CRAWLER_TASK_TYPE}:${typeId}`;

const removeOrphanedSmlCrawlerTasks = async ({
  taskManager,
  registeredTaskIds,
  logger,
}: {
  taskManager: TaskManagerStartContract;
  registeredTaskIds: ReadonlySet<string>;
  logger: Logger;
}): Promise<void> => {
  try {
    const { docs } = await taskManager.fetch({
      query: { term: { 'task.taskType': SML_CRAWLER_TASK_TYPE } },
      size: 100,
    });
    const orphanedTaskIds = docs.map(({ id }) => id).filter((id) => !registeredTaskIds.has(id));
    if (orphanedTaskIds.length === 0) {
      return;
    }

    const { statuses } = await taskManager.bulkRemove(orphanedTaskIds);
    const failed = statuses.filter(({ success, error }) => !success && error?.statusCode !== 404);
    const removedTaskIds = orphanedTaskIds.filter((id) => !failed.some((f) => f.id === id));

    if (removedTaskIds.length > 0) {
      logger.info(
        `Removed SML crawler tasks for unregistered types: [${removedTaskIds.join(', ')}]`
      );
    }
    if (failed.length > 0) {
      logger.error(
        `Failed to remove orphaned SML crawler tasks: [${failed
          .map(({ id, error }) => `${id}: ${error?.message}`)
          .join(', ')}]`
      );
    }
  } catch (error) {
    logger.error(`Failed to remove orphaned SML crawler tasks: ${(error as Error).message}`);
  }
};

/**
 * Schedule SML crawler tasks for all registered types that provide a `list` hook, and remove
 * tasks for types that are no longer registered. Should be called during plugin start.
 */
export const scheduleSmlCrawlerTasks = async ({
  taskManager,
  smlService,
  logger,
}: {
  taskManager: TaskManagerStartContract;
  smlService: SmlService;
  logger: Logger;
}) => {
  const types = smlService.listTypeDefinitions();

  await removeOrphanedSmlCrawlerTasks({
    taskManager,
    registeredTaskIds: new Set(types.map(({ id }) => getSmlCrawlerTaskId(id))),
    logger,
  });

  for (const definition of types) {
    const taskId = getSmlCrawlerTaskId(definition.id);
    const interval = definition.fetchFrequency?.() ?? '10m';

    try {
      await taskManager.ensureScheduled({
        id: taskId,
        taskType: SML_CRAWLER_TASK_TYPE,
        params: { attachmentType: definition.id },
        schedule: { interval },
        scope: ['agentContextLayer'],
        state: {},
      });
      logger.info(
        `SML crawler task scheduled for type '${definition.id}' with interval '${interval}'`
      );
    } catch (error) {
      logger.error(
        `Failed to schedule SML crawler task for type '${definition.id}': ${
          (error as Error).message
        }`
      );
    }
  }
};
