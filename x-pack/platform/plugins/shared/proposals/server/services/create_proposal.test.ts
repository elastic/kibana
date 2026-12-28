/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-internal/mocks';
import { CREATE_PROPOSAL_WORKFLOW_ID } from '@kbn/workflows/managed';
import { createProposalCreator } from './create_proposal';
import { ProposalInvalidIdError } from './errors';

const request = httpServerMock.createKibanaRequest();
const proposal = { id: 'proposal-1', title: 'Restore the secrets', status: 'pending' };

const setup = ({
  isWorkflowsAvailable = true,
  assertCanManage = jest.fn().mockResolvedValue(undefined),
  findByWorkflowExecutionId = jest.fn().mockResolvedValue(proposal),
  assertActionProposable = jest.fn().mockResolvedValue(undefined),
} = {}) => {
  const executeWorkflow = jest.fn().mockResolvedValue({ workflowExecutionId: 'exec-1' });
  const createDirectly = jest.fn().mockResolvedValue(proposal);
  const { create, assertAvailable } = createProposalCreator({
    getProposalsService: () =>
      ({ findByWorkflowExecutionId, create: createDirectly, assertActionProposable }) as never,
    getWorkflowsApi: () => ({ isWorkflowsAvailable, executeWorkflow }) as never,
    privileges: { assertCanManage } as never,
    wait: { timeoutMs: 20, intervalMs: 5 },
  });
  return {
    create,
    assertAvailable,
    executeWorkflow,
    assertCanManage,
    findByWorkflowExecutionId,
    createDirectly,
    assertActionProposable,
  };
};

const input = {
  request,
  spaceId: 'default',
  conversationId: 'conv-1',
  proposal: {
    title: 'Restore the secrets',
    comment: 'Re-create them.',
    origin: 'nightshift' as const,
  },
};

