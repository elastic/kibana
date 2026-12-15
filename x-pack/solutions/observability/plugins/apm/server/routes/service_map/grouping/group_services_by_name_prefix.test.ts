/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_GROUP_SIZE, READABLE_MAX_LARGEST_GROUP_SHARE } from './constants';
import { groupServicesByNamePrefix, splitServiceName } from './group_services_by_name_prefix';
import { compareNames } from './utils';

/** Names whose first segment no other service shares, to set the size of the map. */
const unrelated = (count: number) =>
  Array.from({ length: count }, (_, index) => `unrelated${index}`);

/** The id of each service's group, the services sorted as the map lists them. */
function groupIdByService(services: readonly string[]): Record<string, string> {
  const sorted = [...services].sort(compareNames);
  const { groups, assignment } = groupServicesByNamePrefix({ services: sorted });
  return Object.fromEntries(
    sorted.map((service, index) => [service, groups[assignment[index]].id])
  );
}

describe('splitServiceName', () => {
  it.each([
    ['cart-api', ['cart-', 'api']],
    ['cart', ['cart']],
    ['cart--api', ['cart--', 'api']],
    ['cart-', ['cart-']],
    ['_internal-x', ['_', 'internal-', 'x']],
    ['com.acme.cart.api', ['com.', 'acme.', 'cart.', 'api']],
    ['a:b/c_d', ['a:', 'b/', 'c_', 'd']],
    ['k8s-operator', ['k8s-', 'operator']],
    ['Cart-API', ['Cart-', 'API']],
    ['cartService v2', ['cartService v2']],
    ['', []],
  ])('splits %j into segments that keep their separators', (name, segments) => {
    expect(splitServiceName(name)).toEqual(segments);
    expect(segments.join('')).toBe(name);
  });
});

