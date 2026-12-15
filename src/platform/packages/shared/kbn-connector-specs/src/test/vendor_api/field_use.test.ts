/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { FieldUse } from './field_use';
import {
  createFieldUse,
  droppedByAll,
  markReturned,
  passesAlong,
  recordSentFields,
  trackFieldUse,
} from './field_use';

const body = () => ({
  id: 1,
  state: 'opened',
  owner: { login: 'octo', avatar: 'a.png' },
  labels: [{ name: 'bug', color: 'red' }],
});

const sorted = (set: Set<string>) => [...set].sort();

describe('trackFieldUse', () => {
  it('records the fields read, nested and in array elements, and missing ones', () => {
    const use = createFieldUse();
    const data = trackFieldUse(body(), use);

    expect(data.state).toBe('opened');
    expect(data.owner.login).toBe('octo');
    expect(data.labels.map(({ name }) => name)).toEqual(['bug']);
    expect((data as Record<string, unknown>).archived).toBeUndefined();

    expect(sorted(use.read)).toEqual([
      'archived',
      'labels',
      'labels/items',
      'labels/items/name',
      'owner',
      'owner/login',
      'state',
    ]);
    expect(use.copied.size).toBe(0);
  });

  it('records `in` checks as reads', () => {
    const use = createFieldUse();
    const data = trackFieldUse(body(), use);

    expect('owner' in data).toBe(true);
    expect(use.read).toEqual(new Set(['owner']));
  });

  it('records a spread or JSON.stringify as copies, not reads', () => {
    const use = createFieldUse();
    const data = trackFieldUse(body(), use);

    const copy = { ...data };
    JSON.stringify(data.labels);

    expect(copy.state).toBe('opened');
    expect(use.read).toEqual(new Set(['labels', 'labels/items']));
    expect(sorted(use.copied)).toEqual(['', 'labels/items']);
  });

  it('records reads that follow enumerating keys without copying them', async () => {
    const use = createFieldUse();
    const data = trackFieldUse(body(), use);

    Object.keys(data);
    expect(data.state).toBe('opened');
    // The first key in order is told apart only once the turn ends without the copy going on.
    Object.keys(data.owner);
    expect(data.owner.login).toBe('octo');
    await Promise.resolve();

    expect(sorted(use.read)).toEqual(['owner', 'owner/login', 'state']);
    expect(sorted(use.copied)).toEqual(['', 'owner']);
  });

  it('records a copy that a read of its own interrupts as a copy and a read', () => {
    const use = createFieldUse();
    const data = trackFieldUse(body(), use);

    const copy = { ...data, label: data.labels[0].name };

    expect(copy.label).toBe('bug');
    expect(sorted(use.read)).toEqual(['labels', 'labels/items', 'labels/items/name']);
    expect(sorted(use.copied)).toEqual(['']);
  });

  it('ignores what every object answers, such as awaiting it or array methods', async () => {
    const use = createFieldUse();
    const data = trackFieldUse(body(), use);

    await Promise.resolve(data);
    expect(data.labels.length).toBe(1);
    expect(String(data.owner)).toBe('[object Object]');

    expect(use.read).toEqual(new Set(['labels', 'owner']));
  });

  it('leaves values other than parsed JSON alone', () => {
    const buffer = Buffer.from('x');
    expect(trackFieldUse(buffer, createFieldUse())).toBe(buffer);
    expect(trackFieldUse('text', createFieldUse())).toBe('text');
  });
});

