/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getEdgelessServices, isInTopology } from './service_nodes';

const SERVICES = new Set(['checkout', 'pricing', 'ledger', 'payment']);
const EDGES = [{ source: 'checkout', target: 'pricing' }];

describe('isInTopology', () => {
  it.each([
    ['checkout', true],
    ['ledger', true],
    ['inventory', false],
    ['Checkout', false],
  ])('says %s is %s', (service, expected) => {
    expect(isInTopology({ service, services: SERVICES })).toBe(expected);
  });

  it('says nothing for a map with no service node, where every name would be absent', () => {
    expect(isInTopology({ service: 'checkout', services: new Set() })).toBeUndefined();
  });
});

describe('getEdgelessServices', () => {
  it('lists the services no edge touches, in name order', () => {
    expect(getEdgelessServices({ services: SERVICES, edges: EDGES })).toEqual([
      'ledger',
      'payment',
    ]);
  });

  it('gives nothing when every service has an edge, or there is no service', () => {
    expect(
      getEdgelessServices({ services: new Set(['checkout', 'pricing']), edges: EDGES })
    ).toEqual([]);
    expect(getEdgelessServices({ services: new Set(), edges: EDGES })).toEqual([]);
  });
});
