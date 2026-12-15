/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import type { MaintenancePendingReview } from '../../common/step_types/gather_maintenance';
import type { DreamedKi } from '../dreaming/dreamed_ki';
import { ProposalsError, type ProposalOutcome, type ProposalState } from '../proposals/provider';
import { getReviewItemOutcome, listReviewItems, resolveReviewItem } from './review_queue';
import { reviewProposalOf } from './review_proposals';

const fact = (id: string, overrides: Partial<DreamedKi> = {}): DreamedKi => ({
  id,
  type: 'fact.plan',
  title: `Fact ${id}`,
  content: `Fact ${id}.`,
  updated_at: '2026-12-01T00:00:00.000Z',
  ...overrides,
});

const older = fact('f-old');
const newer = fact('f-new');
const kis = new Map([older, newer].map((ki) => [ki.id, ki]));

const proposalOf = (
  outcome: ProposalOutcome = 'pending',
  review: Partial<MaintenancePendingReview> = {},
  aiIndexId = 'support'
): ProposalState => {
  const proposal = reviewProposalOf(
    {
      review: {
        kind: 'changed',
        ids: ['f-old', 'f-new'],
        trigger: 'policy',
        confidence: 'high',
        reason: 'The value changed: Upgraded',
        proposed: { winner_id: 'f-new', loser_ids: ['f-old'] },
        ...review,
      },
      text: { content: 'Plan is Pro, up from Basic.' },
    },
    kis,
    { aiIndexId, spaceId: 'default' }
  );
  if (!proposal) {
    throw new Error('Expected a proposal');
  }
  return { id: proposal.id, actionInput: proposal.actionInput, outcome };
};

