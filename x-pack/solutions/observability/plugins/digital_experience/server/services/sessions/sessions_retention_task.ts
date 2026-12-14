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
import {
  NO_API_KEY_MESSAGE,
  apiKeyIdOf,
  setUpSessionsTask,
  type SessionsTaskDefinition,
  type SessionsTaskState,
} from './sessions_task';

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
  /**
   * True when the key works but lacks a privilege a family of indices needs, as one granted before
   * that family existed: setting sessions up again gives the task a key that has it.
   */
  keyLacksPrivileges: schema.maybe(schema.boolean()),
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
  { version }: Pick<SessionsPlatform, 'version'>
): boolean =>
  !!task &&
  task.enabled !== false &&
  task.state.version === version &&
  task.state.caughtUp === true;

/** Runs a summaries task soon, so it records the weeks left; failing that, its interval does. */
const runSoonQuietly = async (
  taskManager: TaskManagerStartContract,
  { name, taskId }: Pick<SessionsPlatform, 'name' | 'taskId'>,
  logger: Logger
): Promise<void> => {
  try {
    await taskManager.runSoon(taskId);
  } catch (error) {
    logger.debug(`Could not run the ${name} sessions task right away: ${describeError(error)}`);
  }
};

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
  const failed = (message: string, { apiKeyInvalid = false, keyLacksPrivileges = false } = {}) => {
    if (state.lastError?.message !== message) {
      logger.warn(`Deleting the expired session summaries failed: ${message}`);
    }
    return {
      state: {
        ...state,
        lastRunAt: at,
        lastError: { message, at },
        apiKeyInvalid,
        keyLacksPrivileges,
        failedApiKeyId: apiKeyInvalid || keyLacksPrivileges ? apiKeyId : null,
      },
    };
  };
  if (!esClient) {
    return failed(NO_API_KEY_MESSAGE);
  }
  if (!taskManager) {
    return failed('Task Manager is not available, so the summaries cannot be checked first.');
  }
  // Narrowed for the callbacks below.
  const client: ElasticsearchClient = esClient;
  const tasks: TaskManagerStartContract = taskManager;
  // Each family of indices on its own: one that can't be listed or dropped leaves the others'
  // expired weeks to be dropped all the same, and is reported once every family had its turn.
  const failures: Array<{ label: string; error: unknown }> = [];
  const family = async (label: string, drop: () => Promise<void>): Promise<void> => {
    try {
      await drop();
    } catch (error) {
      failures.push({ label, error });
    }
  };
  for (const platform of SESSIONS_PLATFORMS) {
    // Rollups expire on their own once their task is current, past the late events' horizon.
    for (const rollups of platform.rollups) {
      // Kibana is shutting down, or the run took too long. The weeks left are still expired, and
      // the next run drops them: reporting it would tell a deployment retention had failed.
      if (signal.aborted) {
        return { state: { ...state, lastRunAt: at } };
      }
      await family(rollups.label, async () => {
        if (!summariesAreCurrent(await getSessionsTask(tasks, rollups), rollups)) {
          return;
        }
        const plan = { now, retention, marginMs: rollups.rebuildHours * HOUR_MS };
        const dropped = await dropSessionsIndices(client, rollups, plan, signal);
        if (dropped.length > 0) {
          logger.debug(`Dropped ${dropped.join(', ')} of the ${rollups.label}.`);
          await runSoonQuietly(tasks, rollups, logger);
        }
      });
    }
    if (signal.aborted) {
      return { state: { ...state, lastRunAt: at } };
    }
    let current = false;
    await family(platform.label, async () => {
      current = summariesAreCurrent(await getSessionsTask(tasks, platform), platform);
    });
    if (!current) {
      continue;
    }
    const plan = { now, retention, marginMs: platform.rebuildHours * HOUR_MS };
    // The sessions and each companion, whose weeks expire with the sessions they summarize, as
    // families of their own: one that can't be listed or dropped doesn't hold the others back.
    const dropped: string[] = [];
    for (const index of [platform, ...platform.companions]) {
      if (signal.aborted) {
        return { state: { ...state, lastRunAt: at } };
      }
      await family(
        index === platform ? platform.label : `${platform.label} (${index.name})`,
        async () => {
          dropped.push(...(await dropSessionsIndices(client, index, plan, signal)));
        }
      );
    }
    if (dropped.length > 0) {
      logger.debug(`Dropped ${dropped.join(', ')} of the ${platform.label}.`);
      // The summaries task records how far back its weeks reach, which readers bound their ranges
      // by: running it now moves that bound off the weeks just dropped, rather than at its own
      // interval, which can be an hour.
      await runSoonQuietly(tasks, platform, logger);
    }
  }
  if (signal.aborted) {
    return { state: { ...state, lastRunAt: at } };
  }
  if (failures.length > 0) {
    const statusOf = ({ error }: { error: unknown }) =>
      isResponseError(error) ? error.statusCode : undefined;
    return failed(
      failures.map(({ label, error }) => `${label}: ${describeError(error)}`).join('; '),
      {
        apiKeyInvalid: failures.some((failure) => statusOf(failure) === 401),
        keyLacksPrivileges: failures.some((failure) => statusOf(failure) === 403),
      }
    );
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
      keyLacksPrivileges: false,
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

/** The retention task, as setting sessions up schedules it. */
export const SESSIONS_RETENTION_TASK_DEFINITION: SessionsTaskDefinition = {
  id: SESSIONS_RETENTION_TASK_ID,
  taskType: SESSIONS_RETENTION_TASK_TYPE,
  interval: SESSIONS_RETENTION_INTERVAL,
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
  await setUpSessionsTask({
    taskManager,
    request,
    definition: SESSIONS_RETENTION_TASK_DEFINITION,
    rotate: false,
  });
};
