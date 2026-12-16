/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { KibanaRequest } from '@kbn/core/server';
import type { ConversationPublicClient } from '@kbn/agent-builder-server';
import { toWorkflowExecutionEngineModel } from '@kbn/workflows';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import { INVESTIGATION_TEMPLATE_ID } from '../../../common/escalations/constants';
import type { RetryInvestigationResponse } from '../../../common/investigations/retry';
import { WrongTemplateError } from '../../assignments/assignments_service';
import type { InProgressResolver } from './in_progress';

const RETRY_TRIGGER = 'investigation_retry';

export interface InvestigationRetryServiceDeps {
  getConversationClient: (request: KibanaRequest) => Promise<ConversationPublicClient>;
  getWorkflowsManagement: () => WorkflowsServerPluginSetup['management'] | undefined;
  getSpaceId: (request: KibanaRequest) => string;
  inProgress: Pick<InProgressResolver, 'findRunStatuses'>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Runs a failed or incomplete investigation again: the workflow of its latest run, with the inputs
 * that run was started with, as the caller. The new execution is recorded on the investigation,
 * so it reads as in progress until that run ends.
 */
export class InvestigationRetryService {
  constructor(private readonly deps: InvestigationRetryServiceDeps) {}

  async retry(request: KibanaRequest, id: string): Promise<RetryInvestigationResponse> {
    const management = this.deps.getWorkflowsManagement();
    if (!management) {
      throw Boom.serverUnavailable('Workflows are not available, so the run cannot be retried');
    }

    const client = await this.deps.getConversationClient(request);
    const conversation = await client.get(id);
    if (conversation.template_id !== INVESTIGATION_TEMPLATE_ID) {
      throw new WrongTemplateError(id, INVESTIGATION_TEMPLATE_ID);
    }

    const spaceId = this.deps.getSpaceId(request);
    const runStatuses = await this.deps.inProgress.findRunStatuses(request, spaceId, [
      conversation,
    ]);
    if (!runStatuses.has(id)) {
      throw Boom.conflict('Only a failed or incomplete investigation can be retried');
    }

    const executionIds = conversation.metadata?.workflow_execution_ids;
    const latestExecutionId = Array.isArray(executionIds) ? executionIds.at(-1) : undefined;
    if (!latestExecutionId) {
      throw Boom.conflict('The investigation has no run to retry');
    }

    const execution = await management.getWorkflowExecution(latestExecutionId, spaceId, {
      includeInput: true,
      omitStepExecutions: true,
      request,
    });
    if (!execution?.workflowId) {
      throw Boom.conflict('The run to retry can no longer be read');
    }

    const workflow = await management.getWorkflow(execution.workflowId, spaceId, request);
    if (!workflow) {
      throw Boom.conflict('The workflow that ran the investigation no longer exists');
    }
    if (!workflow.enabled || !workflow.valid) {
      throw Boom.conflict('The workflow that ran the investigation is disabled or invalid');
    }

    const { event, inputs, metadata } = execution.context ?? {};
    const workflowExecutionId = await management.runWorkflow(
      toWorkflowExecutionEngineModel(workflow),
      spaceId,
      { ...(isRecord(inputs) ? inputs : {}), event },
      request,
      RETRY_TRIGGER,
      isRecord(metadata) ? metadata : undefined
    );

    // The workflow records its own execution as a step; this covers one that does not.
    if (!Array.isArray(executionIds) || !executionIds.includes(workflowExecutionId)) {
      await client.patchMetadata(
        id,
        {
          workflow_execution_ids: [
            ...(Array.isArray(executionIds) ? executionIds : []),
            workflowExecutionId,
          ],
        },
        { access: 'converse' }
      );
    }

    return { conversation_id: id, workflow_execution_id: workflowExecutionId };
  }
}