describe('review queue', () => {
  const listPending = jest.fn();
  const get = jest.fn();
  const revise = jest.fn();
  const approve = jest.fn();
  const latestByIds = jest.fn();
  const request = httpServerMock.createKibanaRequest();
  const context = {
    provider: { create: jest.fn(), listPending, get, revise, approve, dismiss: jest.fn() },
    aiIndexId: 'support',
    spaceId: 'default',
    request,
  };

  beforeEach(() => {
    jest.resetAllMocks();
    latestByIds.mockResolvedValue(kis);
  });

  describe('listReviewItems', () => {
    it('lists a changed value with the facts as they are stored now', async () => {
      const proposal = proposalOf();
      listPending.mockResolvedValue([proposal]);

      await expect(listReviewItems(context, { latestByIds })).resolves.toEqual({
        total: 1,
        items: [
          {
            id: proposal.id,
            kind: 'changed',
            reason: 'The value changed: Upgraded',
            status: 'pending',
            suggested_id: 'f-new',
            suggested_content: 'Plan is Pro, up from Basic.',
            items: [
              {
                id: 'f-new',
                title: 'Fact f-new',
                content: 'Fact f-new.',
                updated_at: '2026-12-01T00:00:00.000Z',
              },
              {
                id: 'f-old',
                title: 'Fact f-old',
                content: 'Fact f-old.',
                updated_at: '2026-12-01T00:00:00.000Z',
              },
            ],
          },
        ],
      });
      expect(listPending).toHaveBeenCalledWith({
        spaceId: 'default',
        request,
        conversationId: 'context-engine:support',
      });
      expect(latestByIds).toHaveBeenCalledWith(['f-new', 'f-old']);
    });

    it('leaves out merges, other AI indices and proposals it cannot read', async () => {
      listPending.mockResolvedValue([
        proposalOf('pending', { kind: 'merge' }),
        proposalOf('pending', {}, 'sales'),
        { id: 'p-other', actionInput: { ai_index_id: 'support' }, outcome: 'pending' },
        proposalOf('pending', { kind: 'conflict' }),
      ]);

      const { items, total } = await listReviewItems(context, { latestByIds });

      expect(total).toBe(1);
      expect(items.map(({ kind }) => kind)).toEqual(['conflict']);
    });

    it('marks a review item whose fact changed or is gone as outdated', async () => {
      listPending.mockResolvedValue([proposalOf()]);

      latestByIds.mockResolvedValue(
        new Map([
          ['f-old', older],
          ['f-new', { ...newer, content: 'Plan is Enterprise.' }],
        ])
      );
      const changed = await listReviewItems(context, { latestByIds });
      expect(changed.items[0]).toMatchObject({ status: 'outdated' });
      expect(changed.items[0].items).toHaveLength(2);

      latestByIds.mockResolvedValue(new Map([['f-new', newer]]));
      const gone = await listReviewItems(context, { latestByIds });
      expect(gone.items[0]).toMatchObject({ status: 'outdated' });
      expect(gone.items[0].items.map(({ id }) => id)).toEqual(['f-new']);
    });

    it('marks a review item a person already picked for as resolving', async () => {
      listPending.mockResolvedValue([proposalOf('deciding')]);

      const { items } = await listReviewItems(context, { latestByIds });

      expect(items[0]).toMatchObject({ status: 'resolving' });
    });

    it('lists the first 50 and counts them all', async () => {
      const proposal = proposalOf();
      listPending.mockResolvedValue(
        Array.from({ length: 60 }, (_, index) => ({ ...proposal, id: `p-${index}` }))
      );

      const { items, total } = await listReviewItems(context, { latestByIds });

      expect(items).toHaveLength(50);
      expect(total).toBe(60);
    });
  });

  describe('getReviewItemOutcome', () => {
    it.each([
      ['pending', 'pending'],
      ['deciding', 'resolving'],
      ['succeeded', 'resolved'],
      ['closed', 'closed'],
    ] as const)('reads a %s proposal as %s', async (outcome, expected) => {
      get.mockResolvedValue(proposalOf(outcome));

      await expect(getReviewItemOutcome(context, 'p-1')).resolves.toEqual({ outcome: expected });
      expect(get).toHaveBeenCalledWith({
        spaceId: 'default',
        request,
        id: 'p-1',
        conversationId: 'context-engine:support',
      });
    });

    it('says why a pick failed', async () => {
      get.mockResolvedValue({ ...proposalOf('failed'), error: 'one of its items changed' });

      await expect(getReviewItemOutcome(context, 'p-1')).resolves.toEqual({
        outcome: 'failed',
        error: 'one of its items changed',
      });
    });

    it.each([
      ['nothing is under the id', undefined],
      ['the proposal is a merge', proposalOf('pending', { kind: 'merge' })],
      ['the proposal is of another AI index', proposalOf('pending', {}, 'sales')],
    ])('finds nothing when %s', async (_, proposal) => {
      get.mockResolvedValue(proposal);

      await expect(getReviewItemOutcome(context, 'p-1')).resolves.toBeUndefined();
    });
  });

  describe('resolveReviewItem', () => {
    it('approves the proposal as it is when the suggested fact is picked', async () => {
      get.mockResolvedValue(proposalOf());

      await expect(resolveReviewItem(context, 'p-1', 'f-new')).resolves.toEqual({ id: 'p-1' });

      expect(revise).not.toHaveBeenCalled();
      expect(approve).toHaveBeenCalledWith({ spaceId: 'default', request, id: 'p-1' });
    });

    it('revises the proposal to keep the other fact, and approves the revision', async () => {
      get.mockResolvedValue(proposalOf());
      revise.mockResolvedValue('p-2');

      await expect(resolveReviewItem(context, 'p-1', 'f-old')).resolves.toEqual({ id: 'p-2' });

      expect(revise).toHaveBeenCalledWith({
        spaceId: 'default',
        request,
        id: 'p-1',
        actionInput: { keep_id: 'f-old' },
      });
      expect(approve).toHaveBeenCalledWith({ spaceId: 'default', request, id: 'p-2' });
    });

    it('does not revise again a proposal that already keeps the picked fact', async () => {
      const proposal = proposalOf();
      get.mockResolvedValue({
        ...proposal,
        actionInput: { ...proposal.actionInput, keep_id: 'f-old' },
      });

      await expect(resolveReviewItem(context, 'p-2', 'f-old')).resolves.toEqual({ id: 'p-2' });

      expect(revise).not.toHaveBeenCalled();
      expect(approve).toHaveBeenCalledWith({ spaceId: 'default', request, id: 'p-2' });
    });

    it('leaves the revision behind when approving it fails, and a later pick replaces its choice', async () => {
      const proposal = proposalOf();
      get.mockResolvedValue(proposal);
      revise.mockResolvedValue('p-2');
      approve.mockRejectedValueOnce(new ProposalsError('conflict', 'The proposal changed'));

      await expect(resolveReviewItem(context, 'p-1', 'f-old')).rejects.toMatchObject({
        reason: 'conflict',
      });

      get.mockResolvedValue({
        ...proposal,
        id: 'p-2',
        actionInput: { ...proposal.actionInput, keep_id: 'f-old' },
      });
      revise.mockResolvedValue('p-3');

      await expect(resolveReviewItem(context, 'p-2', 'f-new')).resolves.toEqual({ id: 'p-3' });

      expect(revise).toHaveBeenLastCalledWith({
        spaceId: 'default',
        request,
        id: 'p-2',
        actionInput: { keep_id: 'f-new' },
      });
      expect(approve).toHaveBeenLastCalledWith({ spaceId: 'default', request, id: 'p-3' });
    });

    it('refuses a fact that is not part of the review item', async () => {
      get.mockResolvedValue(proposalOf());

      await expect(resolveReviewItem(context, 'p-1', 'f-other')).rejects.toEqual(
        new ProposalsError('invalid', 'keep_id must name one of the facts of the review item')
      );
      expect(approve).not.toHaveBeenCalled();
    });

    it('refuses a review item that no longer waits for a decision', async () => {
      get.mockResolvedValue(proposalOf('deciding'));

      await expect(resolveReviewItem(context, 'p-1', 'f-new')).rejects.toMatchObject({
        reason: 'conflict',
      });
      expect(approve).not.toHaveBeenCalled();
    });

    it('refuses a merge and an unknown id', async () => {
      get.mockResolvedValue(proposalOf('pending', { kind: 'merge' }));
      await expect(resolveReviewItem(context, 'p-1', 'f-new')).rejects.toMatchObject({
        reason: 'not_found',
      });

      get.mockResolvedValue(undefined);
      await expect(resolveReviewItem(context, 'p-1', 'f-new')).rejects.toMatchObject({
        reason: 'not_found',
      });
      expect(approve).not.toHaveBeenCalled();
    });
  });
});
