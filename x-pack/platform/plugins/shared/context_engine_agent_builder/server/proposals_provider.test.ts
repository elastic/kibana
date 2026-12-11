/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import { ProposalAlreadyExistsError } from '@kbn/proposals-plugin/server';
import { createProposalsProvider } from './proposals_provider';

const proposal = {
  id: 'context-engine-review-0123456789abcdef',
  conversationId: 'context-engine:support',
  title: 'Conflict: Fact f-new / Fact f-old',
  comment: 'Both claim the current plan',
  actionWorkflowId: 'system-context-engine-action-resolve-review-item',
  actionInput: { ai_index_id: 'support', winner_id: 'f-new', loser_ids: ['f-old'] },
  confidence: 'high',
};

describe('createProposalsProvider', () => {
  const createProposal = jest.fn();
  const list = jest.fn();
  const releaseGate = jest.fn();
  const assertCanRead = jest.fn();
  const assertCanManage = jest.fn();
  const provider = createProposalsProvider(async () => ({
    createProposal,
    getProposalsService: () => ({ list, releaseGate }),
    getProposalPrivileges: () => ({ assertCanRead, assertCanManage }),
  }));
  const request = httpServerMock.createKibanaRequest();

  beforeEach(() => {
    jest.resetAllMocks();
  });

  describe('create', () => {
    it('creates a gateless Context Engine proposal under the given id', async () => {
      createProposal.mockResolvedValue({ proposal: {} });

      await expect(provider.create({ proposal, spaceId: 'default', request })).resolves.toBe(true);

      expect(createProposal).toHaveBeenCalledWith({
        request,
        spaceId: 'default',
        conversationId: 'context-engine:support',
        proposal: {
          gate: 'none',
          origin: 'context_engine',
          id: proposal.id,
          title: proposal.title,
          comment: proposal.comment,
          actionWorkflowId: proposal.actionWorkflowId,
          actionInput: proposal.actionInput,
          confidence: 'high',
        },
      });
    });

    it('resolves false when the proposal already exists', async () => {
      createProposal.mockRejectedValue(new ProposalAlreadyExistsError('exists'));

      await expect(provider.create({ proposal, spaceId: 'default', request })).resolves.toBe(false);
    });

    it('throws any other failure', async () => {
      createProposal.mockRejectedValue(new Error('forbidden'));

      await expect(provider.create({ proposal, spaceId: 'default', request })).rejects.toThrow(
        'forbidden'
      );
    });
  });

  describe('listPending', () => {
    const args = { conversationId: 'context-engine:support', spaceId: 'default', request };

    it('lists the pending Context Engine proposals of the conversation', async () => {
      list.mockResolvedValue({
        proposals: [{ id: 'p-1', actionInput: { fingerprint: 'a' } }, { id: 'p-2' }],
        total: 2,
      });

      await expect(provider.listPending(args)).resolves.toEqual([
        { id: 'p-1', actionInput: { fingerprint: 'a' } },
        { id: 'p-2', actionInput: {} },
      ]);

      expect(assertCanRead).toHaveBeenCalledWith(request);
      expect(list).toHaveBeenCalledTimes(1);
      expect(list).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'pending',
          conversationId: 'context-engine:support',
          origin: 'context_engine',
          excludeSuperseded: true,
          from: 0,
        }),
        'default',
        request
      );
    });

    it('reads every page', async () => {
      const page = Array.from({ length: 100 }, (_, index) => ({ id: `p-${index}` }));
      list
        .mockResolvedValueOnce({ proposals: page, total: 101 })
        .mockResolvedValueOnce({ proposals: [{ id: 'p-100' }], total: 101 });

      await expect(provider.listPending(args)).resolves.toHaveLength(101);

      expect(list).toHaveBeenLastCalledWith(
        expect.objectContaining({ from: 100 }),
        'default',
        request
      );
    });

    it('lists nothing for a user who may not read proposals', async () => {
      assertCanRead.mockRejectedValue(new Error('forbidden'));

      await expect(provider.listPending(args)).rejects.toThrow('forbidden');

      expect(list).not.toHaveBeenCalled();
    });
  });

  describe('dismiss', () => {
    const args = { id: 'p-1', rationale: 'Outdated', spaceId: 'default', request };

    it('dismisses the proposal with the rationale', async () => {
      await provider.dismiss(args);

      expect(releaseGate).toHaveBeenCalledWith('p-1', {
        approved: false,
        dismissReason: 'other',
        rationale: 'Outdated',
        spaceId: 'default',
        request,
      });
    });

    it('dismisses nothing for a user who may not manage proposals', async () => {
      assertCanManage.mockRejectedValue(new Error('forbidden'));

      await expect(provider.dismiss(args)).rejects.toThrow('forbidden');

      expect(releaseGate).not.toHaveBeenCalled();
    });
  });
});
