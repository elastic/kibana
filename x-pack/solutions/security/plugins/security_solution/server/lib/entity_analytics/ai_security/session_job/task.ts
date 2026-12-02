/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart, Logger } from '@kbn/core/server';
import type {
  ConcreteTaskInstance,
  TaskManagerSetupContract,
  TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import { runAiAgentSessionJob } from './run_session_job';
import { getSpacesWithAiAgentSessions } from './setting';

export const AI_AGENT_SESSION_TASK_TYPE = 'security:ai_agent_session_summaries';
const TASK_ID = `${AI_AGENT_SESSION_TASK_TYPE}:1.0.0`;
const INTERVAL = '10m';
const TIMEOUT = '10m';

/** When each space's last complete run began, in milliseconds. */
interface TaskState {
  readonly lastRunAtBySpace: Record<string, number>;
}

const readState = (state: ConcreteTaskInstance['state']): TaskState => ({
  lastRunAtBySpace:
    typeof state?.lastRunAtBySpace === 'object' && state.lastRunAtBySpace !== null
      ? (state.lastRunAtBySpace as Record<string, number>)
      : {},
});

/**
 * One Task Manager task owned by Security Solution, with no Entity Store behind it. Each run finds the
 * spaces whose advanced setting has the session job on and runs the job for each, one after another.
 * A space that turns the setting off is left alone, and its sessions stay until retention removes them.
 */
export const registerAiAgentSessionTask = ({
  taskManager,
  getStartServices,
  kibanaVersion,
  logger,
}: {
  taskManager: TaskManagerSetupContract | undefined;
  getStartServices: () => Promise<[CoreStart, ...unknown[]]>;
  kibanaVersion: string;
  logger: Logger;
}): void => {
  if (!taskManager) {
    logger.info(
      '[ai_agent_session] Task Manager is unavailable; the session job is not registered'
    );
    return;
  }
  taskManager.registerTaskDefinitions({
    [AI_AGENT_SESSION_TASK_TYPE]: {
      title: 'AI agent session summaries',
      timeout: TIMEOUT,
      createTaskRunner: ({ taskInstance }) => {
        const controller = new AbortController();
        return {
          run: async () => {
            const [coreStart] = await getStartServices();
            const spaces = await getSpacesWithAiAgentSessions({
              repository: coreStart.savedObjects.createInternalRepository(),
              kibanaVersion,
            });
            const state = readState(taskInstance.state);
            const lastRunAtBySpace: Record<string, number> = {};
            for (const namespace of spaces) {
              if (controller.signal.aborted) break;
              try {
                const result = await runAiAgentSessionJob({
                  esClient: coreStart.elasticsearch.client.asInternalUser,
                  namespace,
                  logger,
                  signal: controller.signal,
                  lastRunAt: state.lastRunAtBySpace[namespace],
                });
                lastRunAtBySpace[namespace] =
                  result?.lastRunAt ?? state.lastRunAtBySpace[namespace];
              } catch (error) {
                // One space failing keeps its last run time, so the next run reads from there.
                logger.error(`[ai_agent_session] Run failed for space ${namespace}: ${error}`);
                if (state.lastRunAtBySpace[namespace] !== undefined) {
                  lastRunAtBySpace[namespace] = state.lastRunAtBySpace[namespace];
                }
              }
            }
            return { state: { lastRunAtBySpace } };
          },
          cancel: async () => controller.abort(),
        };
      },
    },
  });
};

/** Schedules the task once. A second call with the same ID changes nothing. */
export const scheduleAiAgentSessionTask = async ({
  taskManager,
  logger,
}: {
  taskManager: TaskManagerStartContract;
  logger: Logger;
}): Promise<void> => {
  try {
    await taskManager.ensureScheduled({
      id: TASK_ID,
      taskType: AI_AGENT_SESSION_TASK_TYPE,
      schedule: { interval: INTERVAL },
      scope: ['securitySolution'],
      params: {},
      state: { lastRunAtBySpace: {} },
    });
  } catch (error) {
    logger.error(`[ai_agent_session] Couldn't schedule the session job: ${error}`);
  }
};
