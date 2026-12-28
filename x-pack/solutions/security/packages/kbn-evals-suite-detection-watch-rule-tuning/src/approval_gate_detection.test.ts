/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpHandler } from '@kbn/core/public';
import { ExecutionStatus } from '@kbn/workflows';
import type { ToolingLog } from '@kbn/tooling-log';
import { REVIEW_INVESTIGATION_CONVERSATION_KEY, REVIEW_INVESTIGATION_STEP_ID } from './constants';
import { decideReviewProposal, isReviewAtApprovalGate } from './workflow_task';

const CONVERSATION_ID = 'conv-1';

const review = (status: ExecutionStatus, conversationId: string | null = CONVERSATION_ID) => ({
  status,
  stepExecutions: [
    { stepId: 'fetch_rule', output: { rule_id: 'r1' } },
    ...(conversationId
      ? [
          {
            stepId: REVIEW_INVESTIGATION_STEP_ID,
            output: { [REVIEW_INVESTIGATION_CONVERSATION_KEY]: conversationId },
          },
        ]
      : []),
  ] as never,
});

const fetchWithProposals = (proposals: Array<{ id: string }>) =>
  jest.fn().mockResolvedValue({ proposals }) as unknown as jest.MockedFunction<HttpHandler>;

describe('isReviewAtApprovalGate', () => {
  // The gate lives in system-create-proposal, two executions below the review,
  // so a review parked on a human decision reports waiting_for_child.
  it('recognises a waiting_for_child review that owns a pending proposal', async () => {
    const fetch = fetchWithProposals([{ id: 'p1' }]);

    await expect(
      isReviewAtApprovalGate({ fetch, review: review(ExecutionStatus.WAITING_FOR_CHILD) })
    ).resolves.toBe(true);

    expect(fetch).toHaveBeenCalledWith(
      '/internal/proposals',
      expect.objectContaining({ query: { conversationId: CONVERSATION_ID, status: 'pending' } })
    );
  });

  it('does not treat a bare waiting_for_child review (no pending proposal) as approval-ready', async () => {
    const fetch = fetchWithProposals([]);

    await expect(
      isReviewAtApprovalGate({ fetch, review: review(ExecutionStatus.WAITING_FOR_CHILD) })
    ).resolves.toBe(false);
  });

  it('does not treat a waiting_for_child review without an investigation conversation as ready', async () => {
    const fetch = fetchWithProposals([{ id: 'p1' }]);

    await expect(
      isReviewAtApprovalGate({
        fetch,
        review: review(ExecutionStatus.WAITING_FOR_CHILD, null),
      })
    ).resolves.toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps accepting the direct gate statuses without a proposals lookup', async () => {
    const fetch = fetchWithProposals([]);

    await expect(
      isReviewAtApprovalGate({ fetch, review: review(ExecutionStatus.WAITING_FOR_INPUT) })
    ).resolves.toBe(true);
    await expect(
      isReviewAtApprovalGate({ fetch, review: review(ExecutionStatus.WAITING) })
    ).resolves.toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('ignores a pending proposal on a review that is not parked', async () => {
    const fetch = fetchWithProposals([{ id: 'p1' }]);

    for (const status of [
      ExecutionStatus.RUNNING,
      ExecutionStatus.PENDING,
      ExecutionStatus.COMPLETED,
    ]) {
      await expect(isReviewAtApprovalGate({ fetch, review: review(status) })).resolves.toBe(false);
    }
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('decideReviewProposal', () => {
  const log = { info: jest.fn(), warning: jest.fn() } as unknown as ToolingLog;
  const stepExecutions = review(ExecutionStatus.WAITING_FOR_CHILD).stepExecutions;

  const conflict = (status: string) =>
    new Error(
      `[POST http://localhost:5620/internal/proposals/p1/approve] 409 Conflict -- ` +
        `{"message":"Execution [e1] is not waiting for input (status: ${status})"}`
    );

  const fetchApproveFailing = (error: Error) =>
    jest.fn().mockImplementation(async (path: string) => {
      if (path === '/internal/proposals') return { proposals: [{ id: 'p1' }] };
      throw error;
    }) as unknown as jest.MockedFunction<HttpHandler>;

  const decide = (fetch: HttpHandler) =>
    decideReviewProposal({
      fetch,
      log,
      stepExecutions,
      executionId: 'rev-1',
      approved: true,
      pollIntervalMs: 1,
    });

  // The proposal is listed `pending` before its gate execution has parked,
  // so approve 409s with status: running. That is a re-poll, not a failed run.
  it('reports "not decided yet" when the gate execution is still running', async () => {
    await expect(decide(fetchApproveFailing(conflict('running')))).resolves.toBe(false);
  });

  it('still throws on a genuine conflict (gate already finished)', async () => {
    await expect(decide(fetchApproveFailing(conflict('completed')))).rejects.toThrow(
      /not waiting for input \(status: completed\)/
    );
  });

  const unclaimed = new Error(
    '[POST http://localhost:5620/internal/proposals/p1/approve] 409 Conflict -- ' +
      '{"message":"Proposal [p1] is already being decided: its gate has no unclaimed step waiting"}'
  );

  const fetchWithProposal = (proposal: object | Error) =>
    jest.fn().mockImplementation(async (path: string) => {
      if (path === '/internal/proposals') return { proposals: [{ id: 'p1' }] };
      if (path === '/internal/proposals/p1') {
        if (proposal instanceof Error) throw proposal;
        return proposal;
      }
      throw unclaimed;
    }) as unknown as jest.MockedFunction<HttpHandler>;

  it('reports "not decided yet" when the gate step is not waiting and nothing released it', async () => {
    await expect(decide(fetchWithProposal({ status: 'pending' }))).resolves.toBe(false);
  });

  it.each([
    ['another caller released its gate', { status: 'pending', gateReleasedAt: '2026-01-01' }],
    ['it is already decided', { status: 'approved' }],
    ['it cannot be re-read', new Error('503 Service Unavailable')],
  ])('still throws the refusal when %s', async (_, proposal) => {
    await expect(decide(fetchWithProposal(proposal))).rejects.toBe(unclaimed);
  });

  it.each([
    new Error(
      '500 Internal Server Error -- {"message":"Workflow execution \\"e1\\" is in status \\"already responded to or no longer waiting for input\\" but expected \\"waiting_for_input\\"."}'
    ),
    new Error('409 Conflict -- {"message":"Proposal [p1] can no longer be decided: it expired"}'),
    new Error('409 Conflict -- {"message":"Proposal [p1] is already being decided"}'),
    new Error('409 Conflict -- {"message":"Proposal [p1] was modified since it was rendered"}'),
  ])('still throws on %s', async (error) => {
    await expect(decide(fetchApproveFailing(error))).rejects.toBe(error);
  });

  it('returns true once the approve call lands', async () => {
    const fetch = jest
      .fn()
      .mockImplementation(async (path: string) =>
        path === '/internal/proposals' ? { proposals: [{ id: 'p1' }] } : {}
      ) as unknown as jest.MockedFunction<HttpHandler>;

    await expect(decide(fetch)).resolves.toBe(true);
  });
});
