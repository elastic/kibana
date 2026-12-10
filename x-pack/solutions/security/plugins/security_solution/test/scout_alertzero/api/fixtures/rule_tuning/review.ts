/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  PROPOSALS_INTERNAL_URL,
  type ApproveProposalRequest,
  type DismissProposalRequest,
  type ListProposalsResponse,
  type Proposal,
} from '@kbn/proposals-common';
import type { ExecutionStatus, WorkflowExecutionDto } from '@kbn/workflows';
import { isTerminalStatus } from '@kbn/workflows';
import { pollFor, spaceUrl } from '../helpers';
import { waitForExecution } from '../workflow_runs';
import {
  expectStatus,
  findStepOutputObject,
  INTERNAL_V1_HEADERS,
  isTransientStatus,
  RULE_TUNING_REVIEW_WORKFLOW_ID,
  type RuleTuningSpaceArgs,
} from './common';

/** Runs before each poll of a wait, and throws to fail the wait early. */
type PollHook = () => void | Promise<void>;

/** The execution, or undefined while its status is transient. */
const getExecution = async ({
  apiClient,
  headers,
  spaceId,
  executionId,
}: RuleTuningSpaceArgs & { executionId: string }): Promise<WorkflowExecutionDto | undefined> => {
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

/** Waits for the review the worker starts in the space, and returns its execution id. */
export const waitForReviewExecution = ({
  apiClient,
  headers,
  spaceId,
  timeoutMs,
  onPoll,
}: RuleTuningSpaceArgs & { timeoutMs: number; onPoll?: PollHook }): Promise<string> =>
  pollFor(
    'the worker to start a rule tuning review',
    async () => {
      const response = await apiClient.get<{ results?: Array<{ id: string }> }>(
        spaceUrl(`api/workflows/workflow/${RULE_TUNING_REVIEW_WORKFLOW_ID}/executions`, spaceId),
        { headers, responseType: 'json' }
      );
      if (isTransientStatus(response.statusCode)) {
        return undefined;
      }
      expectStatus('List the review executions', response);
      const reviews = response.body.results ?? [];
      // The space holds one rule, so a second review means the test would follow the wrong one.
      if (reviews.length > 1) {
        throw new Error(`Expected one rule tuning review, found ${reviews.length}`);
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
}: RuleTuningSpaceArgs & {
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
      if (isTerminalStatus(execution.status)) {
        throw new Error(
          `Review ${executionId} ended ${
            execution.status
          } before it opened an investigation: ${JSON.stringify(execution.error)}`
        );
      }
      const conversationId = findStepOutputObject(
        execution,
        'find_or_create_investigation'
      )?.investigationConversationId;
      return typeof conversationId === 'string' ? conversationId : undefined;
    },
    { timeoutMs, onPoll }
  );

/**
 * A proposal the review stops at for the analyst's decision: `entry_proposal` (manual mode only,
 * before diagnosis) and `tuning_proposal` (the proposed change to the rule).
 */
export type ReviewGate = 'entry_proposal' | 'tuning_proposal';

export type ReviewAction = 'approve' | 'dismiss';

/** The analyst's decision at one gate. */
export interface GateDecision {
  gate: ReviewGate;
  action: ReviewAction;
}

/**
 * The title `tuning_review.yaml` gives the entry proposal. Neither the entry proposal nor a manual
 * tuning proposal has an action, so only the title tells them apart.
 */
const ENTRY_PROPOSAL_TITLE = 'Review rule for tuning';

const isAtGate = (gate: ReviewGate, { title }: Proposal): boolean =>
  gate === 'entry_proposal' ? title === ENTRY_PROPOSAL_TITLE : title !== ENTRY_PROPOSAL_TITLE;

/** Waits for the review to raise its proposal at `gate`, and returns the proposal id. */
export const waitForGateProposal = ({
  apiClient,
  headers,
  spaceId,
  conversationId,
  gate,
  timeoutMs,
  onPoll,
}: RuleTuningSpaceArgs & {
  conversationId: string;
  gate: ReviewGate;
  timeoutMs: number;
  onPoll?: PollHook;
}): Promise<string> =>
  pollFor(
    `the ${gate} in conversation ${conversationId}`,
    async () => {
      const listed = await apiClient.get<ListProposalsResponse>(
        spaceUrl(
          `${PROPOSALS_INTERNAL_URL}?conversationId=${encodeURIComponent(
            conversationId
          )}&status=pending`,
          spaceId
        ),
        { headers: { ...headers, ...INTERNAL_V1_HEADERS }, responseType: 'json' }
      );
      if (isTransientStatus(listed.statusCode)) {
        return undefined;
      }
      expectStatus('List the pending proposals', listed);
      return listed.body.proposals.find((proposal) => isAtGate(gate, proposal))?.id;
    },
    { timeoutMs, onPoll }
  );

/** Approves or dismisses the proposal once the review has parked at its gate. */
const decideOnceParked = async ({
  apiClient,
  headers,
  spaceId,
  proposalId,
  action,
  timeoutMs,
  onPoll,
}: RuleTuningSpaceArgs & {
  proposalId: string;
  action: ReviewAction;
  timeoutMs: number;
  onPoll?: PollHook;
}): Promise<void> => {
  const body: ApproveProposalRequest | DismissProposalRequest =
    action === 'approve' ? {} : { dismissReason: 'no_reason' };
  let lastConflict: string | undefined;
  try {
    await pollFor(
      `proposal ${proposalId} to accept the ${action}`,
      async () => {
        const decided = await apiClient.post(
          spaceUrl(
            `${PROPOSALS_INTERNAL_URL}/${encodeURIComponent(proposalId)}/${action}`,
            spaceId
          ),
          { headers: { ...headers, ...INTERNAL_V1_HEADERS }, responseType: 'json', body }
        );
        // A proposal can list before the review has parked at its gate, and the route answers
        // 409 until it has.
        if (decided.statusCode === 409) {
          lastConflict = JSON.stringify(decided.body);
          return undefined;
        }
        expectStatus(`${action} proposal ${proposalId}`, decided);
        return true;
      },
      { timeoutMs, onPoll }
    );
  } catch (error) {
    if (lastConflict === undefined) {
      throw error;
    }
    throw new Error(
      `${error instanceof Error ? error.message : String(error)}. Last 409: ${lastConflict}`
    );
  }
};

/**
 * Waits for the review the worker starts, decides its proposals in the order the review opens its
 * gates, and returns the review once it ended.
 */
export const driveReview = async ({
  apiClient,
  headers,
  spaceId,
  decisionHeaders = headers,
  decisions,
  stepTimeoutMs,
  decisionTimeoutMs = stepTimeoutMs,
  onPoll,
  beforeDecision,
  onExecutionId,
}: RuleTuningSpaceArgs & {
  /** Who lists and decides the proposals, when not the user that reads the review. */
  decisionHeaders?: Record<string, string>;
  /** One per gate, in the order the review opens them. */
  decisions: readonly GateDecision[];
  /** Budget of the review's start, its investigation and its end. */
  stepTimeoutMs: number;
  /** Budget of each decision, which waits for the proposal to exist. Defaults to a step. */
  decisionTimeoutMs?: number;
  /** Runs before each poll of every wait. */
  onPoll?: PollHook;
  /** Runs once the proposal at `gate` exists, before it is decided. */
  beforeDecision?: (gate: ReviewGate) => void | Promise<void>;
  /** Called with the review's id as soon as it is known, so a failed case can still cancel it. */
  onExecutionId?: (executionId: string) => void;
}): Promise<WorkflowExecutionDto> => {
  const space = { apiClient, headers, spaceId };
  const executionId = await waitForReviewExecution({
    ...space,
    timeoutMs: stepTimeoutMs,
    onPoll,
  });
  onExecutionId?.(executionId);
  const conversationId = await waitForInvestigation({
    ...space,
    executionId,
    timeoutMs: stepTimeoutMs,
    onPoll,
  });
  for (const { gate, action } of decisions) {
    // Both waits share the decision's budget.
    const deadline = Date.now() + decisionTimeoutMs;
    const proposalId = await waitForGateProposal({
      ...space,
      headers: decisionHeaders,
      conversationId,
      gate,
      timeoutMs: decisionTimeoutMs,
      onPoll,
    });
    await beforeDecision?.(gate);
    await decideOnceParked({
      ...space,
      headers: decisionHeaders,
      proposalId,
      action,
      timeoutMs: deadline - Date.now(),
      onPoll,
    });
  }
  return waitForExecution(apiClient, headers, executionId, stepTimeoutMs, spaceId);
};

const cancelExecution = async ({
  apiClient,
  headers,
  spaceId,
  executionId,
}: RuleTuningSpaceArgs & { executionId: string }): Promise<void> => {
  const response = await apiClient.post(
    spaceUrl(`api/workflows/executions/${executionId}/cancel`, spaceId),
    { headers, responseType: 'json' }
  );
  expectStatus(`Cancel review ${executionId}`, response);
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
  executionIds = [],
}: RuleTuningSpaceArgs & { executionIds?: string[] }): Promise<void> => {
  const failures: string[] = [];
  const statuses = new Map<string, ExecutionStatus | undefined>();
  try {
    const response = await apiClient.get<{
      results?: Array<{ id: string; status: ExecutionStatus }>;
    }>(spaceUrl(`api/workflows/workflow/${RULE_TUNING_REVIEW_WORKFLOW_ID}/executions`, spaceId), {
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
