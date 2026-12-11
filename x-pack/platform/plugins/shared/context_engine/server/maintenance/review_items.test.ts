/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MaintenancePendingReview } from '../../common/step_types/gather_maintenance';
import type { DreamedKi } from '../dreaming/dreamed_ki';
import type { MaintenanceReader } from './reader';
import type { MaintenanceHeldChange } from './resolve_changes';
import {
  fingerprintOf,
  isStale,
  listReviewItems,
  parseReviewItem,
  reviewItemId,
  reviewItemOf,
} from './review_items';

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

const review = (overrides: Partial<MaintenancePendingReview> = {}): MaintenancePendingReview => ({
  kind: 'changed',
  ids: ['f-old', 'f-new'],
  trigger: 'policy',
  confidence: 'high',
  reason: 'The value changed: Upgraded',
  proposed: { winner_id: 'f-new', loser_ids: ['f-old'] },
  ...overrides,
});

const held = (
  text: MaintenanceHeldChange['text'] = {},
  overrides: Partial<MaintenancePendingReview> = {}
): MaintenanceHeldChange => ({ review: review(overrides), text });

const documentOf = (
  change: MaintenanceHeldChange,
  items: ReadonlyMap<string, DreamedKi> = kis
): DreamedKi => reviewItemOf(change, items, 'default')?.build(undefined) as DreamedKi;

describe('reviewItemId', () => {
  it('is the same for the same items in any order', () => {
    expect(reviewItemId(['f-old', 'f-new'])).toBe(reviewItemId(['f-new', 'f-old']));
    expect(reviewItemId(['f-old', 'f-new'])).not.toBe(reviewItemId(['f-old', 'f-other']));
  });
});

describe('reviewItemOf', () => {
  it('builds a review item that names its items and keeps the proposal out of content', () => {
    const document = documentOf(held({ content: 'Plan is Pro, up from Basic.' }));

    expect(document).toEqual({
      id: reviewItemId(['f-old', 'f-new']),
      type: 'memory.review_item',
      title: 'Changed value: Fact f-new / Fact f-old',
      description: 'The value changed: Upgraded',
      attributes: {
        'review.kind': 'changed',
        'review.trigger': 'policy',
        'review.confidence': 'high',
        'review.winner_id': 'f-new',
        'review.loser_ids': ['f-old'],
        'review.proposed_content': ['Plan is Pro, up from Basic.'],
        'review.fingerprint': fingerprintOf([older, newer]),
      },
      references: [
        { uri: 'ki://f-new', relation: 'relates_to' },
        { uri: 'ki://f-old', relation: 'relates_to' },
      ],
    });
  });

  it('takes the permissions of its items', () => {
    const items = new Map(
      [older, newer].map((ki) => [ki.id, { ...ki, permissions: restricted }] as const)
    );

    expect(documentOf(held(), items).permissions).toEqual(restricted);
  });

  it('splits long proposed content into values without cutting a character in two', () => {
    const content = `${'a'.repeat(4999)}😀${'b'.repeat(6000)}`;

    const document = documentOf(held({ content }));
    const chunks = document.attributes?.['review.proposed_content'] as string[];

    expect(chunks.map((part) => Array.from(part).length)).toEqual([5000, 5000, 1000]);
    expect(chunks[0].endsWith('😀')).toBe(true);
    expect(parseReviewItem(document)?.text).toEqual({ content });
  });

  it('writes nothing when the stored review item is the same', () => {
    const change = held({ content: 'Plan is Pro, up from Basic.' });
    const current = { ...documentOf(change), updated_at: '2026-12-01T00:00:00.000Z' };

    expect(reviewItemOf(change, kis, 'default')?.build(current)).toBeUndefined();
    expect(
      reviewItemOf(held({ content: 'Plan is Pro.' }), kis, 'default')?.build(current)
    ).toBeDefined();
  });

  it('stores nothing for a change without a proposal or whose items are missing', () => {
    expect(
      reviewItemOf(held({}, { kind: 'lost_sources', proposed: undefined }), kis, 'default')
    ).toBeUndefined();
    expect(reviewItemOf(held(), new Map([['f-new', newer]]), 'default')).toBeUndefined();
  });
});

