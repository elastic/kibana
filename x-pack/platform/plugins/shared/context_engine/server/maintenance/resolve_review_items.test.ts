/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import type { ReviewItemResolution } from '../../common/http_api/review_items';
import type { MaintenancePendingReview } from '../../common/step_types/gather_maintenance';
import { findKiRevision, putKiRevision } from '../ai_indices/ki_revision';
import { softDeleteKi } from '../ai_indices/ki_write';
import type { DreamedKi } from '../dreaming/dreamed_ki';
import { relationshipId, relationshipKey } from '../dreaming/ids';
import type { MaintenanceReader } from './reader';
import type { MaintenanceText } from './resolve_changes';
import { resolveReviewItems } from './resolve_review_items';
import { reviewItemOf } from './review_items';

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
const writer = { uri: 'api://context_engine.ki.review', metadata: { space_id: 'default' } };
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

/** Stores a review item that proposes `f-new` over `f-old`, and returns its id. */
const hold = (
  text: MaintenanceText = {},
  overrides: Partial<MaintenancePendingReview> = {}
): string => {
  const reviewItem = reviewItemOf(
    {
      review: {
        kind: 'conflict',
        ids: ['f-old', 'f-new'],
        trigger: 'person_edited',
        confidence: 'high',
        reason: 'Both claim the current plan',
        proposed: { winner_id: 'f-new', loser_ids: ['f-old'] },
        ...overrides,
      },
      text,
    },
    stored,
    'default'
  )!;
  stored.set(reviewItem.id, reviewItem.build(undefined) as DreamedKi);
  return reviewItem.id;
};

const reader: Pick<MaintenanceReader, 'latestByIds' | 'citing'> = {
  latestByIds: async (ids) =>
    new Map(ids.flatMap((id) => (stored.has(id) ? [[id, stored.get(id)!] as const] : []))),
  citing: async (uris) =>
    [...stored.values()].filter(
      ({ type, references = [] }) =>
        type === 'memory.relationship' && references.some(({ uri }) => uris.includes(uri))
    ),
};

const resolve = (...resolutions: ReviewItemResolution[]) =>
  resolveReviewItems(
    {
      esClient: elasticsearchServiceMock.createElasticsearchClient(),
      reader,
      aiIndexId: 'a',
      dest,
      spaceId: 'default',
      writer,
    },
    resolutions
  );

const writtenDocuments = (): DreamedKi[] =>
  jest.mocked(putKiRevision).mock.calls.map(([{ document }]) => document as DreamedKi);
const deletedIds = (): string[] => jest.mocked(softDeleteKi).mock.calls.map(([, { kiId }]) => kiId);

