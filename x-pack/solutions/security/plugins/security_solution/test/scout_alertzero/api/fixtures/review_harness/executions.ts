/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ExecutionStatus, WorkflowExecutionDto } from '@kbn/workflows';
import { isTerminalStatus } from '@kbn/workflows';
import { pollFor, spaceUrl } from '../helpers';
import {
  expectStatus,
  findStepOutputObject,
  isTransientStatus,
  type PollHook,
  type SpaceArgs,
} from './api';

/** The execution, or undefined while its status is transient. */
export const getExecution = async ({
  apiClient,
  headers,
  spaceId,
  executionId,
}: SpaceArgs & { executionId: string }): Promise<WorkflowExecutionDto | undefined> => {
  const response = await apiClient.get<WorkflowExecutionDto>(
    spaceUrl(`api/workflows/executions/${executionId}?includeOutput=true`, spaceId),
    { headers, responseType: 'json' }
  );
  if (isTransientStatus(response.statusCode)) {
    return undefined;
  }
  expectStatus(`Read execution ${executionId}`, response);
  return response.body;
};

/** The id of the investigation the review opened, once it has. */
export const readInvestigationId = (review: WorkflowExecutionDto): string | undefined => {
  const conversationId = findStepOutputObject(
    review,
    'find_or_create_investigation'
  )?.investigationConversationId;
  return typeof conversationId === 'string' ? conversationId : undefined;
};

/** Waits for the review the worker starts in the space, and returns its execution id. */
export const waitForReviewExecution = ({
  apiClient,
  headers,
  spaceId,
  workflowId,
  timeoutMs,
  onPoll,
}: SpaceArgs & {
  /** The review workflow the worker starts. */
  workflowId: string;
  timeoutMs: number;
  onPoll?: PollHook;
}): Promise<string> =>
  pollFor(
    `the worker to start a ${workflowId} review`,
    async () => {
      const response = await apiClient.get<{ results?: Array<{ id: string }> }>(
        spaceUrl(`api/workflows/workflow/${workflowId}/executions`, spaceId),
        { headers, responseType: 'json' }
      );
      if (isTransientStatus(response.statusCode)) {
        return undefined;
      }
      expectStatus('List the review executions', response);
      const reviews = response.body.results ?? [];
      // The space holds one candidate, so a second review means the test would follow the wrong one.
      if (reviews.length > 1) {
        throw new Error(`Expected one ${workflowId} review, found ${reviews.length}`);
      }
      return reviews[0]?.id;
    },
    { timeoutMs, onPoll }
  );

/** Waits for the review to open its investigation, and returns the conversation id. */
export const waitForInvestigation = ({
  apiClient,
  headers,
  spaceId,
  executionId,
  timeoutMs,
  onPoll,
}: SpaceArgs & {
  executionId: string;
  timeoutMs: number;
  onPoll?: PollHook;
}): Promise<string> =>
  pollFor(
    `review ${executionId} to open its investigation`,
    async () => {
      const execution = await getExecution({ apiClient, headers, spaceId, executionId });
      if (!execution) {
        return undefined;
      }
      // A review that proposes nothing can end before the first poll, with its investigation open.
      const conversationId = readInvestigationId(execution);
      if (conversationId) {
        return conversationId;
      }
      if (isTerminalStatus(execution.status)) {
        throw new Error(
          `Review ${executionId} ended ${
            execution.status
          } before it opened an investigation: ${JSON.stringify(execution.error)}`
        );
      }
      return undefined;
    },
    { timeoutMs, onPoll }
  );

export const cancelExecution = async ({
  apiClient,
  headers,
  spaceId,
  executionId,
}: SpaceArgs & { executionId: string }): Promise<void> => {
  const response = await apiClient.post(
    spaceUrl(`api/workflows/executions/${executionId}/cancel`, spaceId),
    { headers, responseType: 'json' }
  );
  expectStatus(`Cancel execution ${executionId}`, response);
};

/**
 * Cancels the reviews of the space that are still running: the ones the space lists, and the ones
 * the case already found, which still get cancelled when the list fails. Every cancellation is
 * attempted, and the failures are reported together, because a review parked at its gate would
 * stay active after its space is deleted.
 */
export const cancelReviews = async ({
  apiClient,
  headers,
  spaceId,
  workflowId,
  executionIds = [],
}: SpaceArgs & { workflowId: string; executionIds?: string[] }): Promise<void> => {
  const failures: string[] = [];
  const statuses = new Map<string, ExecutionStatus | undefined>();
  try {
    const response = await apiClient.get<{
      results?: Array<{ id: string; status: ExecutionStatus }>;
    }>(spaceUrl(`api/workflows/workflow/${workflowId}/executions`, spaceId), {
      headers,
      responseType: 'json',
    });
    expectStatus('List the review executions', response);
    for (const { id, status } of response.body.results ?? []) {
      statuses.set(id, status);
    }
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
  }
  for (const id of executionIds) {
    if (!statuses.has(id)) {
      statuses.set(id, undefined);
    }
  }
  for (const [executionId, status] of statuses) {
    try {
      // A known execution the list did not return has no status, so read it.
      const current =
        status ?? (await getExecution({ apiClient, headers, spaceId, executionId }))?.status;
      if (current === undefined || !isTerminalStatus(current)) {
        await cancelExecution({ apiClient, headers, spaceId, executionId });
      }
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error));
    }
  }
  if (failures.length > 0) {
    throw new Error(`Could not cancel every review:\n${failures.join('\n')}`);
  }
};
