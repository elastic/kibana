/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema, type TypeOf } from '@kbn/config-schema';
import type { CoreSetup, Logger } from '@kbn/core/server';
import type {
  ConcreteTaskInstance,
  TaskManagerSetupContract,
  TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import { createBucketReader } from './bucket_reader';
import { findMissingBaseVersions } from './find_missing_base_versions';
import { resolveChannel } from './sync_prebuilt_rules_from_object_storage';
import { syncMissingBaseVersionsFromObjectStorage } from './sync_missing_base_versions_from_object_storage';

export const PREBUILT_RULES_BASE_VERSIONS_SYNC_TASK_TYPE =
  'security:prebuilt-rules-base-versions-sync';

/** Max number of missing base versions fetched from the bucket in one task run. */
export const MAX_BASE_VERSIONS_PER_RUN = 500;

const TASK_ID = `${PREBUILT_RULES_BASE_VERSIONS_SYNC_TASK_TYPE}:1.0.0`;
const INTERVAL = '10m';
const TIMEOUT = '10m';

const stateSchemaByVersion = {
  1: {
    up: (state: Record<string, unknown>) => ({
      channel: typeof state.channel === 'string' ? state.channel : '',
      scannedHeadSeq: typeof state.scannedHeadSeq === 'number' ? state.scannedHeadSeq : 0,
      unresolvableCount: typeof state.unresolvableCount === 'number' ? state.unresolvableCount : 0,
    }),
    schema: schema.object({
      channel: schema.string(),
      /** Head seq of the last complete scan which left some versions unresolvable, 0 otherwise. */
      scannedHeadSeq: schema.number(),
      unresolvableCount: schema.number(),
    }),
  },
};

type TaskState = TypeOf<(typeof stateSchemaByVersion)[1]['schema']>;

export interface PrebuiltRulesBaseVersionsSyncTaskOptions {
  logger: Logger;
  core: CoreSetup;
  taskManager: TaskManagerSetupContract;
  source: { path?: string; url?: string };
  configuredChannel?: string;
  stackVersion: string;
  isServerless: boolean;
  maxVersionsPerRun?: number;
}

/**
 * Periodically fetches base versions of installed prebuilt rules which are missing in saved objects,
 * e.g. when the rules were installed from an older Fleet package before switching to object storage.
 */
export class PrebuiltRulesBaseVersionsSyncTask {
  constructor(private readonly options: PrebuiltRulesBaseVersionsSyncTaskOptions) {
    options.taskManager.registerTaskDefinitions({
      [PREBUILT_RULES_BASE_VERSIONS_SYNC_TASK_TYPE]: {
        title: 'Security Solution prebuilt rules base versions sync',
        timeout: TIMEOUT,
        stateSchemaByVersion,
        createTaskRunner: ({ taskInstance }: { taskInstance: ConcreteTaskInstance }) => ({
          run: async () => this.run(taskInstance),
          cancel: async () => {},
        }),
      },
    });
  }

  public async start({ taskManager }: { taskManager: TaskManagerStartContract }): Promise<void> {
    try {
      await taskManager.ensureScheduled({
        id: TASK_ID,
        taskType: PREBUILT_RULES_BASE_VERSIONS_SYNC_TASK_TYPE,
        scope: ['securitySolution'],
        schedule: { interval: INTERVAL },
        state: { channel: '', scannedHeadSeq: 0, unresolvableCount: 0 },
        params: {},
      });
    } catch (error) {
      this.options.logger.error(
        `Failed to schedule prebuilt rules base versions sync task: ${error.message}`
      );
    }
  }

  private async run(taskInstance: ConcreteTaskInstance): Promise<{ state: TaskState }> {
    const { logger, source, configuredChannel, stackVersion, isServerless } = this.options;
    const maxVersionsPerRun = this.options.maxVersionsPerRun ?? MAX_BASE_VERSIONS_PER_RUN;
    const previous = taskInstance.state as TaskState;
    const channel = resolveChannel({ configuredChannel, stackVersion, isServerless });
    const sameChannel = previous.channel === channel;
    const unchanged: TaskState = {
      channel,
      scannedHeadSeq: sameChannel ? previous.scannedHeadSeq : 0,
      unresolvableCount: sameChannel ? previous.unresolvableCount : 0,
    };

    try {
      const [coreStart] = await this.options.core.getStartServices();
      const savedObjectsRepository = coreStart.savedObjects.createInternalRepository(['alert']);
      const missing = await findMissingBaseVersions(savedObjectsRepository, maxVersionsPerRun);

      if (missing.length === 0) {
        logger.debug('No prebuilt rule base versions are missing');

        return { state: { channel, scannedHeadSeq: 0, unresolvableCount: 0 } };
      }

      const reader = createBucketReader(source);
      const result = await syncMissingBaseVersionsFromObjectStorage({
        reader,
        channel,
        missing,
        limit: maxVersionsPerRun,
        savedObjectsRepository,
        logger,
        previousScan: {
          headSeq: unchanged.scannedHeadSeq,
          unresolvableCount: unchanged.unresolvableCount,
        },
      });

      // a partial run (deferred versions) must be continued, so don't remember the scan
      const completed = result.deferred === 0 && result.unresolvable > 0;

      return {
        state: {
          channel,
          scannedHeadSeq: completed ? result.headSeq : 0,
          unresolvableCount: completed ? result.unresolvable : 0,
        },
      };
    } catch (error) {
      logger.error(`Prebuilt rules base versions sync failed: ${error.message}`);

      return { state: unchanged };
    }
  }
}
