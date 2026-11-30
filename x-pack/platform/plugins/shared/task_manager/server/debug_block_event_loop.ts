/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// DO NOT MERGE. Test-only code for the QA run of https://github.com/elastic/kibana/pull/306970:
// a task that blocks the event loop on demand, and a route to schedule it.

import { schema } from '@kbn/config-schema';
import type { IRouter, Logger } from '@kbn/core/server';
import type { TaskManagerStartContract } from '.';
import type { TaskTypeDictionary } from './task_type_dictionary';

export const DEBUG_BLOCK_TASK_TYPE = 'task_manager:debug_block_event_loop';
const MAX_BLOCK_MS = 60_000;

const paramsSchema = schema.object({
  blockMs: schema.number({ min: 1, max: MAX_BLOCK_MS }),
});

/** Registers a task that blocks the event loop for the time given in its params. */
export const registerDebugBlockEventLoopTask = (
  logger: Logger,
  definitions: TaskTypeDictionary
): void => {
  definitions.registerTaskDefinitions({
    [DEBUG_BLOCK_TASK_TYPE]: {
      title: 'Block the event loop (test only)',
      maxAttempts: 1,
      timeout: '5m',
      paramsSchema,
      createTaskRunner: ({ taskInstance }) => ({
        run: async () => {
          const { blockMs } = paramsSchema.validate(taskInstance.params);
          // Block after an await, as a real task does: the execution context reaches the blocking
          // code through the async chain.
          await new Promise((resolve) => setTimeout(resolve, 10));
          const startedAt = Date.now();
          let spins = 0;
          while (Date.now() - startedAt < blockMs) {
            spins++;
          }
          logger.info(
            `debug task ${taskInstance.id} blocked the event loop for ${
              Date.now() - startedAt
            } ms (${spins} spins)`
          );
          return { state: {} };
        },
        cancel: async () => {},
      }),
    },
  });
};

/** Registers a route that schedules one run of the blocking task. */
export const debugBlockEventLoopRoute = ({
  router,
  getTaskManager,
}: {
  router: IRouter;
  getTaskManager: () => Promise<TaskManagerStartContract>;
}): void => {
  router.post(
    {
      path: '/internal/task_manager/_debug_block_event_loop',
      security: {
        authz: {
          enabled: false,
          reason: 'Test-only route for a throwaway QA build; it is never merged.',
        },
      },
      validate: {
        body: schema.object({
          block_ms: schema.number({ min: 1, max: MAX_BLOCK_MS }),
        }),
      },
      options: { access: 'internal' },
    },
    async (_context, req, res) => {
      const taskManager = await getTaskManager();
      const { id } = await taskManager.schedule({
        taskType: DEBUG_BLOCK_TASK_TYPE,
        params: { blockMs: req.body.block_ms },
        state: {},
      });
      return res.ok({ body: { id, block_ms: req.body.block_ms } });
    }
  );
};