describe('createProposalCreator', () => {
  it('starts the gate workflow for the conversation and returns the stored proposal', async () => {
    const { create, executeWorkflow } = setup();

    await expect(create(input)).resolves.toEqual({ workflowExecutionId: 'exec-1', proposal });

    expect(executeWorkflow).toHaveBeenCalledWith({
      workflowId: CREATE_PROPOSAL_WORKFLOW_ID,
      spaceId: 'default',
      request,
      inputs: {
        conversationId: 'conv-1',
        title: 'Restore the secrets',
        comment: 'Re-create them.',
        origin: 'nightshift',
      },
      triggeredBy: 'proposals',
      waitForCompletion: false,
    });
  });

  it('passes the optional fields it was given, and only those', async () => {
    const { create, executeWorkflow } = setup();

    await create({
      ...input,
      proposal: { ...input.proposal, impact: 'high', confidence: 'low', category: 'tune' },
    });

    expect(executeWorkflow.mock.calls[0][0].inputs).toMatchObject({
      impact: 'high',
      confidence: 'low',
      category: 'tune',
    });
  });

  it('writes a to-do directly, with no gate behind it', async () => {
    const { create, executeWorkflow, createDirectly, assertCanManage } = setup();

    await expect(
      create({ ...input, proposal: { ...input.proposal, category: 'todo', impact: 'high' } })
    ).resolves.toEqual({ proposal });

    // Nothing parks on a to-do, and the answer carries no execution to poll.
    expect(executeWorkflow).not.toHaveBeenCalled();
    expect(assertCanManage).toHaveBeenCalledWith(request);
    expect(createDirectly).toHaveBeenCalledWith(
      {
        gate: 'none',
        conversationId: 'conv-1',
        title: 'Restore the secrets',
        comment: 'Re-create them.',
        origin: 'nightshift',
        category: 'todo',
        impact: 'high',
        confidence: 'medium',
      },
      { spaceId: 'default', request }
    );
  });

  it('passes the discard-reason waiver through to the written to-do', async () => {
    const { create, createDirectly } = setup();

    await create({
      ...input,
      proposal: { ...input.proposal, category: 'todo', skipDiscardReason: true },
    });

    expect(createDirectly).toHaveBeenCalledWith(
      expect.objectContaining({ skipDiscardReason: true }),
      { spaceId: 'default', request }
    );
  });

  it('leaves the waiver out when the caller says nothing about it', async () => {
    const { create, createDirectly } = setup();

    await create({ ...input, proposal: { ...input.proposal, category: 'todo' } });

    const [params] = createDirectly.mock.calls[0];
    expect(params).not.toHaveProperty('skipDiscardReason');
  });

  it('drops an impact or confidence it does not recognize', async () => {
    const { create, createDirectly } = setup();

    await create({
      ...input,
      proposal: { ...input.proposal, category: 'todo', impact: 'enormous', confidence: '' },
    });

    const [params] = createDirectly.mock.calls[0];
    expect(params.impact).toBeUndefined();
    expect(params.confidence).toBe('medium');
  });

  it('writes a gateless action proposal directly when asked for no gate', async () => {
    const { create, executeWorkflow, createDirectly, assertCanManage } = setup();

    await expect(
      create({
        ...input,
        proposal: {
          ...input.proposal,
          gate: 'none',
          category: 'tune',
          actionWorkflowId: 'system-context-engine-apply-improvement',
          actionInput: { improvementId: 'improvement-1' },
          id: '6f1a8c2e-2f47-5c4b-9a33-7d2a1b4e6c50',
        },
      })
    ).resolves.toEqual({ proposal });

    expect(executeWorkflow).not.toHaveBeenCalled();
    // Approving it starts a workflow, so Workflows has to be there for it.
    expect(assertCanManage).toHaveBeenCalledWith(request);
    expect(createDirectly).toHaveBeenCalledWith(
      expect.objectContaining({
        gate: 'none',
        category: 'tune',
        actionWorkflowId: 'system-context-engine-apply-improvement',
        actionInput: { improvementId: 'improvement-1' },
        id: '6f1a8c2e-2f47-5c4b-9a33-7d2a1b4e6c50',
      }),
      { spaceId: 'default', request }
    );
  });

  it('does not write a gateless action proposal when workflows are unavailable', async () => {
    const { create, createDirectly } = setup({ isWorkflowsAvailable: false });

    await expect(
      create({
        ...input,
        proposal: {
          ...input.proposal,
          gate: 'none',
          actionWorkflowId: 'system-context-engine-apply-improvement',
        },
      })
    ).rejects.toThrow('Workflows are not available');
    expect(createDirectly).not.toHaveBeenCalled();
  });

  it('passes an action and a caller-supplied id to the gate workflow', async () => {
    const { create, executeWorkflow } = setup();

    await create({
      ...input,
      proposal: {
        ...input.proposal,
        actionWorkflowId: 'system-alertzero-action-isolate',
        actionInput: { hostId: 'host-1' },
        id: '6f1a8c2e-2f47-5c4b-9a33-7d2a1b4e6c50',
      },
    });

    expect(executeWorkflow.mock.calls[0][0].inputs).toMatchObject({
      actionWorkflowId: 'system-alertzero-action-isolate',
      actionInput: { hostId: 'host-1' },
      proposalId: '6f1a8c2e-2f47-5c4b-9a33-7d2a1b4e6c50',
    });
  });

  it('refuses a caller-supplied id that is not a UUID before starting the gate workflow', async () => {
    const { create, executeWorkflow } = setup();

    await expect(
      create({ ...input, proposal: { ...input.proposal, id: 'not-a-uuid' } })
    ).rejects.toBeInstanceOf(ProposalInvalidIdError);
    expect(executeWorkflow).not.toHaveBeenCalled();
  });

  it('creates a to-do for a user without Workflows available', async () => {
    const { create, createDirectly } = setup({ isWorkflowsAvailable: false });

    await create({ ...input, proposal: { ...input.proposal, category: 'todo' } });

    expect(createDirectly).toHaveBeenCalled();
  });

  it('returns the execution without a proposal when it is not stored in time', async () => {
    const { create } = setup({ findByWorkflowExecutionId: jest.fn().mockResolvedValue(undefined) });

    await expect(create(input)).resolves.toEqual({
      workflowExecutionId: 'exec-1',
      proposal: undefined,
    });
  });

  it('does not start anything when workflows are unavailable', async () => {
    const { create, executeWorkflow } = setup({ isWorkflowsAvailable: false });

    await expect(create(input)).rejects.toThrow('Workflows are not available');
    expect(executeWorkflow).not.toHaveBeenCalled();
  });

  it('does not start anything for a user without the proposal privilege', async () => {
    const { create, executeWorkflow } = setup({
      assertCanManage: jest.fn().mockRejectedValue(new Error('Forbidden')),
    });

    await expect(create(input)).rejects.toThrow('Forbidden');
    expect(executeWorkflow).not.toHaveBeenCalled();
  });

  describe('with an action workflow', () => {
    const withAction = {
      ...input,
      proposal: {
        ...input.proposal,
        actionWorkflowId: 'workflow-open-issue',
        actionInput: { repo: 'kibana', title: 'Fix it' },
      },
    };

    it('checks the action, then passes it to the gate', async () => {
      const { create, executeWorkflow, assertActionProposable } = setup();

      await create(withAction);

      expect(assertActionProposable).toHaveBeenCalledWith(
        'workflow-open-issue',
        { repo: 'kibana', title: 'Fix it' },
        'default',
        request
      );
      expect(executeWorkflow).toHaveBeenCalledWith(
        expect.objectContaining({
          workflowId: CREATE_PROPOSAL_WORKFLOW_ID,
          inputs: expect.objectContaining({
            actionWorkflowId: 'workflow-open-issue',
            actionInput: { repo: 'kibana', title: 'Fix it' },
          }),
        })
      );
    });

    it('starts no gate for an action the proposal could not run', async () => {
      const { create, executeWorkflow } = setup({
        assertActionProposable: jest.fn().mockRejectedValue(new Error('actionInput is invalid')),
      });

      await expect(create(withAction)).rejects.toThrow('actionInput is invalid');
      expect(executeWorkflow).not.toHaveBeenCalled();
    });

    it('refuses an action on a to-do, which the analyst carries out themselves', async () => {
      const { create, executeWorkflow, createDirectly } = setup();

      await expect(
        create({ ...withAction, proposal: { ...withAction.proposal, category: 'todo' } })
      ).rejects.toThrow('cannot run action workflow [workflow-open-issue]');
      expect(executeWorkflow).not.toHaveBeenCalled();
      expect(createDirectly).not.toHaveBeenCalled();
    });

    it('passes no action fields for a proposal without one', async () => {
      const { create, executeWorkflow, assertActionProposable } = setup();

      await create(input);

      expect(assertActionProposable).not.toHaveBeenCalled();
      const [{ inputs }] = executeWorkflow.mock.calls[0];
      expect(inputs).not.toHaveProperty('actionWorkflowId');
      expect(inputs).not.toHaveProperty('actionInput');
    });
  });
});
