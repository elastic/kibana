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
import { isTerminalStatus, type WorkflowExecutionDto } from '@kbn/workflows';
import { pollFor, spaceUrl } from '../helpers';
import { waitForExecution } from '../workflow_runs';
import {
  expectStatus,
  INTERNAL_V1_HEADERS,
  isTransientStatus,
  type PollHook,
  type SpaceArgs,
} from './api';
import {
  cancelExecution,
  getExecution,
  waitForInvestigation,
  waitForReviewExecution,
} from './executions';

/**
 * A proposal the review stops at for the analyst's decision: `entry_proposal` (manual mode only,
 * before the review's first model call), `tuning_proposal` (the proposed change to the rule) and
 * `coverage_proposal` (the coverage review's fix: create, install or enable a rule).
 */
export type ReviewGate = 'entry_proposal' | 'tuning_proposal' | 'coverage_proposal';

export type BeforeDecision = (
  gate: ReviewGate,
  proposal: Proposal,
  space: SpaceArgs
) => void | string | Promise<void | string>;

/** `cancel` is no decision: it cancels the gate's own run, so the gate fails. */
export type ReviewAction = 'approve' | 'dismiss' | 'cancel';

/** The analyst's decision at one gate. */
export interface GateDecision {
  gate: ReviewGate;
  action: ReviewAction;
}

/**
 * Only the title tells the entry proposal apart: neither it nor a manual tuning proposal has an
 * action. Every other proposal of the review is at its later gate.
 */
const isAtGate = (gate: ReviewGate, { title }: Proposal, entryProposalTitle: string): boolean =>
  gate === 'entry_proposal' ? title === entryProposalTitle : title !== entryProposalTitle;

/** The proposals of the investigation, or undefined while the route answers a transient status. */
const fetchProposals = async ({
  apiClient,
  headers,
  spaceId,
  conversationId,
  status,
}: SpaceArgs & { conversationId: string; status?: Proposal['status'] }): Promise<
  Proposal[] | undefined
> => {
  const statusFilter = status ? `&status=${status}` : '';
  const listed = await apiClient.get<ListProposalsResponse>(
    spaceUrl(
      `${PROPOSALS_INTERNAL_URL}?conversationId=${encodeURIComponent(
        conversationId
      )}${statusFilter}`,
      spaceId
    ),
    { headers: { ...headers, ...INTERNAL_V1_HEADERS }, responseType: 'json' }
  );
  if (isTransientStatus(listed.statusCode)) {
    return undefined;
  }
  expectStatus('List the proposals', listed);
  return listed.body.proposals;
};

/** Lists every proposal of the investigation. Reading one whose gate run has ended settles it. */
export const listProposals = (
  args: SpaceArgs & { conversationId: string; timeoutMs: number }
): Promise<Proposal[]> =>
  pollFor(`the proposals of conversation ${args.conversationId}`, () => fetchProposals(args), {
    timeoutMs: args.timeoutMs,
  });

/** Waits for the review to raise its proposal at `gate`, and returns it. Fails once the review ended. */
export const waitForGateProposal = ({
  executionId,
  reviewHeaders,
  conversationId,
  gate,
  entryProposalTitle,
  timeoutMs,
  onPoll,
  ...space
}: SpaceArgs & {
  /** The review's run. */
  executionId: string;
  /** Who reads the review, when not the user that lists the proposals. */
  reviewHeaders?: Record<string, string>;
  conversationId: string;
  gate: ReviewGate;
  entryProposalTitle: string;
  timeoutMs: number;
  onPoll?: PollHook;
}): Promise<Proposal> =>
  pollFor(
    `the ${gate} in conversation ${conversationId}`,
    async () => {
      const pending = await fetchProposals({ ...space, conversationId, status: 'pending' });
      const proposal = pending?.find((listed) => isAtGate(gate, listed, entryProposalTitle));
      if (proposal) {
        return proposal;
      }
      // An ended review raises no more proposals: fail with its error rather than time out.
      const review = await getExecution({
        ...space,
        headers: reviewHeaders ?? space.headers,
        executionId,
      });
      if (review && isTerminalStatus(review.status)) {
        throw new Error(
          `Review ${executionId} ended ${review.status} before the ${gate}: ${JSON.stringify(
            review.error
          )}`
        );
      }
      return undefined;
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
}: SpaceArgs & {
  proposalId: string;
  action: Exclude<ReviewAction, 'cancel'>;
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

/** True when the scenario decides `gate` with `action`. */
export const isDecidedAs = (
  decisions: readonly GateDecision[],
  gate: ReviewGate,
  action: ReviewAction
): boolean => decisions.some((decision) => decision.gate === gate && decision.action === action);

/**
 * Waits for the review the worker starts, decides its proposals in the order the review opens its
 * gates, and returns the review once it ended.
 */
export const driveReview = async ({
  apiClient,
  headers,
  spaceId,
  workflowId,
  sweepWorkflowId,
  entryProposalTitle,
  decisionHeaders = headers,
  decisions,
  stepTimeoutMs,
  decisionTimeoutMs = stepTimeoutMs,
  onPoll,
  beforeDecision,
  onExecutionId,
}: SpaceArgs & {
  /** The review workflow the worker starts. */
  workflowId: string;
  /** The sweep workflow the worker starts, which starts the review. */
  sweepWorkflowId: string;
  /** The title the review gives its entry proposal. */
  entryProposalTitle: string;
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
  beforeDecision?: BeforeDecision;
  /** Called with the review's id as soon as it is known, so a failed case can still cancel it. */
  onExecutionId?: (executionId: string) => void;
}): Promise<WorkflowExecutionDto> => {
  const space = { apiClient, headers, spaceId };
  const executionId = await waitForReviewExecution({
    ...space,
    workflowId,
    sweepWorkflowId,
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
    const proposal = await waitForGateProposal({
      ...space,
      headers: decisionHeaders,
      executionId,
      reviewHeaders: headers,
      conversationId,
      gate,
      entryProposalTitle,
      timeoutMs: decisionTimeoutMs,
      onPoll,
    });
    const revisedId = await beforeDecision?.(gate, proposal, {
      ...space,
      headers: decisionHeaders,
    });
    if (action === 'cancel') {
      if (!proposal.workflowExecutionId) {
        throw new Error(`The ${gate} has no gate run to cancel`);
      }
      // As an admin: the analyst decides proposals but does not manage workflow runs.
      await cancelExecution({ ...space, executionId: proposal.workflowExecutionId });
    } else {
      await decideOnceParked({
        ...space,
        headers: decisionHeaders,
        proposalId: revisedId ?? proposal.id,
        action,
        timeoutMs: deadline - Date.now(),
        onPoll,
      });
    }
  }
  return waitForExecution(apiClient, headers, executionId, stepTimeoutMs, spaceId);
};
