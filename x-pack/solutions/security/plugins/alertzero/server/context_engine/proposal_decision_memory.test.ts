/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { ContextEngineDisabledError, MemoryDisabledError } from '@kbn/context-engine-plugin/server';
import { httpServerMock } from '@kbn/core/server/mocks';
import type { Proposal } from '@kbn/proposals-common';
import { forgetReopenedProposalDecision } from './proposal_decision_memory';

const request = httpServerMock.createKibanaRequest();
const proposal = {
  id: 'to-do',
  conversationId: 'investigation',
  origin: 'alertzero',
  createdBy: { username: 'worker-account', email: null, fullName: null },
  workflowExecutionId: 'worker-gate-execution',
  decision: 'approved',
  decisionMode: 'manual',
  status: 'no_action',
  category: 'todo',
  supersededBy: 'successor',
} as Proposal;

const setup = () => {
  const listMemories = jest.fn().mockResolvedValue([
    {
      id: 'matching-memory',
      attributes: { kind: 'alertzero_proposal_decision', proposalId: proposal.id },
    },
    {
      id: 'another-proposal',
      attributes: { kind: 'alertzero_proposal_decision', proposalId: 'other' },
    },
    { id: 'unrelated', attributes: { proposalId: proposal.id } },
  ]);
  const forget = jest.fn().mockResolvedValue([{ id: 'matching-memory', outcome: 'forgotten' }]);
  const getSessionMemoryClient = jest.fn(() => ({ listMemories, forget }));
  const withManagedExecutionServiceAccount = jest.fn(
    async (_coords, run: (scoped: KibanaRequest) => Promise<void>) => run(request)
  );
  const isEnabled = jest.fn().mockReturnValue(true);
  return {
    run: (overrides: Partial<Proposal> = {}) =>
      forgetReopenedProposalDecision({
        proposal: { ...proposal, ...overrides },
        spaceId: 'security',
        contextEngine: { getSessionMemoryClient } as never,
        workflowsExecutionEngine: { withManagedExecutionServiceAccount } as never,
        isEnabled,
      }),
    withManagedExecutionServiceAccount,
    getSessionMemoryClient,
    listMemories,
    forget,
    isEnabled,
  };
};

describe('forgetting the reopened AlertZero proposal decision', () => {
  it('finds and forgets only the reopened proposal’s memories as its Worker', async () => {
    const {
      run,
      withManagedExecutionServiceAccount,
      getSessionMemoryClient,
      listMemories,
      forget,
    } = setup();
    await run();
    expect(withManagedExecutionServiceAccount).toHaveBeenCalledWith(
      {
        id: 'worker-gate-execution',
        workflowId: 'system-create-proposal',
        spaceId: 'security',
        serviceAccountId: 'worker-account',
      },
      expect.any(Function)
    );
    expect(getSessionMemoryClient).toHaveBeenCalledWith(request);
    expect(listMemories).toHaveBeenCalledWith({ sessionId: 'investigation' });
    expect(forget).toHaveBeenCalledWith({ ids: ['matching-memory'] });
  });

  it('does not request a Worker credential when disabled or for an unrelated or gateless proposal', async () => {
    const { run, withManagedExecutionServiceAccount, isEnabled } = setup();
    await run({ origin: 'nightshift' });
    await run({ workflowExecutionId: undefined });
    isEnabled.mockReturnValue(false);
    await run();
    expect(withManagedExecutionServiceAccount).not.toHaveBeenCalled();
  });

  it('does not read or forget memory when the issuing identity cannot be verified', async () => {
    const { run, withManagedExecutionServiceAccount, getSessionMemoryClient } = setup();
    withManagedExecutionServiceAccount.mockResolvedValue(undefined);
    await run();
    expect(getSessionMemoryClient).not.toHaveBeenCalled();
  });

  it('does not forget when the proposal has no matching memory', async () => {
    const { run, listMemories, forget } = setup();
    listMemories.mockResolvedValue([]);

    await run();

    expect(forget).not.toHaveBeenCalled();
  });

  it.each([ContextEngineDisabledError, MemoryDisabledError])(
    'continues silently with %p',
    async (ErrorType) => {
      const { run, listMemories, forget } = setup();
      listMemories.mockRejectedValue(new ErrorType());
      await expect(run()).resolves.toBeUndefined();
      expect(forget).not.toHaveBeenCalled();
    }
  );

  it('propagates operational failures for the reopen listener to report', async () => {
    const { run, listMemories } = setup();
    const error = new Error('Memory list failed');
    listMemories.mockRejectedValue(error);
    await expect(run()).rejects.toBe(error);
  });

  it('reports an unsuccessful forget to the reopen listener', async () => {
    const { run, forget } = setup();
    forget.mockResolvedValue([{ id: 'matching-memory', outcome: 'failed' }]);
    await expect(run()).rejects.toThrow('Context Engine could not forget');
  });
});
