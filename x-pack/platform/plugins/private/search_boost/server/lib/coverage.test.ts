/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { BoostProfile, BoostRule } from '../../common/types';
import type { BoostExplanation } from './coverage';
import { getFallbacks, getRuleListItems, groupTargets } from './coverage';

const PROFILES: BoostProfile[] = [
  {
    name: 'fast',
    type: 'indices',
    is_builtin: false,
    min_boost: 1,
    max_boost: 5,
    availability: 'base',
    prewarm: false,
    pinned: false,
  },
  {
    name: 'recent',
    type: 'data_streams',
    is_builtin: false,
    recent: { min_boost: 1, max_boost: 5, max_age: '1d' },
    standard: { min_boost: 1, max_boost: 2, max_age: '7d' },
    background: { min_boost: 1, max_boost: 1 },
  },
];

const rule = (name: string, boostProfile = 'fast'): BoostRule => ({
  name,
  index_pattern: '*',
  boost_profile: boostProfile,
  priority: 0,
  is_builtin: false,
});

const explanation = (
  name: string,
  matchedRuleNames: string[],
  { type = 'indices' }: Partial<BoostExplanation> = {}
): BoostExplanation => ({ name, type, matchedRuleNames });

const getMatches = (rules: BoostRule[], explanations: BoostExplanation[]) =>
  Object.fromEntries(
    getRuleListItems(rules, PROFILES, explanations).map(({ name, matches }) => [name, matches])
  );

describe('getRuleListItems', () => {
  it('adds the type of the rule profile', () => {
    expect(getRuleListItems([rule('logs', 'recent')], PROFILES, [])).toEqual([
      { ...rule('logs', 'recent'), type: 'data_streams', matches: [] },
    ]);
  });

  it('lists what each rule matches, naming the rule that applies instead when outranked', () => {
    expect(
      getMatches(
        [rule('exact'), rule('wildcard'), rule('all')],
        [
          explanation('logs', ['exact', 'wildcard', 'all']),
          explanation('lost', ['wildcard', 'all']),
        ]
      )
    ).toEqual({
      exact: [{ name: 'logs' }],
      wildcard: [{ name: 'logs', outrankedByRuleName: 'exact' }, { name: 'lost' }],
      all: [
        { name: 'logs', outrankedByRuleName: 'exact' },
        { name: 'lost', outrankedByRuleName: 'wildcard' },
      ],
    });
  });

  it('lists rules that match nothing', () => {
    expect(getMatches([rule('unused')], [explanation('logs', [])])).toEqual({ unused: [] });
  });

  it('leaves out rules whose profile is unknown', () => {
    expect(
      getRuleListItems([rule('orphan', 'missing')], PROFILES, [explanation('logs', [])])
    ).toEqual([]);
  });

  it('adds the storage size and retention of each match', () => {
    const details = new Map([
      ['logs', { storageSizeInBytes: 2048, retention: { type: 'infinite' as const } }],
    ]);

    expect(
      getRuleListItems([rule('all')], PROFILES, [explanation('logs', ['all'])], details)[0].matches
    ).toEqual([{ name: 'logs', storageSizeInBytes: 2048, retention: { type: 'infinite' } }]);
  });
});

describe('getFallbacks', () => {
  const RULES = [
    rule('catalog'),
    rule('catalog-eu', 'cheap'),
    rule('products', 'cheap'),
    rule('default_indices', 'default'),
  ];

  it('lists what each deleted rule applies to, with the next rule by rank and its profile', () => {
    const fallbacks = getFallbacks(
      RULES,
      [
        explanation('catalog-products', ['products', 'catalog', 'default_indices']),
        explanation('catalog-eu-1', ['catalog-eu', 'catalog', 'default_indices']),
        explanation('orders', ['default_indices']),
      ],
      ['catalog', 'catalog-eu']
    );

    expect(Object.fromEntries(fallbacks)).toEqual({
      // `catalog` is outranked on `catalog-products`, so deleting it changes nothing there.
      catalog: [],
      // Its next match, `catalog`, is deleted too.
      'catalog-eu': [
        { name: 'catalog-eu-1', nextRuleName: 'default_indices', nextProfileName: 'default' },
      ],
    });
  });

  it('leaves the next rule out when no other rule matches', () => {
    expect(
      getFallbacks(RULES, [explanation('catalog-products', ['catalog'])], ['catalog']).get(
        'catalog'
      )
    ).toEqual([{ name: 'catalog-products', nextRuleName: undefined, nextProfileName: undefined }]);
  });
});

describe('groupTargets', () => {
  it('lists the indices and the data streams apart, with their details', () => {
    const details = new Map([
      ['products', { storageSizeInBytes: 1024 }],
      ['logs-web', { storageSizeInBytes: 2048, retention: { type: 'infinite' as const } }],
    ]);

    expect(
      groupTargets(
        [
          { name: 'products', type: 'indices' },
          { name: 'logs-web', type: 'data_streams' },
          { name: 'reviews', type: 'indices' },
        ],
        details
      )
    ).toEqual({
      indices: [{ name: 'products', storageSizeInBytes: 1024 }, { name: 'reviews' }],
      data_streams: [
        { name: 'logs-web', storageSizeInBytes: 2048, retention: { type: 'infinite' } },
      ],
    });
  });

  it('lists none of a type when there are none', () => {
    expect(groupTargets([])).toEqual({ indices: [], data_streams: [] });
  });
});
