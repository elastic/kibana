/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import path from 'path';
import { schema } from '@kbn/config-schema';
import type { RouteDependencies } from '../types';
import { API_VERSION, AVAILABILITY, OAS_TAG } from '../utils/route_constants';
import { handleRouteError } from '../utils/route_error_handlers';
import { WORKFLOW_EXECUTION_RESUME_SECURITY } from '../utils/route_security';
import { executionIdParamSchema } from '../utils/schemas';
import { withAvailabilityCheck } from '../utils/with_availability_check';

export function registerResumeExecutionRoute(deps: RouteDependencies) {
  const { router, api, spaces } = deps;
  router.versioned
    .post({
      path: '/api/workflows/executions/{executionId}/resume',
      access: 'public',
      security: WORKFLOW_EXECUTION_RESUME_SECURITY,
      summary: 'Resume a workflow execution',
      description:
        'Resume a paused workflow execution with the provided input. Also continues a debug test run paused at a breakpoint.',
      options: {
        tags: [OAS_TAG],
        availability: AVAILABILITY,
      },
    })
    .addVersion(
      {
        version: API_VERSION,
        options: {
          oasOperationObject: () => path.join(__dirname, '../examples/resume_execution.yaml'),
        },
        validate: {
          request: {
            params: executionIdParamSchema,
            body: schema.object({
              input: schema.recordOf(schema.string(), schema.any(), {
                meta: {
                  description:
                    "Input data to resume the execution with. At a breakpoint, an empty object continues with the step's current input and a non-empty object replaces it. Replacing it requires permission to edit the workflow, and `manage_security` if the workflow runs as a service account (`settings.run_as`).",
                },
              }),
              stepExecutionId: schema.maybe(
                schema.string({
                  minLength: 1,
                  maxLength: 1024,
                  meta: {
                    description:
                      'Step execution ID of the HITL wait or breakpoint pause to claim. When omitted, the server looks up the waiting step.',
                  },
                })
              ),
            }),
          },
        },
      },
      withAvailabilityCheck(async (context, request, response) => {
        try {
          const { executionId } = request.params;
          const { input, stepExecutionId } = request.body;
          const spaceId = spaces.getSpaceId(request);

          await api.resumeWorkflowExecution(executionId, spaceId, input, request, {
            channel: 'kibana_execution_view',
            stepExecutionId,
          });

          return response.ok({
            body: {
              success: true,
              executionId,
              message: 'Workflow resume scheduled',
            },
          });
        } catch (error) {
          return handleRouteError(response, error, { checkNotFound: true });
        }
      })
    );
}