describe('groupServicesByNamePrefix', () => {
  it('splits a family too large for the map into its branches and a remainder', () => {
    // 10 services: a group holds at most 4
    const services = [
      'acme-cart-api',
      'acme-cart-worker',
      'acme-cart-db',
      'acme-payments-api',
      'acme-payments-worker',
      'acme-search-api',
      'acme-search-indexer',
      'acme-search-ranker',
      'acme-legacy',
      'inventoryService',
    ].sort(compareNames);

    const grouping = groupServicesByNamePrefix({ services });

    expect(grouping).toEqual({
      source: 'namePrefix',
      groups: [
        {
          id: 'namePrefix:acme-cart-',
          kind: 'attribute',
          attribute: 'namePrefix',
          value: 'acme-cart-',
        },
        { id: 'namePrefix:acme-', kind: 'attribute', attribute: 'namePrefix', value: 'acme-' },
        {
          id: 'namePrefix:acme-payments-',
          kind: 'attribute',
          attribute: 'namePrefix',
          value: 'acme-payments-',
        },
        {
          id: 'namePrefix:acme-search-',
          kind: 'attribute',
          attribute: 'namePrefix',
          value: 'acme-search-',
        },
        { id: 'noValue', kind: 'noValue', attribute: 'namePrefix' },
      ],
      assignment: [0, 0, 0, 1, 2, 2, 3, 3, 3, 4],
    });
  });

  it('keeps names apart that differ only in their separator or case', () => {
    const groupIds = groupIdByService([
      'cart-api',
      'cart-worker',
      'cart--api',
      'cart--worker',
      'cart_api',
      'cart_worker',
      'Cart-api',
      'Cart-worker',
      ...unrelated(2),
    ]);

    expect(groupIds).toMatchObject({
      'cart-api': 'namePrefix:cart-',
      'cart-worker': 'namePrefix:cart-',
      'cart--api': 'namePrefix:cart--',
      'cart--worker': 'namePrefix:cart--',
      cart_api: 'namePrefix:cart_',
      cart_worker: 'namePrefix:cart_',
      'Cart-api': 'namePrefix:Cart-',
      'Cart-worker': 'namePrefix:Cart-',
    });
  });

  it('names a group after the longest prefix its services share', () => {
    const groupIds = groupIdByService([
      'acme-cart-api',
      'acme-cart-worker',
      'acme-cart-db',
      ...unrelated(5),
    ]);

    expect(groupIds['acme-cart-api']).toBe('namePrefix:acme-cart-');
    expect(groupIds['acme-cart-worker']).toBe('namePrefix:acme-cart-');
    expect(groupIds['acme-cart-db']).toBe('namePrefix:acme-cart-');
  });

  it('stops the shared prefix at a service named like the family', () => {
    const groupIds = groupIdByService([
      'acme',
      'acme-cart-api',
      'acme-cart-worker',
      ...unrelated(5),
    ]);

    expect(groupIds).toMatchObject({
      acme: 'namePrefix:acme-',
      'acme-cart-api': 'namePrefix:acme-',
      'acme-cart-worker': 'namePrefix:acme-',
    });
  });

  it('puts a service named like a family without its separator in that family', () => {
    const groupIds = groupIdByService(['cart', 'cart-api', 'pay', 'pay-api', ...unrelated(5)]);

    expect(groupIds).toMatchObject({
      cart: 'namePrefix:cart-',
      'cart-api': 'namePrefix:cart-',
      pay: 'namePrefix:pay-',
      'pay-api': 'namePrefix:pay-',
    });
  });

  it('leaves a service named like several families out of all of them', () => {
    const groupIds = groupIdByService([
      'cart',
      'cart-api',
      'cart-worker',
      'cart_api',
      'cart_worker',
      ...unrelated(5),
    ]);

    expect(groupIds).toMatchObject({
      cart: 'noValue',
      'cart-api': 'namePrefix:cart-',
      cart_api: 'namePrefix:cart_',
    });
  });

  it('puts a service named like a family in it at any depth', () => {
    // 10 services: a group holds at most 4, so acme- splits
    const groupIds = groupIdByService([
      'acme-cart',
      'acme-cart-api',
      'acme-cart-worker',
      'acme-pay-api',
      'acme-pay-worker',
      ...unrelated(5),
    ]);

    expect(groupIds).toMatchObject({
      'acme-cart': 'namePrefix:acme-cart-',
      'acme-cart-api': 'namePrefix:acme-cart-',
      'acme-pay-api': 'namePrefix:acme-pay-',
    });
  });

  it('keeps a family that fits the limit exactly in one group', () => {
    // 10 services: a group holds at most 4
    const groupIds = groupIdByService([
      'acme-cart-api',
      'acme-cart-worker',
      'acme-pay-api',
      'acme-pay-worker',
      ...unrelated(6),
    ]);

    expect(groupIds).toMatchObject({
      'acme-cart-api': 'namePrefix:acme-',
      'acme-pay-api': 'namePrefix:acme-',
    });
  });

  it('puts the single services of a split family, and the one named like it, in a remainder group', () => {
    // 10 services: a group holds at most 4, so acme- splits
    const groupIds = groupIdByService([
      'acme',
      'acme-legacy',
      'acme-cart-api',
      'acme-cart-worker',
      'acme-pay-api',
      'acme-pay-worker',
      ...unrelated(4),
    ]);

    expect(groupIds).toMatchObject({
      acme: 'namePrefix:acme-',
      'acme-legacy': 'namePrefix:acme-',
      'acme-cart-api': 'namePrefix:acme-cart-',
      'acme-pay-api': 'namePrefix:acme-pay-',
    });
  });

  it('keeps a remainder of a single service as a group', () => {
    // 10 services: a group holds at most 4, so acme- splits
    const groupIds = groupIdByService([
      'acme-legacy',
      'acme-cart-api',
      'acme-cart-worker',
      'acme-pay-api',
      'acme-pay-worker',
      ...unrelated(5),
    ]);

    const remainder = Object.entries(groupIds).filter(([, id]) => id === 'namePrefix:acme-');
    expect(remainder).toEqual([['acme-legacy', 'namePrefix:acme-']]);
  });

  it('keeps a family whole when no two of its services share a longer prefix, even above the maximum size', () => {
    const family = Array.from({ length: MAX_GROUP_SIZE + 50 }, (_, index) => `acme-${index}`);

    const groupIds = groupIdByService([...family, ...unrelated(10)]);

    for (const service of family) {
      expect(groupIds[service]).toBe('namePrefix:acme-');
    }
  });

  it('splits a family above the maximum size even when it holds a small enough share of the map', () => {
    const perBranch = Math.floor(MAX_GROUP_SIZE / 2) + 1;
    const branch = (name: string) =>
      Array.from({ length: perBranch }, (_, index) => `acme-${name}-${index}`);
    const family = [...branch('cart'), ...branch('pay')];
    // enough other services for the family to stay within the share
    const others = unrelated(
      Math.ceil(family.length / READABLE_MAX_LARGEST_GROUP_SHARE) - family.length
    );

    const groupIds = groupIdByService([...family, ...others]);

    expect(family.length).toBeGreaterThan(MAX_GROUP_SIZE);
    expect(family.length).toBeLessThanOrEqual(
      READABLE_MAX_LARGEST_GROUP_SHARE * (family.length + others.length)
    );
    expect(groupIds['acme-cart-0']).toBe('namePrefix:acme-cart-');
    expect(groupIds['acme-pay-0']).toBe('namePrefix:acme-pay-');
  });

  it('puts services whose first segment no other service shares in one group with no prefix', () => {
    const groupIds = groupIdByService([
      'cart-api',
      'cart-worker',
      'checkout-api',
      'inventoryService',
      'payments',
      '',
    ]);

    expect(groupIds).toMatchObject({
      'checkout-api': 'noValue',
      inventoryService: 'noValue',
      payments: 'noValue',
      '': 'noValue',
    });
  });
});
