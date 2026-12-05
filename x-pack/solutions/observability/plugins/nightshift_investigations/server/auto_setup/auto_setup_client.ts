/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/server';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import type { WorkflowExecutionDto } from '@kbn/workflows';
import { NIGHTSHIFT_AUTO_SETUP_WORKFLOW_ID } from '@kbn/workflows/managed';
import {
  autoSetupOutputSchema,
  type AutoSetupExecution,
  type AutoSetupStatus,
  type GetAutoSetupResponse,
  type StartAutoSetupResponse,
} from '../../common/auto_setup';
import { OnboardingUnavailableError } from '../onboarding/errors';
import {
  getAutoSetupUnusableSuggestionsMessage,
  getAutoSetupWorkflowNotInstalledMessage,
  getWorkflowsUnavailableMessage,
} from '../routes/error_messages';

export interface AutoSetupClientDeps {
  workflowsManagement?: WorkflowsServerPluginSetup;
  spaces?: SpacesPluginStart;
}

export interface AutoSetupClient {
  get: (request: KibanaRequest, executionId?: string) => Promise<GetAutoSetupResponse>;
  start: (request: KibanaRequest, existing: string) => Promise<StartAutoSetupResponse>;
}

const IN_PROGRESS_STATUSES = new Set([
  'pending',
  'waiting',
  'waiting_for_input',
  'waiting_for_child',
  'running',
  'queued',
]);

const toStatus = (status: string): AutoSetupStatus => {
  if (IN_PROGRESS_STATUSES.has(status)) return 'running';
  return status === 'completed' ? 'succeeded' : 'failed';
};

const toExecutionResponse = (execution: WorkflowExecutionDto): AutoSetupExecution => {
  const status = toStatus(execution.status);
  const parsed = autoSetupOutputSchema.safeParse(execution.context?.output);
  const unusable = status === 'succeeded' && (!parsed.success || parsed.data.sampled.length === 0);
  return {
    execution_id: execution.id,
    status: unusable ? 'failed' : status,
    error: unusable ? getAutoSetupUnusableSuggestionsMessage() : execution.error?.message,
    suggestions: status === 'succeeded' && !unusable && parsed.success ? parsed.data : undefined,
  };
};

export const createAutoSetupClient = ({
  getDeps,
}: {
  getDeps: () => AutoSetupClientDeps;
}): AutoSetupClient => {
  const getSpaceId = (request: KibanaRequest): string =>
    getDeps().spaces?.spacesService.getSpaceId(request) ?? DEFAULT_SPACE_ID;

  const getManagement = () => {
    const { workflowsManagement } = getDeps();
    if (!workflowsManagement) {
      throw new OnboardingUnavailableError(getWorkflowsUnavailableMessage());
    }
    return workflowsManagement.management;
  };

  return {
    get: async (request, executionId) => {
      const management = getManagement();
      const spaceId = getSpaceId(request);
      const { results } = executionId
        ? { results: [{ id: executionId }] }
        : await management.getWorkflowExecutions(
            {
              request,
              workflowId: NIGHTSHIFT_AUTO_SETUP_WORKFLOW_ID,
              sortField: 'createdAt',
              sortOrder: 'desc',
              size: 1,
              omitStepRuns: true,
            },
            spaceId
          );
      const [latest] = results;
      if (!latest) return {};
      const execution = await management.getWorkflowExecution(latest.id, spaceId, {
        includeOutput: true,
        omitStepExecutions: true,
        request,
      });
      const isOurs =
        execution?.workflowId === NIGHTSHIFT_AUTO_SETUP_WORKFLOW_ID ||
        execution?.originManagedWorkflowId === NIGHTSHIFT_AUTO_SETUP_WORKFLOW_ID;
      return execution && isOurs ? { execution: toExecutionResponse(execution) } : {};
    },

    start: async (request, existing) => {
      const management = getManagement();
      const spaceId = getSpaceId(request);
      const workflow = await management.getWorkflow(
        NIGHTSHIFT_AUTO_SETUP_WORKFLOW_ID,
        spaceId,
        request
      );
      if (!workflow?.definition) {
        throw new OnboardingUnavailableError(getAutoSetupWorkflowNotInstalledMessage());
      }
      const executionId = await management.runWorkflow(
        { ...workflow, definition: workflow.definition },
        spaceId,
        { existing },
        request,
        'nightshift-auto-setup'
      );
      return { execution_id: executionId };
    },
  };
};
