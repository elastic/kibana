/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import path from 'path';
import { schema } from '@kbn/config-schema';
import { preprocessTriggerInputs } from './utils/preprocess_trigger_inputs';
import type { RouteDependencies } from '../types';
import { API_VERSION, AVAILABILITY, OAS_TAG } from '../utils/route_constants';
import { handleRouteError } from '../utils/route_error_handlers';
import { WORKFLOW_EXECUTE_SECURITY } from '../utils/route_security';
import { withAvailabilityCheck } from '../utils/with_availability_check';

export function registerTestWorkflowRoute(deps: RouteDependencies) {
  const { router, api, logger, spaces, audit } = deps;
  router.versioned
    .post({
      path: '/api/workflows/test',
      access: 'public',
      security: WORKFLOW_EXECUTE_SECURITY,
      summary: 'Test a workflow',
      description:
        'Execute a workflow in test mode without requiring it to be saved or enabled. Provide either a workflow ID to test a saved workflow, a YAML definition to test an unsaved draft, or both to test a modified version of an existing workflow.',
      options: {
        tags: [OAS_TAG],
        availability: AVAILABILITY,
      },
    })
    .addVersion(
      {
        version: API_VERSION,
        options: {
          oasOperationObject: () => path.join(__dirname, '../examples/test_workflow.yaml'),
        },
        validate: {
          request: {
            body: schema.object({
              workflowId: schema.maybe(
                schema.string({ meta: { description: 'ID of an existing workflow to test.' } })
              ),
              workflowYaml: schema.maybe(
                schema.string({ meta: { description: 'YAML definition to test.' } })
              ),
              inputs: schema.recordOf(schema.string(), schema.any(), {
                meta: { description: 'Key-value inputs for the test execution.' },
              }),
              debug: schema.maybe(
                schema.object(
                  {
                    enabled: schema.boolean({
                      meta: {
                        description:
                          'When `true`, steps with a `mock` return the mocked output or error instead of running, and execution pauses at breakpoints. When `false`, mocks and breakpoints are ignored and steps run normally, including calls to connectors and external services.',
                      },
                    }),
                    breakpoints: schema.maybe(
                      schema.arrayOf(schema.boundedString({ minLength: 1, maxLength: 512 }), {
                        maxSize: 200,
                        meta: {
                          description:
                            "Names of the steps to pause at, before each step runs. To continue, use the resume execution API. Names that don't match a step are ignored. Flow-control steps such as `if` and `foreach`, and steps in parallel branches, don't pause.",
                        },
                      })
                    ),
                  },
                  {
                    meta: {
                      description:
                        'Debug options for the test run: step mocks and breakpoints. Debugging a saved workflow requires permission to edit it. Debugging a workflow that runs as a service account (`settings.run_as`) also requires the `manage_security` cluster privilege.',
                      availability: { since: '9.7.0', stability: 'tech_preview' },
                    },
                  }
                )
              ),
            }),
          },
        },
      },
      withAvailabilityCheck(async (context, request, response) => {
        try {
          const { workflowId, workflowYaml, inputs: rawInputs, debug } = request.body;

          if (!workflowId && !workflowYaml) {
            return response.badRequest({
              body: {
                message: "Either 'workflowId' or 'workflowYaml' or both must be provided",
              },
            });
          }

          const spaceId = spaces.getSpaceId(request);

          // Safe to call unconditionally: each preprocessing step no-ops for trigger types it
          // does not handle, and for selections that are already expanded.
          const inputs = await preprocessTriggerInputs(rawInputs, context, spaceId, logger);

          const workflowExecutionId = await api.testWorkflow({
            workflowId,
            workflowYaml,
            inputs,
            debug,
            spaceId,
            request,
          });

          audit.logWorkflowTest(request, {
            workflowExecutionId,
            workflowId,
          });

          return response.ok({ body: { workflowExecutionId } });
        } catch (error) {
          audit.logWorkflowTest(request, {
            workflowExecutionId: '',
            workflowId: request.body.workflowId,
            error,
          });
          return handleRouteError(response, error, {
            logger,
            logContext: {
              route: 'POST /api/workflows/test',
              workflowId: request.body.workflowId,
              spaceId: spaces.getSpaceId(request),
            },
          });
        }
      })
    );
}
