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

describe('normalizeTag', () => {
  it('lowercases, trims and joins whitespace', () => {
    expect(normalizeTag(' Team: Search Platform ')).toEqual({ tag: 'team:search-platform' });
  });

  it('maps alias keys onto ours', () => {
    expect(normalizeTag('owner:Resilience')).toEqual({ tag: 'team:resilience' });
    expect(normalizeTag('environment:prod')).toEqual({ tag: 'env:prod' });
    expect(normalizeTag('service.name:Shipping')).toEqual({ tag: 'service:shipping' });
  });

  it('keeps hierarchy slashes and dots', () => {
    expect(normalizeTag('team:platform/search')).toEqual({ tag: 'team:platform/search' });
    expect(normalizeTag('service:api.v2')).toEqual({ tag: 'service:api.v2' });
  });

  it('keeps any other tag as typed', () => {
    expect(normalizeTag('  Payments incident  ')).toEqual({ tag: 'Payments incident' });
    expect(normalizeTag('customer:Acme')).toEqual({ tag: 'customer:Acme' });
    expect(normalizeTag('INC-1234')).toEqual({ tag: 'INC-1234' });
  });

  it('rejects an empty tag, an empty convention value and a very long tag', () => {
    expect(normalizeTag('   ')).toHaveProperty('error');
    expect(normalizeTag('team:  ')).toHaveProperty('error');
    expect(normalizeTag('x'.repeat(101))).toHaveProperty('error');
    expect(normalizeTag(`team:${'a'.repeat(65)}`)).toHaveProperty('error');
  });
});

describe('normalizeTags', () => {
  it('dedupes, sorts and reports errors', () => {
    expect(normalizeTags(['team:b', 'Team:B', 'service:a', ' '])).toEqual({
      tags: ['service:a', 'team:b'],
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
