/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { findKiRevision, putKiRevision } from '../ai_indices/ki_revision';
import { softDeleteKi } from '../ai_indices/ki_write';
import type { DreamedKi } from '../dreaming/dreamed_ki';
import { relationshipId, relationshipKey } from '../dreaming/ids';
import { applyReviewDecision } from './apply_review_decision';
import type { MaintenanceReader } from './reader';
import { fingerprintOf, type ReviewItem } from './review_items';

jest.mock('../ai_indices/ki_revision', () => ({
  ...jest.requireActual('../ai_indices/ki_revision'),
  findKiRevision: jest.fn(),
  putKiRevision: jest.fn(),
}));
jest.mock('../ai_indices/ki_write', () => ({
  ...jest.requireActual('../ai_indices/ki_write'),
  softDeleteKi: jest.fn(),
}));

const dest = { type: 'index' as const, value: 'ai-index-idx-a' };
const writer = {
  uri: 'workflow://system-context-engine-action-resolve-review-item',
  metadata: { space_id: 'default' },
};
const personEdited = { 'memory.edited_by': 'api://context_engine.ki.update' };
const stored = new Map<string, DreamedKi>();

const fact = (id: string, overrides: Partial<DreamedKi> = {}): DreamedKi => ({
  id,
  type: 'fact.plan',
  title: `Fact ${id}`,
  content: `Fact ${id}.`,
  references: [{ uri: `ki://m-${id}`, relation: 'derived_from' }],
  attributes: { 'memory.number_of_occurrences': 1 },
  ...overrides,
});

/** A review item that proposes `f-new` over `f-old`, as the items are now. */
const held = (overrides: Partial<ReviewItem> = {}): ReviewItem => ({
  kind: 'conflict',
  reason: 'Both claim the current plan',
  winnerId: 'f-new',
  loserIds: ['f-old'],
  text: {},
  fingerprint: fingerprintOf(['f-new', 'f-old'].flatMap((id) => stored.get(id) ?? [])),
  ...overrides,
});

const reader: Pick<MaintenanceReader, 'latestByIds' | 'citing'> = {
  latestByIds: async (ids) =>
    new Map(
      ids.flatMap((id) => {
        const ki = stored.get(id);
        return ki ? [[id, ki] as const] : [];
      })
    ),
  citing: async (uris) =>
    [...stored.values()].filter(
      ({ type, references = [] }) =>
        type === 'memory.relationship' && references.some(({ uri }) => uris.includes(uri))
    ),
};

const decide = (reviewItem: ReviewItem, keepId?: string) =>
  applyReviewDecision(
    {
      esClient: elasticsearchServiceMock.createElasticsearchClient(),
      reader,
      aiIndexId: 'a',
      dest,
      spaceId: 'default',
      writer,
    },
    reviewItem,
    keepId
  );

const writtenDocuments = (): DreamedKi[] =>
  jest.mocked(putKiRevision).mock.calls.map(([{ document }]) => document as DreamedKi);
const deletedIds = (): string[] => jest.mocked(softDeleteKi).mock.calls.map(([, { kiId }]) => kiId);

