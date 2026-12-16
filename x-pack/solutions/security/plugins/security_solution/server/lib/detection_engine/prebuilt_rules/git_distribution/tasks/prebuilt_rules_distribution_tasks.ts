/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema, type TypeOf } from '@kbn/config-schema';
import type { CoreSetup, CoreStart, Logger } from '@kbn/core/server';
import { withLock } from '@kbn/lock-manager';
import type {
  TaskManagerSetupContract,
  TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import type { LibraryDefinition } from '../library_definition';
import { createContentSource } from '../content_source_factory';
import { backfillVersions } from '../sync/backfill_versions';
import { formatStats, syncLibrary } from '../sync/sync_library';
import { createLibrarySyncStateStore } from '../sync/sync_state';
import { findMissingBaseVersions } from './find_missing_base_versions';

export const PREBUILT_RULES_SYNC_TASK_TYPE = 'security:prebuilt-rules-sync';
export const PREBUILT_RULES_BASE_VERSIONS_TASK_TYPE = 'security:prebuilt-rules-base-versions-sync';

const SYNC_INTERVAL = '5m';
const BASE_VERSIONS_INTERVAL = '10m';
const TIMEOUT = '10m';

const baseVersionsStateSchema = {
  1: {
    up: (state: Record<string, unknown>) => ({
      libraryId: typeof state.libraryId === 'string' ? state.libraryId : '',
      scannedSeq: typeof state.scannedSeq === 'number' ? state.scannedSeq : 0,
      unresolvedCount: typeof state.unresolvedCount === 'number' ? state.unresolvedCount : 0,
    }),
    schema: schema.object({
      libraryId: schema.string(),
      /** Library seq of the last backfill that left versions the library does not have. */
      scannedSeq: schema.number(),
      unresolvedCount: schema.number(),
    }),
  },
};

type BaseVersionsState = TypeOf<(typeof baseVersionsStateSchema)[1]['schema']>;

export interface PrebuiltRulesDistributionTasksOptions {
  logger: Logger;
  core: CoreSetup;
  taskManager: TaskManagerSetupContract;
  /** The libraries to keep in sync. One task pair per library. */
  libraries: LibraryDefinition[];
}

/**
 * Two periodic tasks per library, both independent of any request:
 *  - sync: pulls new publications from the library's feed, within one interval of publication;
 *  - base versions: fetches versions of installed rules that have no asset (e.g. rules installed
 *    from the Fleet package before the switch, or from a version the sync window skipped).
 */
export class PrebuiltRulesDistributionTasks {
  constructor(private readonly options: PrebuiltRulesDistributionTasksOptions) {
    options.taskManager.registerTaskDefinitions({
      [PREBUILT_RULES_SYNC_TASK_TYPE]: {
        title: 'Security Solution prebuilt rules sync',
        timeout: TIMEOUT,
        createTaskRunner: ({ taskInstance }) => ({
          run: async () => {
            await this.runSync(String(taskInstance.params.libraryId));

            return { state: {} };
          },
          cancel: async () => {},
        }),
      },
      [PREBUILT_RULES_BASE_VERSIONS_TASK_TYPE]: {
        title: 'Security Solution prebuilt rules base versions sync',
        timeout: TIMEOUT,
        stateSchemaByVersion: baseVersionsStateSchema,
        createTaskRunner: ({ taskInstance }) => ({
          run: async () => ({
            state: await this.runBaseVersions(
              String(taskInstance.params.libraryId),
              taskInstance.state as BaseVersionsState
            ),
          }),
          cancel: async () => {},
        }),
      },
    });
  }

  public async start({ taskManager }: { taskManager: TaskManagerStartContract }): Promise<void> {
    for (const { id: libraryId } of this.options.libraries) {
      try {
        await taskManager.ensureScheduled({
          id: `${PREBUILT_RULES_SYNC_TASK_TYPE}:${libraryId}`,
          taskType: PREBUILT_RULES_SYNC_TASK_TYPE,
          scope: ['securitySolution'],
          schedule: { interval: SYNC_INTERVAL },
          state: {},
          params: { libraryId },
        });
        await taskManager.ensureScheduled({
          id: `${PREBUILT_RULES_BASE_VERSIONS_TASK_TYPE}:${libraryId}`,
          taskType: PREBUILT_RULES_BASE_VERSIONS_TASK_TYPE,
          scope: ['securitySolution'],
          schedule: { interval: BASE_VERSIONS_INTERVAL },
          state: { libraryId, scannedSeq: 0, unresolvedCount: 0 },
          params: { libraryId },
        });
      } catch (error) {
        this.options.logger.error(
          `Failed to schedule prebuilt rules tasks for "${libraryId}": ${error.message}`
        );
      }
    }
  }

  private async runSync(libraryId: string): Promise<void> {
    const definition = this.getLibrary(libraryId);

    if (!definition) {
      return;
    }

    const { logger } = this.options;
    const coreStart = await this.getCoreStart();
    const savedObjectsClient = coreStart.savedObjects.getUnsafeInternalClient();

    try {
      const stateStore = createLibrarySyncStateStore(savedObjectsClient);
      const { links } = (await stateStore.read(libraryId)) ?? {};
      const result = await syncLibrary(definition, createContentSource(definition, links), {
        savedObjectsClient,
        stateStore,
        withLock: this.createWithLock(coreStart),
        logger,
      });

      logger.info(
        `Prebuilt rules library "${libraryId}" is at seq ${result.revision.seq} (${result.status}, ${result.upserted} written, ${result.deleted} deleted, ${formatStats(result.stats)})`
      );
    } catch (error) {
      // syncLibrary already recorded the failure, the next run retries from the stored revision
      logger.error(`Prebuilt rules sync of "${libraryId}" failed: ${error.message}`);
    }
  }

  private async runBaseVersions(
    libraryId: string,
    previous: BaseVersionsState
  ): Promise<BaseVersionsState> {
    const definition = this.getLibrary(libraryId);
    const unchanged: BaseVersionsState =
      previous.libraryId === libraryId
        ? previous
        : { libraryId, scannedSeq: 0, unresolvedCount: 0 };

    if (!definition) {
      return unchanged;
    }

    const { logger } = this.options;

    try {
      const coreStart = await this.getCoreStart();
      const missing = await findMissingBaseVersions(
        coreStart.savedObjects.createInternalRepository(['alert'])
      );

      if (missing.length === 0) {
        return { libraryId, scannedSeq: 0, unresolvedCount: 0 };
      }

      const { links } =
        (await createLibrarySyncStateStore(coreStart.savedObjects.getUnsafeInternalClient()).read(
          libraryId
        )) ?? {};
      const source = createContentSource(definition, links);
      const head = await source.head();

      // Nothing new in the library and the same versions are still missing: another scan cannot
      // resolve more than the last one did.
      if (head.seq === unchanged.scannedSeq && missing.length === unchanged.unresolvedCount) {
        return unchanged;
      }

      const result = await backfillVersions(definition, source, missing, {
        savedObjectsClient: coreStart.savedObjects.getUnsafeInternalClient(),
        withLock: this.createWithLock(coreStart),
        logger,
      });

      logger.debug(
        `Prebuilt rules base versions of "${libraryId}": ${result.written} written, ${result.unresolved.length} not in the library`
      );

      return {
        libraryId,
        scannedSeq: result.unresolved.length > 0 ? result.revision.seq : 0,
        unresolvedCount: result.unresolved.length,
      };
    } catch (error) {
      logger.error(`Prebuilt rules base versions sync of "${libraryId}" failed: ${error.message}`);

      return unchanged;
    }
  }

  private getLibrary(libraryId: string): LibraryDefinition | undefined {
    return this.options.libraries.find(({ id }) => id === libraryId);
  }

  private async getCoreStart(): Promise<CoreStart> {
    const [coreStart] = await this.options.core.getStartServices();

    return coreStart;
  }

  private createWithLock(coreStart: CoreStart) {
    const esClient = coreStart.elasticsearch.client.asInternalUser;
    const { logger } = this.options;

    return function <T>(lockId: string, callback: () => Promise<T>): Promise<T> {
      return withLock({ esClient, logger, lockId }, callback);
    };
  }
}
