/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import { WORKFLOW_QUOTAS_PATH } from '../../../../common/lib/api_constants';
import type { RouteDependencies } from '../types';
import { INTERNAL_API_VERSION, MAX_WORKFLOW_ENTITY_ID_LENGTH } from '../utils/route_constants';
import { handleRouteError } from '../utils/route_error_handlers';
import {
  assertCanReadManagedWorkflow,
  assertCanReadManagedWorkflowExecution,
  hasWorkflowExecutionReadPrivilege,
  hasWorkflowReadPrivilege,
  WORKFLOW_QUOTA_READ_SECURITY,
} from '../utils/route_security';
import { withAvailabilityCheck } from '../utils/with_availability_check';

export const triggerQuotaUsageRequest = schema.object({
  ids: schema.arrayOf(schema.string({ minLength: 1, maxLength: MAX_WORKFLOW_ENTITY_ID_LENGTH }), {
    minSize: 1,
    maxSize: 100,
    meta: { description: 'IDs of workflows to check in the current space.' },
  }),
});

export function registerGetTriggerQuotaUsageRoute({
  router,
  api,
  workflowsService,
  audit,
}: RouteDependencies) {
  router.versioned
    .post({
      path: WORKFLOW_QUOTAS_PATH,
      access: 'internal',
      security: WORKFLOW_QUOTA_READ_SECURITY,
      summary: 'Get workflow trigger quota usage',
      description:
        'Get current trigger quota usage for up to 100 workflows. Triggers that share a quota key have one usage count. The response omits missing workflows and workflows excluded by object access control. The caller must be able to read workflow definitions and executions. A managed workflow requires both managed read privileges or the entire request fails.',
    })
    .addVersion(
      {
        version: INTERNAL_API_VERSION,
        validate: { request: { body: triggerQuotaUsageRequest } },
      },
      withAvailabilityCheck(async (context, request, response) => {
        const { ids } = request.body;
        const logFailure = () =>
          audit.logWorkflowQuotaRead(request, {
            requestedCount: ids.length,
            returnedCount: 0,
            outcome: 'failure',
          });
        if (!hasWorkflowReadPrivilege(request) || !hasWorkflowExecutionReadPrivilege(request)) {
          logFailure();
          return response.forbidden();
        }
        try {
          const { spaceId } = request;
          const workflows = await api.getWorkflowsByIds(ids, spaceId, request);
          for (const workflow of workflows) {
            assertCanReadManagedWorkflow(request, workflow);
            assertCanReadManagedWorkflowExecution(request, workflow);
          }
          const engine = await workflowsService.getWorkflowsExecutionEngine();
          const usage = await engine.getTriggerQuotaUsage(workflows, spaceId);
          audit.logWorkflowQuotaRead(request, {
            requestedCount: ids.length,
            returnedCount: Object.keys(usage).length,
            outcome: 'success',
          });
          return response.ok({ body: usage });
        } catch (error) {
          logFailure();
          return handleRouteError(response, error);
        }
      })
    );
}
