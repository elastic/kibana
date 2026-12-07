/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  computeEffectiveTags,
  groupTagsByKey,
  matchesTagFilter,
  normalizeTag,
  normalizeTags,
} from './tags';

const SPACE_VOCABULARY = {
  keys: ['team', 'service'],
  aliases: { owner: 'team', 'service.name': 'service' },
};

describe('normalizeTag', () => {
  it('keeps any tag as typed, trimming the ends', () => {
    expect(normalizeTag('  Payments incident  ')).toEqual({ tag: 'Payments incident' });
    expect(normalizeTag('customer:Acme')).toEqual({ tag: 'customer:Acme' });
    expect(normalizeTag('INC-1234')).toEqual({ tag: 'INC-1234' });
    expect(normalizeTag('Team: Search Platform')).toEqual({ tag: 'Team: Search Platform' });
  });

  it('tidies tags under the keys a space declares, including their aliases', () => {
    expect(normalizeTag(' Team: Search Platform ', SPACE_VOCABULARY)).toEqual({
      tag: 'team:search-platform',
    });
    expect(normalizeTag('owner:Resilience', SPACE_VOCABULARY)).toEqual({ tag: 'team:resilience' });
    expect(normalizeTag('service.name:Shipping', SPACE_VOCABULARY)).toEqual({
      tag: 'service:shipping',
    });
    expect(normalizeTag('customer:Acme', SPACE_VOCABULARY)).toEqual({ tag: 'customer:Acme' });
  });

  it('rejects an empty tag, an empty value under a declared key and a very long tag', () => {
    expect(normalizeTag('   ')).toHaveProperty('error');
    expect(normalizeTag('team:  ', SPACE_VOCABULARY)).toHaveProperty('error');
    expect(normalizeTag('x'.repeat(101))).toHaveProperty('error');
    expect(normalizeTag(`team:${'a'.repeat(65)}`, SPACE_VOCABULARY)).toHaveProperty('error');
  });
});

describe('normalizeTags', () => {
  it('dedupes, sorts and reports errors', () => {
    expect(normalizeTags(['urgent', 'Urgent', 'billing', ' '])).toEqual({
      tags: ['Urgent', 'billing', 'urgent'],
      errors: [{ input: ' ', error: expect.stringContaining('empty') }],
    });
  });
});

describe('computeEffectiveTags', () => {
  it('keeps a user-removed agent tag removed', () => {
    expect(
      computeEffectiveTags({ agentTags: ['team:a', 'service:x'], removedTags: ['team:a'] })
    ).toEqual(['service:x']);
  });

  it('keeps user tags when the agent rewrites its own', () => {
    expect(computeEffectiveTags({ agentTags: [], userTags: ['team:b'] })).toEqual(['team:b']);
  });
});

describe('matchesTagFilter', () => {
  const tags = ['team:search', 'service:checkout'];

  it('matches any value within a key', () => {
    expect(matchesTagFilter(tags, ['team:payments', 'team:search'])).toBe(true);
  });

  it('requires every key to match', () => {
    expect(matchesTagFilter(tags, ['team:search', 'service:cart'])).toBe(false);
    expect(matchesTagFilter(tags, ['team:search', 'service:checkout'])).toBe(true);
  });

  it('matches everything when there is no filter', () => {
    expect(matchesTagFilter([], undefined)).toBe(true);
  });
});

describe('groupTagsByKey', () => {
  it('groups by key, with tags that have no key together', () => {
    expect(groupTagsByKey(['team:a', 'team:b', 'env:prod', 'urgent', 'p1'])).toEqual({
      team: ['team:a', 'team:b'],
      env: ['env:prod'],
      '': ['urgent', 'p1'],
    });
  });
});
