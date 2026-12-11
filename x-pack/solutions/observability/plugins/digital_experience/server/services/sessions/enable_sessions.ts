/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ElasticsearchClient,
  IScopedClusterClient,
  KibanaRequest,
  Logger,
} from '@kbn/core/server';
import type { TaskManagerStartContract } from '@kbn/task-manager-plugin/server';
import { SESSIONS_RETENTION_TASK_ID, type SessionsSettings } from '../../../common/sessions';
import { describeError } from '../../lib/helpers/errors';
import { checkSessionsPrivileges } from './sessions_privileges';
import { SessionsPrivilegesError } from './sessions_privileges_error';
import { SessionsRestrictedReadError } from './sessions_restricted_read_error';
import { createSessionsIndex, putSessionsIndexTemplate } from './sessions_index';
import { SESSIONS_PLATFORMS, type SessionsPlatform } from './sessions_platforms';
import { scheduleSessionsRetentionTask } from './sessions_retention_task';
import { scheduleSessionsTask } from './sessions_task';

/**
 * Waits for all of them, and throws the first failure only then: enabling again repeats what a
 * failed step left done, and a retry made right away never overlaps with work still going on.
 */
const settleAll = async (work: ReadonlyArray<Promise<unknown>>) => {
  const results = await Promise.allSettled(work);
  const failed = results.find(
    (result): result is PromiseRejectedResult => result.status === 'rejected'
  );
  if (failed) {
    throw failed.reason;
  }
};

/**
 * Runs a step for every platform at once: they share nothing, and the user waits for each round
 * trip to Elasticsearch and Task Manager while sessions are set up.
 */
const forEachPlatform = (
  platforms: readonly SessionsPlatform[],
  run: (platform: SessionsPlatform) => Promise<unknown>
) => settleAll(platforms.map(run));

/** The steps of enabling sessions after the privilege checks, in order. */
export const SESSIONS_ENABLE_STEPS = ['credentials', 'template', 'index', 'task'] as const;
export type SessionsEnableStep = (typeof SESSIONS_ENABLE_STEPS)[number];

/**
 * A step of enabling sessions failed. The steps before it stay done, and are harmless on their
 * own: enabling again repeats them and carries on from the failed one.
 */
export class SessionsEnableError extends Error {
  constructor(
    public readonly step: SessionsEnableStep,
    cause: unknown
  ) {
    super(`Enabling sessions failed at the ${step} step: ${describeError(cause)}`, { cause });
    this.name = 'SessionsEnableError';
  }
}

export const NO_ENCRYPTION_KEY_MESSAGE =
  'Kibana cannot store the API key the session summaries are built with. Set xpack.encryptedSavedObjects.encryptionKey in kibana.yml.';

const step = async <T>(name: SessionsEnableStep, run: () => Promise<T>): Promise<T> => {
  try {
    return await run();
  } catch (error) {
    throw new SessionsEnableError(name, error);
  }
};

/**
 * Whether enabling sessions as the requesting user would pass its checks: Kibana can store the
 * task's API key, and the user has the privileges `checkSessionsPrivileges` asks for. Never throws,
 * so a failed check only means the app asks instead of enabling on its own.
 */
export const canEnableSessions = async ({
  client,
  canEncrypt,
  isServerless,
  logger,
}: {
  client: ElasticsearchClient;
  canEncrypt: boolean;
  isServerless: boolean;
  logger: Logger;
}): Promise<boolean> => {
  if (!canEncrypt) {
    return false;
  }
  try {
    await checkSessionsPrivileges(client, { isServerless });
    return true;
  } catch (error) {
    if (
      !(error instanceof SessionsPrivilegesError) &&
      !(error instanceof SessionsRestrictedReadError)
    ) {
      logger.debug(`Could not check whether sessions can be enabled: ${describeError(error)}`);
    }
    return false;
  }
};

/**
 * Enables sessions for the requesting user: checks they can read every event in full and write
 * the summaries, puts each platform's index template and creates its index, then schedules each
 * platform's summaries task with an API key Task Manager grants on their behalf. Enabling again
 * replaces the keys, so the tasks then read what that user can read, and keep the summaries built
 * so far; it also turns tasks that were turned off back on. Only `platforms` are set up, every
 * one by default.
 */
export const enableSessions = async ({
  esClient,
  request,
  taskManager,
  canEncrypt,
  settings,
  isServerless,
  logger,
  platforms = SESSIONS_PLATFORMS,
}: {
  esClient: IScopedClusterClient;
  request: KibanaRequest;
  taskManager: TaskManagerStartContract;
  canEncrypt: boolean;
  settings: SessionsSettings;
  isServerless: boolean;
  logger: Logger;
  platforms?: readonly SessionsPlatform[];
}): Promise<void> => {
  await checkSessionsPrivileges(esClient.asCurrentUser, { isServerless });
  await step('credentials', async () => {
    if (!canEncrypt) {
      throw new Error(NO_ENCRYPTION_KEY_MESSAGE);
    }
  });
  await step('template', () =>
    forEachPlatform(platforms, async (platform) => {
      await putSessionsIndexTemplate(esClient.asInternalUser, platform);
      for (const companion of platform.companions) {
        await putSessionsIndexTemplate(esClient.asInternalUser, companion);
      }
    })
  );
  await step('index', () =>
    forEachPlatform(platforms, async (platform) => {
      await createSessionsIndex(esClient.asCurrentUser, platform);
      for (const companion of platform.companions) {
        await createSessionsIndex(esClient.asCurrentUser, companion);
      }
    })
  );
  await step('task', async () => {
    await settleAll([
      forEachPlatform(platforms, (platform) =>
        scheduleSessionsTask({ platform, taskManager, request, settings })
      ),
      // One task deletes for every platform, so it is granted a key whichever is being set up.
      scheduleSessionsRetentionTask({ taskManager, request }),
    ]);
    // A task that was turned off keeps its checkpoint, so it carries on from where it stopped.
    const {
      errors: [failure],
    } = await taskManager.bulkEnable(
      [...platforms.map(({ taskId }) => taskId), SESSIONS_RETENTION_TASK_ID],
      false,
      { request }
    );
    if (failure) {
      throw new Error(`Could not turn the summaries task on: ${JSON.stringify(failure.error)}`);
    }
  });
  // Start building now rather than at the next interval; the interval runs them anyway.
  await forEachPlatform(platforms, async ({ name, taskId }) => {
    try {
      await taskManager.runSoon(taskId);
    } catch (error) {
      logger.debug(`Could not run the ${name} sessions task right away: ${describeError(error)}`);
    }
  });
};
