/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart, KibanaRequest, Logger } from '@kbn/core/server';
import type {
  TaskManagerSetupContract,
  TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import { runAiAgentSessionJob } from './run_session_job';
import { isSessionStoreOn } from './setting';

export const AI_AGENT_SESSION_TASK_TYPE = 'security:ai_agent_session_summaries';
const INTERVAL = '10m';
const TIMEOUT = '10m';

const getTaskId = (namespace: string): string => `${AI_AGENT_SESSION_TASK_TYPE}:${namespace}:1.0.0`;

/**
 * One Task Manager task per space, owned by Security Solution, with no Entity Store behind it. It
 * runs as the user who scheduled it, through the API key Task Manager keeps for the task, because
 * the internal user (`kibana_system`) can read neither the vendors' telemetry streams nor create the
 * session index. A run does nothing while the space's advanced setting is off.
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
      createTaskRunner: ({ taskInstance, fakeRequest }) => {
        const controller = new AbortController();
        return {
          run: async () => {
            const namespace = taskInstance.params?.namespace as string | undefined;
            const state = taskInstance.state ?? {};
            if (!namespace || !fakeRequest) {
              logger.warn(
                '[ai_agent_session] The task has no space or no API key, so it did nothing'
              );
              return { state };
            }
            const [coreStart] = await getStartServices();
            const enabled = await isSessionStoreOn({
              repository: coreStart.savedObjects.createInternalRepository(),
              namespace,
              kibanaVersion,
              logger,
            });
            if (!enabled) return { state };
            try {
              const result = await runAiAgentSessionJob({
                esClient: coreStart.elasticsearch.client.asScoped(fakeRequest).asCurrentUser,
                namespace,
                logger,
                signal: controller.signal,
                lastRunAt: typeof state.lastRunAt === 'number' ? state.lastRunAt : undefined,
              });
              return { state: { lastRunAt: result?.lastRunAt ?? state.lastRunAt } };
            } catch (error) {
              // A failed run keeps its last run time, so the next one reads from there.
              logger.error(`[ai_agent_session] Run failed for space ${namespace}: ${error}`);
              return { state };
            }
          },
          cancel: async () => controller.abort(),
        };
      },
    },
  });
};

/**
 * Keeps the space's task scheduled, as the user whose request this is. A second call for the same
 * space changes nothing but the API key, which becomes this user's.
 */
export const ensureAiAgentSessionTaskScheduled = async ({
  taskManager,
  namespace,
  request,
}: {
  taskManager: TaskManagerStartContract;
  namespace: string;
  request: KibanaRequest;
}): Promise<void> => {
  await taskManager.ensureScheduled(
    {
      id: getTaskId(namespace),
      taskType: AI_AGENT_SESSION_TASK_TYPE,
      schedule: { interval: INTERVAL },
      scope: ['securitySolution'],
      params: { namespace },
      state: {},
    },
    { request }
  );
};
