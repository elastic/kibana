/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toAttributeNames, toBins, toDevices, toElements, toPages } from './to_click_map';

describe('toPages', () => {
  it('lists the pages with their clicks, keeping the order', () => {
    expect(
      toPages([
        { key: '/', doc_count: 9 },
        { key: '/checkout', doc_count: 3 },
      ])
    ).toEqual([
      { path: '/', clicks: 9 },
      { path: '/checkout', clicks: 3 },
    ]);
  });
});

describe('toBins', () => {
  it('puts the busiest cell first', () => {
    expect(
      toBins([
        { key: { x: 16, y: 32 }, doc_count: 2 },
        { key: { x: 0, y: 0 }, doc_count: 7 },
      ])
    ).toEqual([
      { x: 0, y: 0, count: 7 },
      { x: 16, y: 32, count: 2 },
    ]);
  });

  it('leaves out a cell without a position', () => {
    expect(toBins([{ key: { x: NaN, y: 0 }, doc_count: 1 }, { key: { x: null, y: 0 }, doc_count: 1 }])).toEqual([]);
  });
});

describe('toDevices', () => {
  it('lists the device class with the most clicks first', () => {
    expect(
      toDevices([
        { key: 0, key_as_string: 'false', doc_count: 2, sessions: { buckets: [{ key: 'd' }] } },
        {
          key: 1,
          key_as_string: 'true',
          doc_count: 9,
          sessions: { buckets: [{ key: 'm1' }, { key: 'm2' }] },
        },
      ])
    ).toEqual([
      { mobile: true, clicks: 9, sessionIds: ['m1', 'm2'] },
      { mobile: false, clicks: 2, sessionIds: ['d'] },
    ]);
  });
});

describe('toElements', () => {
  it('reports the clicks of a group with the users and sessions behind them', () => {
    expect(
      toElements([
        { key: '#pay-now', doc_count: 9, users: { value: 3 }, sessions: { value: 4 } },
      ])
    ).toEqual([{ key: '#pay-now', clicks: 9, users: 3, sessions: 4 }]);
  });

  it('sorts the groups by clicks and stringifies numeric keys', () => {
    expect(
      toElements([
        { key: 'a', doc_count: 1, users: { value: 1 }, sessions: { value: 1 } },
        { key: 7, doc_count: 4, users: { value: 1 }, sessions: { value: 2 } },
      ]).map(({ key }) => key)
    ).toEqual(['7', 'a']);
  });
});

describe('toAttributeNames', () => {
  it('lists the attribute names, the most common first and ties alphabetically', () => {
    expect(
      toAttributeNames([
        { step: 'payment', action: 'pay' },
        { step: 'cart' },
        { zeta: '1' },
        { alpha: '1' },
      ])
    ).toEqual(['step', 'action', 'alpha', 'zeta']);
  });

  it('ignores samples that are not attribute maps and names a field could not carry', () => {
    expect(toAttributeNames([undefined, null, 'x', ['a'], { 'bad name': '1', ok: '1' }])).toEqual([
      'ok',
    ]);
  });

  it('keeps only the most common names up to the limit', () => {
    expect(toAttributeNames([{ a: 1, b: 1 }, { a: 1 }], 1)).toEqual(['a']);
  });
});
