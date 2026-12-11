/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema, type TypeOf } from '@kbn/config-schema';
import type { CoreSetup, ElasticsearchClient, KibanaRequest, Logger } from '@kbn/core/server';
import { isResponseError } from '@kbn/es-errors';
import { TaskCost, TaskPriority } from '@kbn/task-manager-plugin/server';
import type {
  TaskManagerSetupContract,
  TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import {
  SESSIONS_RETENTION_INTERVAL,
  SESSIONS_RETENTION_TASK_ID,
  SESSIONS_RETENTION_TASK_TYPE,
  type SessionsRetention,
  type SessionsSettings,
} from '../../../common/sessions';
import { describeError } from '../../lib/helpers/errors';
import { dropSessionsIndices } from './sessions_index';
import { SESSIONS_PLATFORMS, type SessionsPlatform } from './sessions_platforms';
import { getSessionsTask } from './sessions_status';
import { NO_API_KEY_MESSAGE, apiKeyIdOf, type SessionsTaskState } from './sessions_task';

const HOUR_MS = 60 * 60 * 1000;

const stateSchemaV1 = schema.object({
  lastRunAt: schema.maybe(schema.nullable(schema.string())),
  /** When a run last deleted what it could, whether or not it found anything to delete. */
  lastSuccessAt: schema.maybe(schema.nullable(schema.string())),
  lastError: schema.maybe(
    schema.nullable(schema.object({ message: schema.string(), at: schema.string() }))
  ),
  /** True when Elasticsearch rejected the task's API key, so it was invalidated or expired. */
  apiKeyInvalid: schema.maybe(schema.boolean()),
  failedApiKeyId: schema.maybe(schema.nullable(schema.string())),
});

export type SessionsRetentionTaskState = TypeOf<typeof stateSchemaV1>;

/**
 * Whether a platform's summaries have reached the present, so a week the dates call expired holds
 * every summary it ever will. A task still building them may not have reached that week yet, and
 * one of another version is about to rebuild every week it has.
 */
const summariesAreCurrent = (
  task: { enabled?: boolean; state: SessionsTaskState } | undefined,
  { version }: SessionsPlatform
): boolean =>
  !!task &&
  task.enabled !== false &&
  task.state.version === version &&
  task.state.caughtUp === true;

interface RunParams {
  state: SessionsRetentionTaskState;
  /** The task's own API key, or undefined when it has none: Kibana's own user cannot delete these. */
  esClient: ElasticsearchClient | undefined;
  apiKeyId: string | null;
  taskManager: TaskManagerStartContract | undefined;
  signal: AbortSignal;
  logger: Logger;
  now: number;
  retention: SessionsRetention;
}

/**
 * Deletes what every platform has kept long enough, and the weeks an older version left behind.
 * Separate from the task that builds the summaries: the two fail for their own reasons, want
 * their own schedules, and a run that cannot delete says nothing about the summaries, which are
 * built and read as usual.
 *
 * A platform is left alone until its summaries are current, so retention never takes a week the
 * task has yet to fill. Dropping an index costs the same whatever it holds, so nothing here
 * scans documents.
 */
export const runSessionsRetentionTask = async ({
  state,
  esClient,
  apiKeyId,
  taskManager,
  signal,
  logger,
  now,
  retention,
}: RunParams): Promise<{ state: SessionsRetentionTaskState }> => {
  const at = new Date(now).toISOString();
  const failed = (message: string, apiKeyInvalid = false) => {
    if (state.lastError?.message !== message) {
      logger.warn(`Deleting the expired session summaries failed: ${message}`);
    }
    return {
      state: {
        ...state,
        lastRunAt: at,
        lastError: { message, at },
        apiKeyInvalid,
        failedApiKeyId: apiKeyInvalid ? apiKeyId : null,
      },
    };
  };
  if (!esClient) {
    return failed(NO_API_KEY_MESSAGE);
  }
  if (!taskManager) {
    return failed('Task Manager is not available, so the summaries cannot be checked first.');
  }
  try {
    for (const platform of SESSIONS_PLATFORMS) {
      // Kibana is shutting down, or the run took too long. The weeks left are still expired, and
      // the next run drops them: reporting it would tell a deployment retention had failed.
      if (signal.aborted) {
        return { state: { ...state, lastRunAt: at } };
      }
      const task = await getSessionsTask(taskManager, platform);
      if (!summariesAreCurrent(task, platform)) {
        continue;
      }
      const plan = { now, retention, marginMs: platform.rebuildHours * HOUR_MS };
      const dropped = await dropSessionsIndices(esClient, platform, plan, signal);
      // A companion's weeks expire with the sessions they summarize.
      for (const companion of platform.companions) {
        dropped.push(...(await dropSessionsIndices(esClient, companion, plan, signal)));
      }
      if (dropped.length === 0) {
        continue;
      }
      logger.debug(`Dropped ${dropped.join(', ')} of the ${platform.label}.`);
      // The summaries task records how far back its weeks reach, which readers bound their ranges
      // by: running it now moves that bound off the weeks just dropped, rather than at its own
      // interval, which can be an hour.
      try {
        await taskManager.runSoon(platform.taskId);
      } catch (error) {
        logger.debug(
          `Could not run the ${platform.name} sessions task right away: ${describeError(error)}`
        );
      }
    }
  } catch (error) {
    if (signal.aborted) {
      return { state: { ...state, lastRunAt: at } };
    }
    return failed(describeError(error), isResponseError(error) && error.statusCode === 401);
  }
  if (state.lastError) {
    logger.info('Deleting the expired session summaries works again.');
  }
  return {
    state: {
      lastRunAt: at,
      lastSuccessAt: at,
      lastError: null,
      apiKeyInvalid: false,
      failedApiKeyId: null,
    },
  };
};

/**
 * Registers the task that deletes the expired session summaries. It runs with an API key Task
 * Manager granted on behalf of the user who enabled sessions: Kibana's own user may not touch
 * indices outside the ones it owns, which these are not.
 */
export const registerSessionsRetentionTask = ({
  core,
  logger,
  taskManager,
  getSettings,
  getTaskManager,
}: {
  core: CoreSetup;
  logger: Logger;
  taskManager: TaskManagerSetupContract;
  /** The settings saved in the app over kibana.yml's; never fails. */
  getSettings: () => Promise<SessionsSettings>;
  /** Task Manager once Kibana has started, to read the summaries tasks before deleting. */
  getTaskManager: () => TaskManagerStartContract | undefined;
}): void => {
  taskManager.registerTaskDefinitions({
    [SESSIONS_RETENTION_TASK_TYPE]: {
      title: 'Digital Experience session summaries retention',
      description:
        'Deletes the session summaries past the retention period, and the weeks an older version left behind.',
      // Listing the weeks and deleting a few of them; this only stops a run stuck on one of
      // those calls, rather than holding a slot in the pool for the five minutes the default gives.
      timeout: '2m',
      // A handful of requests and the index names they answer with, so an ordinary task. Deferred
      // under load rather than taking a slot from the tasks a reader is waiting on: an hour late
      // is nothing to a week that has already expired.
      cost: TaskCost.Normal,
      priority: TaskPriority.Maintenance,
      stateSchemaByVersion: { 1: { schema: stateSchemaV1, up: (state) => state } },
      createTaskRunner: ({ taskInstance, signal, fakeRequest }) => ({
        run: async () => {
          const [coreStart] = await core.getStartServices();
          const { retention } = await getSettings();
          return runSessionsRetentionTask({
            state: taskInstance.state,
            esClient: fakeRequest
              ? coreStart.elasticsearch.client.asScoped(fakeRequest).asCurrentUser
              : undefined,
            apiKeyId: fakeRequest ? apiKeyIdOf(fakeRequest) : null,
            taskManager: getTaskManager(),
            signal,
            logger,
            now: Date.now(),
            retention,
          });
        },
      }),
    },
  });
};

/**
 * Schedules the retention task when it is missing, leaving one that is there alone, key included.
 * Enabling sessions is what grants its key, and that does not happen again once both platform
 * tasks are healthy, so a deployment that set sessions up before this task existed has none: the
 * settings route calls this before turning retention on, or nothing would ever delete.
 */
export const ensureSessionsRetentionTask = async ({
  taskManager,
  request,
}: {
  taskManager: TaskManagerStartContract;
  request: KibanaRequest;
}): Promise<void> => {
  if (await getSessionsTask(taskManager, { taskId: SESSIONS_RETENTION_TASK_ID })) {
    return;
  }
  await scheduleSessionsRetentionTask({ taskManager, request });
};

/** Schedules the retention task, with an API key granted on behalf of the requesting user. */
export const scheduleSessionsRetentionTask = async ({
  taskManager,
  request,
}: {
  taskManager: TaskManagerStartContract;
  request: KibanaRequest;
}): Promise<void> => {
  await taskManager.ensureScheduled(
    {
      id: SESSIONS_RETENTION_TASK_ID,
      taskType: SESSIONS_RETENTION_TASK_TYPE,
      schedule: { interval: SESSIONS_RETENTION_INTERVAL },
      params: {},
      state: {},
    },
    // Also while it runs: Task Manager otherwise skips a running task, keeping the old key.
    { request, regenerateApiKey: true, includeRunningTasks: true }
  );
};