describe('parseReviewItem', () => {
  it('reads back what was stored', () => {
    const document = documentOf(
      held(
        { title: 'Plan', description: 'The plan', content: 'Plan is Pro.' },
        { kind: 'merge', trigger: 'person_edited', confidence: undefined }
      )
    );

    expect(parseReviewItem({ ...document, updated_at: '2026-12-01T00:00:00.000Z' })).toEqual({
      id: reviewItemId(['f-old', 'f-new']),
      kind: 'merge',
      trigger: 'person_edited',
      reason: 'The value changed: Upgraded',
      winnerId: 'f-new',
      loserIds: ['f-old'],
      text: { title: 'Plan', description: 'The plan', content: 'Plan is Pro.' },
      fingerprint: fingerprintOf([older, newer]),
      updatedAt: '2026-12-01T00:00:00.000Z',
    });
  });

  it('ignores a KI that is not a well-formed review item', () => {
    const document = documentOf(held());

    expect(parseReviewItem({ ...document, type: 'fact.plan' })).toBeUndefined();
    expect(
      parseReviewItem({ ...document, attributes: { ...document.attributes, 'review.kind': 'x' } })
    ).toBeUndefined();
  });
});

describe('isStale', () => {
  const stored = parseReviewItem(documentOf(held()))!;

  it('is not stale while its items say the same, whatever else changed', () => {
    expect(isStale(stored, [newer, { ...older, attributes: { 'memory.last_seen_at': 'x' } }])).toBe(
      false
    );
  });

  it('is stale once an item says something else or is gone', () => {
    expect(isStale(stored, [newer, { ...older, content: 'Plan is Free.' }])).toBe(true);
    expect(isStale(stored, [newer])).toBe(true);
  });
});

describe('listReviewItems', () => {
  const reviewKi = (ids: [string, string]): DreamedKi =>
    documentOf(
      held({}, { ids, proposed: { winner_id: ids[1], loser_ids: [ids[0]] } }),
      new Map(ids.map((id) => [id, fact(id)]))
    );
  const deleted = { governance: { lifecycle: { status: 'deleted' as const } } };

  const readerOf = (
    pages: DreamedKi[][],
    facts: DreamedKi[]
  ): jest.Mocked<Pick<MaintenanceReader, 'reviewItems' | 'latestByIds'>> => {
    const reviewItems = jest.fn();
    pages.forEach((page) => reviewItems.mockResolvedValueOnce(page));
    reviewItems.mockResolvedValue([]);
    return {
      reviewItems,
      latestByIds: jest.fn(
        async (ids) => new Map(facts.filter(({ id }) => ids.includes(id)).map((ki) => [ki.id, ki]))
      ),
    };
  };

  it('returns each review item with its proposal and its items as they are now', async () => {
    const reader = readerOf(
      [[documentOf(held({ content: 'Plan is Pro, up from Basic.' }))]],
      [older, newer]
    );

    const { items, next_after: nextAfter } = await listReviewItems({
      reader,
      spaceId: 'default',
      size: 50,
    });

    expect(nextAfter).toBeUndefined();
    expect(items).toEqual([
      {
        id: reviewItemId(['f-old', 'f-new']),
        kind: 'changed',
        trigger: 'policy',
        confidence: 'high',
        reason: 'The value changed: Upgraded',
        proposed: {
          winner_id: 'f-new',
          loser_ids: ['f-old'],
          content: 'Plan is Pro, up from Basic.',
        },
        items: [
          expect.objectContaining({ id: 'f-new', content: 'Fact f-new.' }),
          expect.objectContaining({ id: 'f-old', content: 'Fact f-old.' }),
        ],
        stale: false,
      },
    ]);
  });

  it('marks a review item stale when an item changed, was deleted or is in another space', async () => {
    const reader = readerOf(
      [[reviewKi(['f-1', 'f-2']), reviewKi(['f-3', 'f-4']), reviewKi(['f-5', 'f-6'])]],
      [
        fact('f-1', { content: 'Edited.' }),
        fact('f-2'),
        fact('f-3', deleted),
        fact('f-4'),
        fact('f-5', { permissions: { kibana: { privileges: [{ space: 'other' }] } } }),
        fact('f-6'),
      ]
    );

    const { items } = await listReviewItems({ reader, spaceId: 'default', size: 50 });

    expect(items.map(({ stale, items: facts }) => [stale, facts.map(({ id }) => id)])).toEqual([
      [true, ['f-2', 'f-1']],
      [true, ['f-4']],
      [true, ['f-6']],
    ]);
  });

  it('skips deleted review items and pages on from the last one it returned', async () => {
    const first = reviewKi(['f-1', 'f-2']);
    const second = reviewKi(['f-3', 'f-4']);
    const third = reviewKi(['f-5', 'f-6']);
    const reader = readerOf([[{ ...first, ...deleted }, second, third]], []);

    const page = await listReviewItems({ reader, spaceId: 'default', size: 1, after: 'review-0' });

    expect(reader.reviewItems).toHaveBeenCalledWith('review-0', expect.any(Number));
    expect(page.items.map(({ id }) => id)).toEqual([second.id]);
    expect(page.next_after).toBe(second.id);
  });
});
