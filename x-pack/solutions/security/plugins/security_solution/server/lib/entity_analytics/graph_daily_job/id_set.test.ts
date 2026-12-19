/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { IdSet } from './id_set';

describe('IdSet', () => {
  it('has what was added and not what was not', () => {
    const set = new IdSet();
    set.add('user:alice');
    set.add('arn:aws:iam::002827298437:role/cust-summit-role-828333');
    set.add('user:alice');

    expect(set.size).toBe(2);
    expect(set.has('user:alice')).toBe(true);
    expect(set.has('arn:aws:iam::002827298437:role/cust-summit-role-828333')).toBe(true);
    expect(set.has('user:bob')).toBe(false);
    expect(set.has('')).toBe(false);
  });

  it('grows past the size it was made for, and keeps every id', () => {
    const set = new IdSet(4);
    const ids = Array.from({ length: 50_000 }, (_, i) => `host:server-${i}@acme.example`);
    for (const id of ids) set.add(id);

    expect(set.size).toBe(ids.length);
    expect(ids.every((id) => set.has(id))).toBe(true);
    // None of another 50,000 ids, which differ from the first only in their last characters.
    const others = Array.from({ length: 50_000 }, (_, i) => `host:server-${i}@acme.example.org`);
    expect(others.filter((id) => set.has(id))).toEqual([]);
    // 16 bytes a slot, at most half full after growing: far below the ids' own text.
    expect(set.bytes).toBeLessThanOrEqual(8 * 4 * ids.length);
  });
});
