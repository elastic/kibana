/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import path from 'path';
import { schema } from '@kbn/config-schema';
import { WORKFLOW_QUOTAS_PATH } from '../../../../common/lib/api_constants';
import type { RouteDependencies } from '../types';
import {
  API_VERSION,
  AVAILABILITY,
  MAX_WORKFLOW_ENTITY_ID_LENGTH,
  OAS_TAG,
} from '../utils/route_constants';
import { handleRouteError } from '../utils/route_error_handlers';
import {
  assertCanReadManagedWorkflow,
  hasWorkflowReadPrivilege,
  WORKFLOW_READ_WITH_MANAGED_SECURITY,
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
      access: 'public',
      security: WORKFLOW_READ_WITH_MANAGED_SECURITY,
      summary: 'Get workflow trigger quota usage',
      description:
        'Get current trigger quota usage by workflow ID for up to 100 workflows. Triggers that share a quota key have one usage count. The response omits missing workflows and workflows excluded by access control. Managed workflows require managed workflow read access.',
      options: { tags: [OAS_TAG], availability: AVAILABILITY },
    })
    .addVersion(
      {
        version: API_VERSION,
        options: {
          oasOperationObject: () =>
            path.join(__dirname, '../examples/get_trigger_quota_usage.yaml'),
        },
        validate: { request: { body: triggerQuotaUsageRequest } },
      },
      withAvailabilityCheck(async (context, request, response) => {
        try {
          if (!hasWorkflowReadPrivilege(request)) {
            return response.forbidden();
          }
          const { spaceId } = request;
          const { ids } = request.body;
          const workflows = await api.getWorkflowsByIds(ids, spaceId, request);
          workflows.forEach((workflow) => assertCanReadManagedWorkflow(request, workflow));
          const engine = await workflowsService.getWorkflowsExecutionEngine();
          const usage = await engine.getTriggerQuotaUsage(workflows, spaceId);
          audit.logWorkflowMget(request, {
            requestedCount: ids.length,
            returnedCount: workflows.length,
          });
          return response.ok({ body: usage });
        } catch (error) {
          audit.logWorkflowMget(request, { error });
          return handleRouteError(response, error);
        }
      })
    );
}
