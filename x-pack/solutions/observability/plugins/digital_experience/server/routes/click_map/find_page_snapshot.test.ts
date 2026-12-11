/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { JsonObject } from '@kbn/utility-types';
import { findPageSnapshot } from './find_page_snapshot';

const meta = (href: string, width = 1280, height = 720): JsonObject => ({
  type: 4,
  timestamp: 1,
  data: { href, width, height },
});
const fullSnapshot: JsonObject = { type: 2, timestamp: 2, data: { node: {} } };
const other: JsonObject = { type: 3, timestamp: 3, data: {} };

describe('findPageSnapshot', () => {
  it('pairs the Meta of the page with the FullSnapshot that follows it, not the first frame', () => {
    const second: JsonObject = { type: 2, timestamp: 5, data: { node: { second: true } } };
    const events = [
      meta('https://shop.example/'),
      fullSnapshot,
      other,
      meta('https://shop.example/checkout/payment', 390, 844),
      second,
    ];
    expect(
      findPageSnapshot(new Map([['s1', events]]), ['s1'], '/checkout/payment')
    ).toEqual({
      sessionId: 's1',
      viewport: { width: 390, height: 844 },
      events: [events[3], second],
    });
  });

  it('takes the first session that recorded the page, in the order given', () => {
    const eventsOf = new Map([
      ['a', [meta('https://shop.example/'), fullSnapshot]],
      ['b', [meta('https://shop.example/cart'), fullSnapshot]],
    ]);
    expect(findPageSnapshot(eventsOf, ['a', 'b'], '/cart')?.sessionId).toBe('b');
  });

  it('is null when no session recorded the page, or its snapshot is missing', () => {
    expect(
      findPageSnapshot(new Map([['a', [meta('https://shop.example/')]]]), ['a'], '/')
    ).toBeNull();
    expect(findPageSnapshot(new Map(), ['a'], '/')).toBeNull();
  });

  it('skips a Meta without a usable viewport', () => {
    const eventsOf = new Map([['a', [meta('https://shop.example/', 0, 0), fullSnapshot]]]);
    expect(findPageSnapshot(eventsOf, ['a'], '/')).toBeNull();
  });
});
