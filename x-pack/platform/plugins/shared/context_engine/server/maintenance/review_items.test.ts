/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DreamedKi } from '../dreaming/dreamed_ki';
import { contentPartsOf, fingerprintOf, isStale, liveItemsOf, reviewTitleOf } from './review_items';

const fact = (id: string, overrides: Partial<DreamedKi> = {}): DreamedKi => ({
  id,
  type: 'fact.plan',
  title: `Fact ${id}`,
  content: `Fact ${id}.`,
  ...overrides,
});

const older = fact('f-old');
const newer = fact('f-new');
const reviewItem = {
  winnerId: 'f-new',
  loserIds: ['f-old'],
  fingerprint: fingerprintOf([newer, older]),
};

describe('reviewTitleOf', () => {
  it('names the kind of change and its items', () => {
    expect(reviewTitleOf('changed', [newer, older])).toBe('Changed value: Fact f-new / Fact f-old');
    expect(reviewTitleOf('merge', [newer, older])).toBe(
      'Possible duplicates: Fact f-new / Fact f-old'
    );
    expect(reviewTitleOf('conflict', [newer, older])).toBe('Conflict: Fact f-new / Fact f-old');
  });
});

describe('contentPartsOf', () => {
  it('splits long content into parts without cutting a character in two', () => {
    const content = `${'a'.repeat(4999)}😀${'b'.repeat(6000)}`;

    const parts = contentPartsOf(content);

    expect(parts.map((part) => Array.from(part).length)).toEqual([5000, 5000, 1000]);
    expect(parts[0].endsWith('😀')).toBe(true);
    expect(parts.join('')).toBe(content);
  });
});

describe('fingerprintOf', () => {
  it('is the same for the same items in any order', () => {
    expect(fingerprintOf([older, newer])).toBe(fingerprintOf([newer, older]));
  });
});

describe('liveItemsOf', () => {
  it('leaves out an item that is missing, deleted or in another space', () => {
    const deleted = fact('f-old', { governance: { lifecycle: { status: 'deleted' } } });
    const elsewhere = fact('f-old', {
      permissions: { kibana: { privileges: [{ space: 'other' }] } },
    });
    const kisWith = (ki?: DreamedKi) =>
      new Map([newer, ...(ki ? [ki] : [])].map((item) => [item.id, item]));

    expect(liveItemsOf(reviewItem, kisWith(older), 'default')).toEqual([newer, older]);
    expect(liveItemsOf(reviewItem, kisWith(), 'default')).toEqual([newer]);
    expect(liveItemsOf(reviewItem, kisWith(deleted), 'default')).toEqual([newer]);
    expect(liveItemsOf(reviewItem, kisWith(elsewhere), 'default')).toEqual([newer]);
  });
});

describe('isStale', () => {
  it('is not stale while its items say the same, whatever else changed', () => {
    expect(
      isStale(reviewItem, [newer, { ...older, attributes: { 'memory.last_seen_at': 'x' } }])
    ).toBe(false);
  });

  it('is stale once an item says something else or is gone', () => {
    expect(isStale(reviewItem, [newer, { ...older, content: 'Plan is Free.' }])).toBe(true);
    expect(isStale(reviewItem, [newer])).toBe(true);
  });
});