describe('resolveReviewItems', () => {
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
      deletedReviewItemIds: [],
    }));
  });

  it('accepts a conflict: the proposed winner supersedes the other, even one a person edited', async () => {
    const id = hold();

    const results = await resolve({ id, decision: 'accept' });

    expect(results).toEqual([
      { id, status: 'resolved', kept_id: 'f-new', tombstoned_ids: ['f-old'] },
    ]);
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
    expect(deletedIds()).toEqual(['f-old', id]);
    expect(softDeleteKi).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ kiId: 'f-old', deleteLinkedRelationships: true })
    );
  });

  it('accepts a changed value: the winner takes the proposed content and the history of the other', async () => {
    const id = hold({ content: 'Plan is Pro, up from Basic.' }, { kind: 'changed' });

    const results = await resolve({ id, decision: 'accept' });

    expect(results[0].status).toBe('resolved');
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

  it('accepts a merge into an item a person edited, moving the relationships of the absorbed one', async () => {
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
    const id = hold({ title: 'Plan', content: 'Plan is Pro.' }, { kind: 'merge' });

    const results = await resolve({ id, decision: 'accept' });

    expect(results[0].status).toBe('resolved');
    expect(writtenDocuments().map(({ id: kiId, title }) => [kiId, title])).toEqual([
      ['f-new', 'Plan'],
      [relationshipId(relationshipKey('f-new', 'about', 'e-1')), 'Plan about Pro'],
    ]);
    expect(deletedIds()).toEqual(['f-old', id]);
  });

  it('keeps the item a person chose as written and tombstones the other', async () => {
    const id = hold({ content: 'Plan is Pro, up from Basic.' }, { kind: 'changed' });

    const results = await resolve({ id, decision: 'keep', keep_id: 'f-old' });

    expect(results).toEqual([
      { id, status: 'resolved', kept_id: 'f-old', tombstoned_ids: ['f-new'] },
    ]);
    expect(writtenDocuments()).toEqual([
      expect.objectContaining({ id: 'f-old', content: 'Fact f-old.' }),
    ]);
    expect(deletedIds()).toEqual(['f-new', id]);
  });

  it('dismisses a review item without changing its items', async () => {
    const id = hold();

    const results = await resolve({ id, decision: 'dismiss' });

    expect(results).toEqual([{ id, status: 'dismissed' }]);
    expect(putKiRevision).not.toHaveBeenCalled();
    expect(deletedIds()).toEqual([id]);
    expect(softDeleteKi).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ kiId: id, deleteLinkedRelationships: false })
    );
  });

  it('does not accept a proposal once an item says something else, but still keeps one', async () => {
    const id = hold({ content: 'Plan is Pro, up from Basic.' }, { kind: 'changed' });
    stored.set('f-old', fact('f-old', { content: 'Plan is Free.' }));

    const accepted = await resolve({ id, decision: 'accept' });
    expect(accepted).toEqual([
      { id, status: 'stale', reason: 'one of its items changed after the change was proposed' },
    ]);
    expect(putKiRevision).not.toHaveBeenCalled();
    expect(softDeleteKi).not.toHaveBeenCalled();

    const kept = await resolve({ id, decision: 'keep', keep_id: 'f-new' });
    expect(kept[0].status).toBe('resolved');
  });

  it('reports a review item whose item was deleted as stale', async () => {
    const id = hold();
    stored.set('f-old', fact('f-old', { governance: { lifecycle: { status: 'deleted' } } }));

    expect(await resolve({ id, decision: 'accept' })).toEqual([
      { id, status: 'stale', reason: 'one of its items no longer exists' },
    ]);
  });

  it('rejects a keep_id that is not one of the items, and an unknown or deleted review item', async () => {
    const id = hold();
    const deletedId = 'review-deleted';
    stored.set(deletedId, {
      ...stored.get(id)!,
      id: deletedId,
      governance: { lifecycle: { status: 'deleted' } },
    });

    const results = await resolve(
      { id, decision: 'keep', keep_id: 'f-other' },
      { id, decision: 'keep' },
      { id: 'review-missing', decision: 'accept' },
      { id: deletedId, decision: 'accept' }
    );

    expect(results).toEqual([
      { id, status: 'invalid', reason: 'keep_id must name one of its items' },
      { id, status: 'invalid', reason: 'keep_id must name one of its items' },
      { id: 'review-missing', status: 'not_found' },
      { id: deletedId, status: 'not_found' },
    ]);
    expect(putKiRevision).not.toHaveBeenCalled();
  });

  describe('with more than one review item', () => {
    const pair = (loserId: string, winnerId: string): Partial<MaintenancePendingReview> => ({
      ids: [loserId, winnerId],
      proposed: { winner_id: winnerId, loser_ids: [loserId] },
    });
    const writtenIds = (): string[] =>
      jest.mocked(putKiRevision).mock.calls.map(([{ kiId }]) => kiId);
    const blockFirstWrite = (): (() => void) => {
      let release = () => {};
      jest.mocked(putKiRevision).mockImplementationOnce(
        () =>
          new Promise((done) => {
            release = () => done(undefined);
          })
      );
      return () => release();
    };
    const settle = async () => {
      for (let tick = 0; tick < 20; tick++) {
        await new Promise((done) => setImmediate(done));
      }
    };

    beforeEach(() => {
      stored.set('f-a', fact('f-a'));
      stored.set('f-b', fact('f-b'));
    });

    it('resolves the ones that share no item side by side', async () => {
      const first = hold();
      const second = hold({}, pair('f-a', 'f-b'));
      const release = blockFirstWrite();

      const pending = resolve(
        { id: first, decision: 'accept' },
        { id: second, decision: 'accept' }
      );
      await settle();

      expect(writtenIds()).toEqual(['f-new', 'f-b']);
      release();
      expect((await pending).map(({ id, status }) => [id, status])).toEqual([
        [first, 'resolved'],
        [second, 'resolved'],
      ]);
    });

    it('resolves the ones that share an item in request order', async () => {
      const first = hold();
      const second = hold({}, pair('f-new', 'f-b'));
      const release = blockFirstWrite();

      const pending = resolve(
        { id: first, decision: 'accept' },
        { id: second, decision: 'accept' }
      );
      await settle();

      expect(writtenIds()).toEqual(['f-new']);
      release();
      await pending;
      expect(writtenIds()).toEqual(['f-new', 'f-b']);
    });
  });

  it('goes on with the next review item when one fails', async () => {
    const id = hold();
    jest.mocked(putKiRevision).mockRejectedValueOnce(new Error('ES is down'));

    const results = await resolve({ id, decision: 'accept' }, { id, decision: 'dismiss' });

    expect(results).toEqual([
      { id, status: 'failed', reason: 'ES is down' },
      { id, status: 'dismissed' },
    ]);
  });
});