describe('markReturned', () => {
  it('records tracked values a result holds as they were', () => {
    const use = createFieldUse();
    const data = trackFieldUse(body(), use);

    markReturned({ items: data.labels, total: 1 });
    markReturned(data);

    expect(sorted(use.returned)).toEqual(['', 'labels']);
  });

  it('records the containers a copy took that the result no longer holds', async () => {
    const use = createFieldUse();
    const data = trackFieldUse(body(), use);

    // A copy whose `labels` the handler replaces with its own summary.
    const result = { ...data, labels: [{ name: 'summary' }] };
    await Promise.resolve();
    markReturned(result, [use]);

    expect(sorted(use.copied)).toEqual(['']);
    expect(sorted(use.returned)).toEqual(['owner']);
    expect(sorted(use.dropped)).toEqual(['labels']);
  });

  it("doesn't count an array of scalars rebuilt by iterating as dropped", async () => {
    const use = createFieldUse();
    const data = trackFieldUse({ ...body(), tags: ['a', 'b'] }, use);

    const spread = { ...data, tags: [...data.tags] };
    await Promise.resolve();
    markReturned(spread, [use]);
    markReturned(JSON.stringify(data), [use]);

    expect(sorted(use.dropped)).toEqual([]);
    expect(passesAlong(use, 'tags/items')).toBe(true);
  });

  it('keeps a container dropped only while no run passes it along', async () => {
    const nested = () => ({ ...body(), owner: { login: 'octo', org: { id: 1 } } });
    const run = async (handler: (data: ReturnType<typeof nested>) => unknown, use: FieldUse) => {
      const result = handler(trackFieldUse(nested(), use));
      await Promise.resolve();
      markReturned(result, [use]);
    };
    const rebuildsOrg = (data: ReturnType<typeof nested>) => ({
      ...data,
      owner: { ...data.owner, org: { id: 2 } },
    });
    const copies = (data: ReturnType<typeof nested>) => ({ ...data });

    const dropsFirst = createFieldUse();
    await run(rebuildsOrg, dropsFirst);
    // The owner it copies on, so only the org is lost.
    expect(sorted(dropsFirst.dropped)).toEqual(['owner/org']);
    expect(passesAlong(dropsFirst, 'owner/org/name')).toBe(false);
    await run(copies, dropsFirst);
    expect(sorted(dropsFirst.dropped)).toEqual([]);
    expect(passesAlong(dropsFirst, 'owner/org/name')).toBe(true);

    const dropsLast = createFieldUse();
    await run(copies, dropsLast);
    await run(rebuildsOrg, dropsLast);
    expect(sorted(dropsLast.dropped)).toEqual([]);
  });

  it("doesn't count a container the result holds elsewhere as dropped", async () => {
    const use = createFieldUse();
    const data = trackFieldUse(body(), use);

    const result = { item: { ...data, labels: [] }, labels: data.labels };
    await Promise.resolve();
    markReturned(result, [use]);

    expect(sorted(use.dropped)).toEqual([]);
  });
});

describe('passesAlong', () => {
  it('passes along what is returned, and what is copied unless dropped', () => {
    const use = { copied: ['data'], returned: ['data/owner'], dropped: ['data/labels'] };

    expect(passesAlong(use, 'data/state')).toBe(true);
    expect(passesAlong(use, 'data/owner/login')).toBe(true);
    expect(passesAlong(use, 'data/labels/items/name')).toBe(false);
    expect(passesAlong(use, 'meta')).toBe(false);
    expect(passesAlong({ copied: [], returned: [''] }, 'data/labels')).toBe(true);
  });

  it('keeps only what no run or recording passes along as dropped', () => {
    expect(
      droppedByAll([
        // Copies the owner without its org; another run returns the owner as it was.
        { copied: ['owner'], returned: [], dropped: ['owner/org'] },
        { copied: [], returned: ['owner'] },
        // Copies the body without its labels, which no other run passes along.
        { copied: [''], returned: [], dropped: ['labels'] },
      ])
    ).toEqual(['labels']);
  });

  it('passes along what a copy took from a dropped container', () => {
    // A list body copied, its array replaced by a filtered one whose elements are copied on.
    const use = { copied: ['', 'data/items/attributes'], returned: [], dropped: ['data'] };

    expect(passesAlong(use, 'data/items/attributes/name')).toBe(true);
    expect(passesAlong(use, 'data/items/relationships')).toBe(false);
    expect(passesAlong(use, 'meta')).toBe(true);
  });
});

describe('recordSentFields', () => {
  it('records the fields of a JSON body, array elements as items', () => {
    const use = createFieldUse();

    recordSentFields({ query: { text: 'a' }, tags: [{ name: 'x' }], limit: 5 }, use);

    expect([...use.sent].sort()).toEqual([
      'limit',
      'query',
      'query/text',
      'tags',
      'tags/items',
      'tags/items/name',
    ]);
  });
});
