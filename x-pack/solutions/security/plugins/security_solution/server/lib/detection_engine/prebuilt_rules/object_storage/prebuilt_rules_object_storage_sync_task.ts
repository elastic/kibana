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
import {
  resolveChannel,
  syncPrebuiltRulesFromObjectStorage,
} from './sync_prebuilt_rules_from_object_storage';

export const PREBUILT_RULES_OBJECT_STORAGE_SYNC_TASK_TYPE =
  'security:prebuilt-rules-object-storage-sync';

const TASK_ID = `${PREBUILT_RULES_OBJECT_STORAGE_SYNC_TASK_TYPE}:1.0.0`;
const INTERVAL = '5m';
const TIMEOUT = '10m';

const stateSchemaByVersion = {
  1: {
    up: (state: Record<string, unknown>) => ({
      channel: typeof state.channel === 'string' ? state.channel : '',
      lastAppliedSeq: typeof state.lastAppliedSeq === 'number' ? state.lastAppliedSeq : 0,
    }),
    schema: schema.object({
      channel: schema.string(),
      lastAppliedSeq: schema.number(),
    }),
  },
};

type TaskState = TypeOf<(typeof stateSchemaByVersion)[1]['schema']>;

export interface PrebuiltRulesObjectStorageSyncTaskOptions {
  logger: Logger;
  core: CoreSetup;
  taskManager: TaskManagerSetupContract;
  source: { path?: string; url?: string };
  configuredChannel?: string;
  stackVersion: string;
  isServerless: boolean;
}

/** Periodically mirrors prebuilt rule assets from the object storage bucket into saved objects. */
export class PrebuiltRulesObjectStorageSyncTask {
  constructor(private readonly options: PrebuiltRulesObjectStorageSyncTaskOptions) {
    options.taskManager.registerTaskDefinitions({
      [PREBUILT_RULES_OBJECT_STORAGE_SYNC_TASK_TYPE]: {
        title: 'Security Solution prebuilt rules object storage sync',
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
        taskType: PREBUILT_RULES_OBJECT_STORAGE_SYNC_TASK_TYPE,
        scope: ['securitySolution'],
        schedule: { interval: INTERVAL },
        state: { channel: '', lastAppliedSeq: 0 },
        params: {},
      });
    } catch (error) {
      this.options.logger.error(`Failed to schedule prebuilt rules sync task: ${error.message}`);
    }
  }

  private async run(taskInstance: ConcreteTaskInstance): Promise<{ state: TaskState }> {
    const { logger, source, configuredChannel, stackVersion, isServerless } = this.options;
    const previous = taskInstance.state as TaskState;
    const channel = resolveChannel({ configuredChannel, stackVersion, isServerless });
    // sequence numbers are per channel, so switching channels restarts from scratch
    const lastAppliedSeq = previous.channel === channel ? previous.lastAppliedSeq : 0;

    try {
      const [coreStart] = await this.options.core.getStartServices();
      const { appliedSeq } = await syncPrebuiltRulesFromObjectStorage({
        reader: createBucketReader(source),
        channel,
        stackVersion,
        lastAppliedSeq,
        savedObjectsRepository: coreStart.savedObjects.createInternalRepository(),
        logger,
      });

      return { state: { channel, lastAppliedSeq: appliedSeq } };
    } catch (error) {
      logger.error(`Prebuilt rules object storage sync failed: ${error.message}`);

      return { state: { channel, lastAppliedSeq } };
    }
  }
}
