/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { ExecutionStatus } from '@kbn/workflows';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import { UNSUCCESSFUL_EXECUTION_STATUSES } from '../../client/investigations_client';
import { getBoundInvestigationWorkflowId } from '../../lib/service_account/constants';
import {
  getInvestigationCancelledMessage,
  getInvestigationTimedOutMessage,
} from '../error_messages';

type WorkflowsManagement = WorkflowsServerPluginSetup['management'];

export const EXECUTION_ID_CHUNK_SIZE = 1000;

const getFallbackReason = (status: ExecutionStatus): string | undefined => {
  switch (status) {
    case ExecutionStatus.TIMED_OUT:
      return getInvestigationTimedOutMessage();
    case ExecutionStatus.CANCELLED:
      return getInvestigationCancelledMessage();
    default:
      return undefined;
  }
};

/**
 * The ids of the given investigation executions that failed, timed out, or were cancelled. An
 * execution the caller cannot read, or that is not an investigation run, is left out.
 */
export const findUnsuccessfulInvestigationExecutions = async ({
  management,
  executionIds,
  request,
  spaceId,
}: {
  management: WorkflowsManagement;
  executionIds: string[];
  request: KibanaRequest;
  spaceId: string;
}): Promise<Map<string, ExecutionStatus>> => {
  const investigationWorkflowId = getBoundInvestigationWorkflowId(spaceId);
  const ids = [...new Set(executionIds)];
  const unsuccessful = new Map<string, ExecutionStatus>();
  for (let i = 0; i < ids.length; i += EXECUTION_ID_CHUNK_SIZE) {
    const executions = await management.getWorkflowExecutionStatuses(
      ids.slice(i, i + EXECUTION_ID_CHUNK_SIZE),
      spaceId,
      { request }
    );
    for (const { id, workflowId, status } of executions) {
      if (
        workflowId === investigationWorkflowId &&
        UNSUCCESSFUL_EXECUTION_STATUSES.includes(status)
      ) {
        unsuccessful.set(id, status);
      }
    }
  }
  return unsuccessful;
};

/** Why the investigation did not finish: its recorded error, else one for the status. */
export const readInvestigationFailureReason = async ({
  management,
  executionId,
  status,
  request,
  spaceId,
}: {
  management: WorkflowsManagement;
  executionId: string;
  status: ExecutionStatus;
  request: KibanaRequest;
  spaceId: string;
}): Promise<string | undefined> => {
  try {
    const execution = await management.getWorkflowExecution(executionId, spaceId, {
      omitStepExecutions: true,
      request,
    });
    const message = execution?.error?.message?.trim();
    if (message) {
      return message;
    }
  } catch {
    // The status already says it failed; a missing reason must not fail the listing.
  }
  return getFallbackReason(status);
};
