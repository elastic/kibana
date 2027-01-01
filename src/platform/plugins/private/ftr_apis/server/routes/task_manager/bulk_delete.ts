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
import type { TaskManagerStartContract } from '@kbn/task-manager-plugin/server';

const bulkDeleteBodySchema = schema.object({
  taskIds: schema.arrayOf(schema.string({ minLength: 1, maxLength: 200 }), {
    minSize: 1,
    maxSize: 100,
  }),
});

/**
 * FTR/Scout-only wrapper around Task Manager `bulkRemove` (behind `ftrApis`), which queues the API
 * keys of all the removed tasks for invalidation in one call.
 */
export const registerTaskManagerBulkDeleteRoute = (
  router: IRouter,
  getStartContract: () => TaskManagerStartContract | undefined
) => {
  router.post(
    {
      path: '/internal/task_manager/tasks/_bulk_delete',
      security: {
        authz: {
          requiredPrivileges: ['ftrApis'],
        },
      },
      validate: {
        body: bulkDeleteBodySchema,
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

      const { taskIds } = req.body as { taskIds: string[] };

      return res.ok({ body: await startContract.bulkRemove(taskIds) });
    }
  );
};
