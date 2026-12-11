/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import type { ProposalsPluginStart } from '@kbn/proposals-plugin/server';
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
  const provider = createProposalsProvider(
    async () => ({ createProposal }) as unknown as ProposalsPluginStart
  );
  const request = httpServerMock.createKibanaRequest();

  beforeEach(() => {
    jest.clearAllMocks();
  });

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
