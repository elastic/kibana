/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IUiSettingsClient } from '@kbn/core/server';
import { WORKFLOWS_EXECUTION_TREE_ENABLED_SETTING_ID } from '@kbn/workflows/common/constants';
import type { RouteDependencies } from '../types';
import { INTERNAL_API_VERSION } from '../utils/route_constants';
import { handleRouteError } from '../utils/route_error_handlers';
import {
  assertCanReadManagedWorkflowExecution,
  canReadManagedWorkflowExecutions,
  WORKFLOW_EXECUTION_READ_WITH_MANAGED_SECURITY,
} from '../utils/route_security';
import { executionIdParamSchema } from '../utils/schemas';
import { withAvailabilityCheck } from '../utils/with_availability_check';

const isExecutionTreeEnabled = (uiSettings: { globalClient: IUiSettingsClient }) =>
  uiSettings.globalClient.get<boolean>(WORKFLOWS_EXECUTION_TREE_ENABLED_SETTING_ID);

export function registerGetExecutionTreeRoutes({ router, api, spaces }: RouteDependencies) {
  router.versioned
    .get({
      path: '/internal/workflows/executions/{executionId}/tree',
      access: 'internal',
      security: WORKFLOW_EXECUTION_READ_WITH_MANAGED_SECURITY,
      summary: 'Get execution tree',
      description:
        'Retrieve every run connected to an execution through sub-workflow steps, from the top-level run down, without their steps.',
    })
    .addVersion(
      {
        version: INTERNAL_API_VERSION,
        validate: { request: { params: executionIdParamSchema } },
      },
      withAvailabilityCheck(async (context, request, response) => {
        try {
          const { uiSettings } = await context.core;
          if (!(await isExecutionTreeEnabled(uiSettings))) {
            return response.notFound();
          }
          const { executionId } = request.params;
          const spaceId = spaces.getSpaceId(request);
          const workflowExecution = await api.getWorkflowExecution(executionId, spaceId, {
            request,
            omitStepExecutions: true,
          });
          if (!workflowExecution) {
            return response.notFound();
          }
          assertCanReadManagedWorkflowExecution(request, workflowExecution);
          const tree = await api.getWorkflowExecutionTree(executionId, spaceId, {
            includeManaged: canReadManagedWorkflowExecutions(request),
            request,
          });
          return response.ok({ body: tree });
        } catch (error) {
          return handleRouteError(response, error);
        }
      })
    );

  router.versioned
    .get({
      path: '/internal/workflows/executions/{executionId}/tree/_check',
      access: 'internal',
      security: WORKFLOW_EXECUTION_READ_WITH_MANAGED_SECURITY,
      summary: 'Check whether an execution has a tree',
      description:
        'Return whether an execution has a parent or child executions that its execution tree can show.',
    })
    .addVersion(
      {
        version: INTERNAL_API_VERSION,
        validate: { request: { params: executionIdParamSchema } },
      },
      withAvailabilityCheck(async (context, request, response) => {
        try {
          const { uiSettings } = await context.core;
          if (!(await isExecutionTreeEnabled(uiSettings))) {
            return response.notFound();
          }
          const { executionId } = request.params;
          const spaceId = spaces.getSpaceId(request);
          const workflowExecution = await api.getWorkflowExecution(executionId, spaceId, {
            request,
            omitStepExecutions: true,
          });
          if (!workflowExecution) {
            return response.notFound();
          }
          assertCanReadManagedWorkflowExecution(request, workflowExecution);
          const hasRelatives = await api.hasWorkflowExecutionRelatives(
            executionId,
            spaceId,
            request
          );
          return response.ok({ body: { hasRelatives } });
        } catch (error) {
          return handleRouteError(response, error);
        }
      })
    );
}
