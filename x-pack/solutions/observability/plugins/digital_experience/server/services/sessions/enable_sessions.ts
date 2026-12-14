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
import {
  SESSIONS_RETENTION_TASK_ID,
  type SessionsEnableMode,
  type SessionsSettings,
} from '../../../common/sessions';
import { describeError } from '../../lib/helpers/errors';
import { checkSessionsPrivileges } from './sessions_privileges';
import { SessionsPrivilegesError } from './sessions_privileges_error';
import { SessionsRestrictedReadError } from './sessions_restricted_read_error';
import { createSessionsIndex, putSessionsIndexTemplate } from './sessions_index';
import {
  fullSetUpOf,
  selectedIndicesOf,
  selectedTaskIdsOf,
  type SessionsSetUpSelection,
} from './sessions_platforms';
import { SESSIONS_RETENTION_TASK_DEFINITION } from './sessions_retention_task';
import { setUpSessionsTask } from './sessions_task';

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
  selection = fullSetUpOf(),
}: {
  client: ElasticsearchClient;
  canEncrypt: boolean;
  isServerless: boolean;
  logger: Logger;
  /** What would be set up; every task by default. */
  selection?: SessionsSetUpSelection;
}): Promise<boolean> => {
  if (!canEncrypt) {
    return false;
  }
  try {
    await checkSessionsPrivileges(client, { isServerless, selection });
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
 * The part of `selection` the requesting user can set up, each task checked on its own: a privilege
 * one task needs doesn't keep them from setting up the others. Never throws, as `canEnableSessions`.
 */
export const enableableSelectionOf = async ({
  selection,
  ...params
}: {
  client: ElasticsearchClient;
  canEncrypt: boolean;
  isServerless: boolean;
  logger: Logger;
  selection: SessionsSetUpSelection;
}): Promise<SessionsSetUpSelection> => {
  const none: SessionsSetUpSelection = { platforms: [], rollups: [], retention: false };
  const can = (part: Partial<SessionsSetUpSelection>) =>
    canEnableSessions({ ...params, selection: { ...none, ...part } });
  const [platforms, rollups, retention] = await Promise.all([
    Promise.all(
      selection.platforms.map(async (platform) =>
        (await can({ platforms: [platform] })) ? [platform] : []
      )
    ),
    Promise.all(
      selection.rollups.map(async (rollup) => ((await can({ rollups: [rollup] })) ? [rollup] : []))
    ),
    selection.retention ? can({ retention: true }) : Promise.resolve(false),
  ]);
  return { platforms: platforms.flat(), rollups: rollups.flat(), retention };
};

/**
 * Enables sessions for the requesting user: checks they can read every event in full and write
 * the summaries `selection` builds, puts the index templates and creates the indices of its tasks,
 * then sets each of its tasks up with an API key Task Manager grants on their behalf, as `mode`
 * says. The tasks left out keep running with their keys, and every task keeps the summaries built
 * so far. Every task by default.
 */
export const enableSessions = async ({
  esClient,
  request,
  taskManager,
  canEncrypt,
  settings,
  isServerless,
  logger,
  selection = fullSetUpOf(),
  mode = 'all',
}: {
  esClient: IScopedClusterClient;
  request: KibanaRequest;
  taskManager: TaskManagerStartContract;
  canEncrypt: boolean;
  settings: SessionsSettings;
  isServerless: boolean;
  logger: Logger;
  selection?: SessionsSetUpSelection;
  mode?: SessionsEnableMode;
}): Promise<void> => {
  await checkSessionsPrivileges(esClient.asCurrentUser, { isServerless, selection });
  await step('credentials', async () => {
    if (!canEncrypt) {
      throw new Error(NO_ENCRYPTION_KEY_MESSAGE);
    }
  });
  // The indices share nothing, and the user waits for each round trip while sessions are set up.
  const indices = selectedIndicesOf(selection);
  await step('template', () =>
    settleAll(indices.map((index) => putSessionsIndexTemplate(esClient.asInternalUser, index)))
  );
  await step('index', () =>
    settleAll(indices.map((index) => createSessionsIndex(esClient.asCurrentUser, index)))
  );
  const tasks = [...selection.platforms, ...selection.rollups];
  const taskIds = [
    ...selectedTaskIdsOf(selection),
    ...(selection.retention ? [SESSIONS_RETENTION_TASK_ID] : []),
  ];
  const definitions = [
    ...tasks.map(({ taskId, taskType }) => ({
      id: taskId,
      taskType,
      interval: settings.frequency,
    })),
    // One task deletes for every platform, so its key covers all of them.
    ...(selection.retention ? [SESSIONS_RETENTION_TASK_DEFINITION] : []),
  ];
  const rotate = mode === 'all';
  await step('task', async () => {
    await settleAll(
      definitions.map((definition) =>
        setUpSessionsTask({ taskManager, request, definition, rotate })
      )
    );
    // Turning a task back on is a manager's choice; a repair never does.
    if (!rotate || taskIds.length === 0) {
      return;
    }
    // A task that was turned off keeps its checkpoint, so it carries on from where it stopped.
    const {
      errors: [failure],
    } = await taskManager.bulkEnable(taskIds, false, { request });
    if (failure) {
      throw new Error(`Could not turn the summaries task on: ${JSON.stringify(failure.error)}`);
    }
  });
  // Start building now rather than at the next interval; the interval runs them anyway.
  await settleAll(
    tasks.map(async ({ name, taskId }) => {
      try {
        await taskManager.runSoon(taskId);
      } catch (error) {
        logger.debug(`Could not run the ${name} sessions task right away: ${describeError(error)}`);
      }
    })
  );
};
