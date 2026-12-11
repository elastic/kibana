/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import type { MaintenancePendingReview } from '../../common/step_types/gather_maintenance';
import type { DreamedKi } from '../dreaming/dreamed_ki';
import type { MaintenanceHeldChange } from './resolve_changes';
import { fingerprintOf } from './review_items';
import { proposeReviewItems, reviewProposalOf } from './review_proposals';

const restricted = { kibana: { privileges: [{ space: 'default', name: ['a'], count: 1 }] } };

const fact = (id: string, overrides: Partial<DreamedKi> = {}): DreamedKi => ({
  id,
  type: 'fact.plan',
  title: `Fact ${id}`,
  content: `Fact ${id}.`,
  ...overrides,
});

const older = fact('f-old');
const newer = fact('f-new');
const kis = new Map([older, newer].map((ki) => [ki.id, ki]));
const scope = { aiIndexId: 'support', spaceId: 'default' };

const held = (
  text: MaintenanceHeldChange['text'] = {},
  overrides: Partial<MaintenancePendingReview> = {}
): MaintenanceHeldChange => ({
  review: {
    kind: 'changed',
    ids: ['f-old', 'f-new'],
    trigger: 'policy',
    confidence: 'high',
    reason: 'The value changed: Upgraded',
    proposed: { winner_id: 'f-new', loser_ids: ['f-old'] },
    ...overrides,
  },
  text,
});

describe('reviewProposalOf', () => {
  it('builds a proposal that runs the resolve action with the proposed change', () => {
    const proposal = reviewProposalOf(held({ content: 'Plan is Pro, up from Basic.' }), kis, scope);

    expect(proposal).toEqual({
      id: expect.stringMatching(/^context-engine-review-[0-9a-f]{16}$/),
      conversationId: 'context-engine:support',
      title: 'Changed value: Fact f-new / Fact f-old',
      comment: [
        'The value changed: Upgraded',
        '**Keep:** Fact f-new (`f-new`)',
        '> Fact f-new.',
        '**Remove:** Fact f-old (`f-old`)',
        '> Fact f-old.',
        '**The kept one would say:**',
        '> Plan is Pro, up from Basic.',
      ].join('\n\n'),
      actionWorkflowId: 'system-context-engine-action-resolve-review-item',
      actionInput: {
        ai_index_id: 'support',
        kind: 'changed',
        trigger: 'policy',
        confidence: 'high',
        reason: 'The value changed: Upgraded',
        winner_id: 'f-new',
        loser_ids: ['f-old'],
        content: ['Plan is Pro, up from Basic.'],
        fingerprint: fingerprintOf([newer, older]),
      },
      confidence: 'high',
    });
  });

  it('carries long content in parts and keeps the comment within the limit', () => {
    const content = 'x'.repeat(12000);

    const proposal = reviewProposalOf(held({ content }), kis, scope);

    expect(proposal?.actionInput.content).toEqual([
      'x'.repeat(5000),
      'x'.repeat(5000),
      'x'.repeat(2000),
    ]);
    expect(proposal?.comment.length).toBeLessThanOrEqual(8192);
  });

  it('gets the same id for the same items, and another once one changes or in another space', () => {
    const id = reviewProposalOf(held(), kis, scope)?.id;
    const changed = new Map(kis).set('f-old', fact('f-old', { content: 'Plan is Basic.' }));

    expect(reviewProposalOf(held({ content: 'Other text.' }), kis, scope)?.id).toBe(id);
    expect(reviewProposalOf(held(), changed, scope)?.id).not.toBe(id);
    expect(reviewProposalOf(held(), kis, { ...scope, spaceId: 'other' })?.id).not.toBe(id);
    expect(reviewProposalOf(held(), kis, { ...scope, aiIndexId: 'sales' })?.id).not.toBe(id);
  });

  it('proposes nothing for a change a person could not decide', () => {
    const withUserItem = new Map(kis).set('f-old', fact('f-old', { user_id: 'u-1' }));
    const withRestrictedItem = new Map(kis).set(
      'f-old',
      fact('f-old', { permissions: restricted })
    );

    expect(reviewProposalOf(held({}, { kind: 'lost_sources' }), kis, scope)).toBeUndefined();
    expect(reviewProposalOf(held({}, { proposed: undefined }), kis, scope)).toBeUndefined();
    expect(reviewProposalOf(held(), new Map([['f-new', newer]]), scope)).toBeUndefined();
    expect(reviewProposalOf(held(), withUserItem, scope)).toBeUndefined();
    expect(reviewProposalOf(held(), withRestrictedItem, scope)).toBeUndefined();
  });
});

describe('proposeReviewItems', () => {
  it('creates a proposal for each change and counts the ones that were new', async () => {
    const create = jest.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const request = httpServerMock.createKibanaRequest();

    const created = await proposeReviewItems(
      { create },
      { ...scope, request },
      [held(), held({ content: 'Other text.' }), held({}, { kind: 'lost_sources' })],
      kis
    );

    expect(created).toBe(1);
    expect(create).toHaveBeenCalledTimes(2);
    expect(create).toHaveBeenCalledWith({
      spaceId: 'default',
      request,
      proposal: expect.objectContaining({ conversationId: 'context-engine:support' }),
    });
  });
});