describe('applyReviewDecision', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    stored.clear();
    stored.set('f-old', fact('f-old', { attributes: personEdited }));
    stored.set('f-new', fact('f-new'));
    jest.mocked(findKiRevision).mockImplementation(async ({ kiId }) => {
      const source = stored.get(kiId);
      return source
        ? { index: dest.value, documentId: kiId, seqNo: 1, primaryTerm: 1, source }
        : undefined;
    });
    jest.mocked(putKiRevision).mockResolvedValue(undefined);
    jest.mocked(softDeleteKi).mockImplementation(async (_, { kiId }) => ({
      id: kiId,
      deletedRelationshipIds: [],
    }));
  });

  it('applies a conflict: the proposed winner supersedes the other, even one a person edited', async () => {
    const result = await decide(held());

    expect(result).toEqual({ status: 'resolved', keptId: 'f-new', tombstonedIds: ['f-old'] });
    expect(writtenDocuments()).toEqual([
      expect.objectContaining({
        id: 'f-new',
        content: 'Fact f-new.',
        references: [
          { uri: 'ki://m-f-new', relation: 'derived_from' },
          { uri: 'ki://f-old', relation: 'supersedes' },
        ],
        attributes: expect.objectContaining({
          'memory.edited_by': writer.uri,
          'memory.edited_at': expect.any(String),
        }),
      }),
    ]);
    expect(deletedIds()).toEqual(['f-old']);
    expect(softDeleteKi).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ kiId: 'f-old', deleteLinkedRelationships: true })
    );
  });

  it('applies a changed value: the winner takes the proposed content and the history of the other', async () => {
    const result = await decide(
      held({ kind: 'changed', text: { content: 'Plan is Pro, up from Basic.' } })
    );

    expect(result.status).toBe('resolved');
    expect(writtenDocuments()).toEqual([
      expect.objectContaining({
        id: 'f-new',
        content: 'Plan is Pro, up from Basic.',
        attributes: expect.objectContaining({ 'memory.number_of_occurrences': 2 }),
        references: [
          { uri: 'ki://m-f-new', relation: 'derived_from' },
          { uri: 'ki://m-f-old', relation: 'derived_from' },
          { uri: 'ki://f-old', relation: 'supersedes' },
        ],
      }),
    ]);
  });

  it('applies a merge into an item a person edited, moving the relationships of the absorbed one', async () => {
    stored.set('f-new', fact('f-new', { attributes: personEdited }));
    stored.set('e-1', { id: 'e-1', type: 'entity.plan', title: 'Pro' });
    const key = relationshipKey('f-old', 'about', 'e-1');
    stored.set(relationshipId(key), {
      id: relationshipId(key),
      type: 'memory.relationship',
      title: 'Fact f-old about Pro',
      attributes: { 'memory.key': key, 'relationship.relation': 'about' },
      references: [
        { uri: 'ki://f-old', relation: 'relates_to', description: 'from' },
        { uri: 'ki://e-1', relation: 'relates_to', description: 'to' },
      ],
    });

    const result = await decide(
      held({ kind: 'merge', text: { title: 'Plan', content: 'Plan is Pro.' } })
    );

    expect(result.status).toBe('resolved');
    expect(writtenDocuments().map(({ id: kiId, title }) => [kiId, title])).toEqual([
      ['f-new', 'Plan'],
      [relationshipId(relationshipKey('f-new', 'about', 'e-1')), 'Plan about Pro'],
    ]);
    expect(deletedIds()).toEqual(['f-old']);
  });

  it('keeps the item a person chose as written and tombstones the other', async () => {
    const result = await decide(
      held({ kind: 'changed', text: { content: 'Plan is Pro, up from Basic.' } }),
      'f-old'
    );

    expect(result).toEqual({ status: 'resolved', keptId: 'f-old', tombstonedIds: ['f-new'] });
    expect(writtenDocuments()).toEqual([
      expect.objectContaining({ id: 'f-old', content: 'Fact f-old.' }),
    ]);
    expect(deletedIds()).toEqual(['f-new']);
  });

  it('applies the proposed change when the item a person chose is the winner', async () => {
    const result = await decide(
      held({ kind: 'changed', text: { content: 'Plan is Pro, up from Basic.' } }),
      'f-new'
    );

    expect(result).toEqual({ status: 'resolved', keptId: 'f-new', tombstonedIds: ['f-old'] });
    expect(writtenDocuments()).toEqual([
      expect.objectContaining({ id: 'f-new', content: 'Plan is Pro, up from Basic.' }),
    ]);
    expect(deletedIds()).toEqual(['f-old']);
  });

  it('decides nothing once an item says something else', async () => {
    const reviewItem = held({ kind: 'changed', text: { content: 'Plan is Pro, up from Basic.' } });
    stored.set('f-old', fact('f-old', { content: 'Plan is Free.' }));

    const stale = {
      status: 'stale',
      reason: 'one of its items changed after the change was proposed',
    };

    expect(await decide(reviewItem)).toEqual(stale);
    expect(await decide(reviewItem, 'f-new')).toEqual(stale);
    expect(putKiRevision).not.toHaveBeenCalled();
    expect(softDeleteKi).not.toHaveBeenCalled();
  });

  it('reports a review item whose item was deleted as stale', async () => {
    const reviewItem = held();
    stored.set('f-old', fact('f-old', { governance: { lifecycle: { status: 'deleted' } } }));

    expect(await decide(reviewItem)).toEqual({
      status: 'stale',
      reason: 'one of its items no longer exists',
    });
  });

  it('reports a review item of items one user owns as stale', async () => {
    stored.set('f-old', fact('f-old', { user_id: 'u-1' }));

    expect(await decide(held())).toEqual({
      status: 'stale',
      reason: 'one of its items belongs to one user',
    });
  });

  it('decides nothing when a relationship of one user links an item to remove', async () => {
    stored.set('e-1', { id: 'e-1', type: 'entity.plan', title: 'Pro' });
    const key = relationshipKey('f-old', 'about', 'e-1');
    stored.set(relationshipId(key), {
      id: relationshipId(key),
      type: 'memory.relationship',
      title: 'Fact f-old about Pro',
      user_id: 'u-1',
      attributes: { 'memory.key': key, 'relationship.relation': 'about' },
      references: [
        { uri: 'ki://f-old', relation: 'relates_to', description: 'from' },
        { uri: 'ki://e-1', relation: 'relates_to', description: 'to' },
      ],
    });
    const stale = {
      status: 'stale',
      reason: 'a relationship that belongs to one user links an item to remove',
    };

    expect(await decide(held())).toEqual(stale);
    expect(await decide(held({ kind: 'merge', text: { content: 'Plan is Pro.' } }))).toEqual(stale);
    expect(putKiRevision).not.toHaveBeenCalled();
    expect(softDeleteKi).not.toHaveBeenCalled();

    expect((await decide(held(), 'f-old')).status).toBe('resolved');
  });

  it('rejects a keep_id that is not one of the items', async () => {
    expect(await decide(held(), 'f-other')).toEqual({
      status: 'invalid',
      reason: 'keep_id must name one of its items',
    });
    expect(putKiRevision).not.toHaveBeenCalled();
  });
});
