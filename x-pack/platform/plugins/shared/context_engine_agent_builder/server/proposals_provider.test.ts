/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import { ProposalsError } from '@kbn/context-engine-plugin/server';
import {
  ProposalAlreadyExistsError,
  ProposalConflictError,
  ProposalForbiddenError,
  ProposalNotFoundError,
} from '@kbn/proposals-plugin/server';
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
  const get = jest.fn();
  const revise = jest.fn();
  const releaseGate = jest.fn();
  const assertCanRead = jest.fn();
  const assertCanManage = jest.fn();
  const provider = createProposalsProvider(async () => ({
    createProposal,
    getProposalsService: () => ({ list, get, revise, releaseGate }),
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
        proposals: [
          { id: 'p-1', status: 'pending', actionInput: { fingerprint: 'a' } },
          { id: 'p-2', status: 'pending', gateReleasedAt: '2026-12-14T00:00:00.000Z' },
        ],
        total: 2,
      });

      await expect(provider.listPending(args)).resolves.toEqual([
        { id: 'p-1', actionInput: { fingerprint: 'a' }, outcome: 'pending' },
        { id: 'p-2', actionInput: {}, outcome: 'deciding' },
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
      const page = Array.from({ length: 100 }, (_, index) => ({
        id: `p-${index}`,
        status: 'pending',
      }));
      list
        .mockResolvedValueOnce({ proposals: page, total: 101 })
        .mockResolvedValueOnce({ proposals: [{ id: 'p-100', status: 'pending' }], total: 101 });

      await expect(provider.listPending(args)).resolves.toHaveLength(101);

      expect(list).toHaveBeenLastCalledWith(
        expect.objectContaining({ from: 100 }),
        'default',
        request
      );
    });

    it('lists nothing for a user who may not read proposals', async () => {
      assertCanRead.mockRejectedValue(new ProposalForbiddenError('no read'));

      await expect(provider.listPending(args)).rejects.toEqual(
        new ProposalsError('forbidden', 'no read')
      );

      expect(list).not.toHaveBeenCalled();
    });
  });

  describe('get', () => {
    const args = {
      id: 'p-1',
      conversationId: 'context-engine:support',
      spaceId: 'default',
      request,
    };
    const stored = {
      id: 'p-1',
      origin: 'context_engine',
      conversationId: 'context-engine:support',
      actionInput: { winner_id: 'f-new' },
    };

    it.each([
      [{ status: 'pending' }, { outcome: 'pending' }],
      [{ status: 'pending', decision: 'approved' }, { outcome: 'deciding' }],
      [{ status: 'executing', decision: 'approved' }, { outcome: 'deciding' }],
      [{ status: 'succeeded', decision: 'approved' }, { outcome: 'succeeded' }],
      [
        { status: 'failed', decision: 'approved', executionError: 'an item changed' },
        { outcome: 'failed', error: 'an item changed' },
      ],
      [{ status: 'no_action', decision: 'dismissed' }, { outcome: 'closed' }],
      [{ status: 'superseded' }, { outcome: 'closed' }],
    ])('reads where a proposal stands: %j', async (fields, expected) => {
      get.mockResolvedValue({ ...stored, ...fields });

      await expect(provider.get(args)).resolves.toEqual({
        id: 'p-1',
        actionInput: { winner_id: 'f-new' },
        ...expected,
      });
      expect(assertCanRead).toHaveBeenCalledWith(request);
    });

    it.each([
      ['another conversation', { conversationId: 'context-engine:sales' }],
      ['another feature', { origin: 'security' }],
    ])('finds nothing for a proposal of %s', async (_, fields) => {
      get.mockResolvedValue({ ...stored, status: 'pending', ...fields });

      await expect(provider.get(args)).resolves.toBeUndefined();
    });

    it('finds nothing under an unknown id', async () => {
      get.mockRejectedValue(new ProposalNotFoundError('p-1'));

      await expect(provider.get(args)).resolves.toBeUndefined();
    });
  });

  describe('revise', () => {
    const args = { id: 'p-1', actionInput: { keep_id: 'f-old' }, spaceId: 'default', request };

    it('revises the action input and resolves the id of the revision', async () => {
      revise.mockResolvedValue({ proposalId: 'p-2', revision: 2 });

      await expect(provider.revise(args)).resolves.toBe('p-2');

      expect(assertCanManage).toHaveBeenCalledWith(request);
      expect(revise).toHaveBeenCalledWith(
        { id: 'p-1', actionInput: { keep_id: 'f-old' } },
        'default',
        request
      );
    });

    it('reports a proposal that was decided in the meantime as a conflict', async () => {
      revise.mockRejectedValue(new ProposalConflictError('already decided'));

      await expect(provider.revise(args)).rejects.toEqual(
        new ProposalsError('conflict', 'already decided')
      );
    });
  });

  describe('approve', () => {
    const args = { id: 'p-1', spaceId: 'default', request };

    it('approves the proposal as the user behind the request', async () => {
      await provider.approve(args);

      expect(releaseGate).toHaveBeenCalledWith('p-1', {
        approved: true,
        spaceId: 'default',
        request,
        fastResume: true,
      });
    });

    it('approves nothing for a user who may not manage proposals', async () => {
      assertCanManage.mockRejectedValue(new ProposalForbiddenError('no manage'));

      await expect(provider.approve(args)).rejects.toEqual(
        new ProposalsError('forbidden', 'no manage')
      );

      expect(releaseGate).not.toHaveBeenCalled();
    });

    it('reports an unknown proposal as not found', async () => {
      releaseGate.mockRejectedValue(new ProposalNotFoundError('p-1'));

      await expect(provider.approve(args)).rejects.toEqual(
        new ProposalsError('not_found', 'Proposal [p-1] not found')
      );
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
      assertCanManage.mockRejectedValue(new ProposalForbiddenError('Missing manage_proposals'));

      await expect(provider.dismiss(args)).rejects.toEqual(
        new ProposalsError('forbidden', 'Missing manage_proposals')
      );

      expect(releaseGate).not.toHaveBeenCalled();
    });

    it('says when the proposal was decided in the meantime', async () => {
      releaseGate.mockRejectedValue(new ProposalConflictError('Proposal [p-1] is not pending'));

      await expect(provider.dismiss(args)).rejects.toEqual(
        new ProposalsError('conflict', 'Proposal [p-1] is not pending')
      );
    });
  });
});
