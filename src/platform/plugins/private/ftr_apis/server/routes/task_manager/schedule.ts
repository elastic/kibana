/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { schema } from '@kbn/config-schema';
import type {
  IRouter,
  KibanaRequest,
  KibanaResponseFactory,
  RequestHandlerContext,
} from '@kbn/core/server';
import type { IntervalSchedule, RruleSchedule } from '@kbn/response-ops-scheduling-types';
import type { TaskManagerStartContract } from '@kbn/task-manager-plugin/server';
import { TaskCost } from '@kbn/task-manager-plugin/server';

export const taskToScheduleSchema = schema.object({
  taskType: schema.string({ minLength: 1, maxLength: 200 }),
  id: schema.maybe(schema.string({ maxLength: 200 })),
  enabled: schema.boolean({ defaultValue: true }),
  params: schema.recordOf(schema.string(), schema.any(), { defaultValue: {} }),
  state: schema.recordOf(schema.string(), schema.any(), { defaultValue: {} }),
  scope: schema.maybe(
    schema.arrayOf(schema.string({ minLength: 1, maxLength: 200 }), { maxSize: 10 })
  ),
  schedule: schema.maybe(
    schema.oneOf([
      schema.object({
        interval: schema.string(),
      }),
      schema.object({
        rrule: schema.object({
          dtstart: schema.maybe(schema.string()),
          freq: schema.number({ min: 0, max: 3 }),
          interval: schema.number({ min: 1 }),
          tzid: schema.string({ defaultValue: 'UTC' }),
          byhour: schema.maybe(schema.arrayOf(schema.number({ min: 0, max: 23 }), { maxSize: 24 })),
          byminute: schema.maybe(
            schema.arrayOf(schema.number({ min: 0, max: 59 }), { maxSize: 60 })
          ),
          byweekday: schema.maybe(
            schema.arrayOf(schema.number({ min: 1, max: 7 }), { maxSize: 7 })
          ),
          bymonthday: schema.maybe(
            schema.arrayOf(schema.number({ min: 1, max: 31 }), { maxSize: 31 })
          ),
        }),
      }),
    ])
  ),
  timeoutOverride: schema.maybe(schema.string({ maxLength: 50 })),
  cost: schema.maybe(
    schema.number({
      validate: (value) => (value in TaskCost ? undefined : `Invalid cost "${value}"`),
    })
  ),
});

export interface TaskToSchedule {
  taskType: string;
  id?: string;
  enabled?: boolean;
  params: Record<string, unknown>;
  state: Record<string, unknown>;
  scope?: string[];
  schedule?: IntervalSchedule | RruleSchedule;
  timeoutOverride?: string;
  cost?: TaskCost;
}

const scheduleBodySchema = schema.object({
  // Not in `taskToScheduleSchema`: `bulk_schedule` would pass `runAt` through as a string.
  task: taskToScheduleSchema.extends({
    /** ISO date string. */
    runAt: schema.maybe(
      schema.string({
        maxLength: 100,
        validate: (value) =>
          Number.isNaN(Date.parse(value)) ? 'must be an ISO 8601 date string' : undefined,
      })
    ),
  }),
  /**
   * When true, Task Manager schedules without the HTTP request, so no API keys are granted from the caller.
   * Intended for FTR/Scout only (this route is behind `ftrApis`). Omitted or false preserves existing callers' body shape.
   */
  skipRequestForScheduling: schema.maybe(schema.boolean()),
  /**
   * When true with a normal schedule (request present), grant only the Elasticsearch API key (no UIAM).
   * FTR/Scout only (`ftrApis`).
   */
  onEsKey: schema.maybe(schema.boolean()),
  /**
   * When true, use `ensureScheduled` instead of `schedule`, so the call is idempotent for a task id
   * that already exists. Requires `task.id`. FTR/Scout only (`ftrApis`).
   */
  ensureScheduled: schema.maybe(schema.boolean()),
  /**
   * When true, a request authenticated with an API key is copied into a key Task Manager owns,
   * instead of being persisted as the caller's own. FTR/Scout only (`ftrApis`).
   */
  cloneApiKey: schema.maybe(schema.boolean()),
});

export const registerTaskManagerScheduleRoute = (
  router: IRouter,
  getStartContract: () => TaskManagerStartContract | undefined
) => {
  router.post(
    {
      path: '/internal/task_manager/schedule',
      security: {
        authz: {
          requiredPrivileges: ['ftrApis'],
        },
      },
      validate: {
        body: scheduleBodySchema,
      },
    },
    async (_context: RequestHandlerContext, req: KibanaRequest, res: KibanaResponseFactory) => {
      const startContract = getStartContract();
      if (!startContract) {
        return res.customError({
          statusCode: 503,
          body: { message: 'Task Manager has not started yet' },
        });
      }

      const { task, skipRequestForScheduling, onEsKey, ensureScheduled, cloneApiKey } =
        req.body as {
          task: TaskToSchedule & { runAt?: string };
          skipRequestForScheduling?: boolean;
          onEsKey?: boolean;
          ensureScheduled?: boolean;
          cloneApiKey?: boolean;
        };

      const { runAt, ...taskFields } = task;
      const taskInstance = {
        ...taskFields,
        ...(runAt ? { runAt: new Date(runAt) } : {}),
      };

      const options = {
        ...(skipRequestForScheduling === true ? {} : { request: req }),
        ...(onEsKey === true ? { onEsKey: true } : {}),
        ...(cloneApiKey === true ? { cloneApiKey: true } : {}),
      };

      if (ensureScheduled === true) {
        const { id } = taskInstance;
        if (!id) {
          return res.badRequest({ body: { message: 'ensureScheduled requires task.id' } });
        }

        return res.ok({
          body: await startContract.ensureScheduled({ ...taskInstance, id }, options),
        });
      }

      const taskResult =
        skipRequestForScheduling === true
          ? await startContract.schedule(taskInstance)
          : await startContract.schedule(taskInstance, options);

      return res.ok({ body: taskResult });
    }
  );
};
