/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildTrailUrlSearch, parseTrailUrlState } from './trail_url_state';

describe('trail_url_state', () => {
  it('defaults to 24h page 1', () => {
    expect(parseTrailUrlState('')).toEqual({ range: '24h', page: 1 });
    expect(parseTrailUrlState('?')).toEqual({ range: '24h', page: 1 });
  });

  it('ignores an invalid range', () => {
    expect(parseTrailUrlState('?range=1y')).toEqual({ range: '24h', page: 1 });
    expect(parseTrailUrlState('?range=')).toEqual({ range: '24h', page: 1 });
  });

  it('ignores an invalid page', () => {
    ['0', '-2', '1.5', 'abc', '', '201'].forEach((page) => {
      expect(parseTrailUrlState(`?page=${page}`).page).toBe(1);
    });
    expect(parseTrailUrlState('?page=200').page).toBe(200);
  });

  it('round-trips range, trail, alert and page', () => {
    const state = { range: '30d' as const, trail: 'batch-1', alert: 'alert-9', page: 3 };

    expect(parseTrailUrlState(buildTrailUrlSearch(state))).toEqual(state);
    expect(parseTrailUrlState(`?${buildTrailUrlSearch(state)}`)).toEqual(state);
  });

  it('limits trail and alert to 128 characters', () => {
    const atLimit = 'a'.repeat(128);
    const overLimit = 'a'.repeat(129);

    expect(parseTrailUrlState(`?trail=${atLimit}&alert=${atLimit}`)).toMatchObject({
      trail: atLimit,
      alert: atLimit,
    });
    const parsed = parseTrailUrlState(`?trail=${overLimit}&alert=${overLimit}`);
    expect(parsed.trail).toBeUndefined();
    expect(parsed.alert).toBeUndefined();
    expect(parseTrailUrlState('?trail=&alert=')).toEqual({ range: '24h', page: 1 });
  });

  it('omits defaults and keeps a stable key order when building', () => {
    expect(buildTrailUrlSearch({})).toBe('');
    expect(buildTrailUrlSearch({ range: '24h', page: 1 })).toBe('');
    expect(buildTrailUrlSearch({ alert: 'a', trail: 't', page: 2, range: '7d' })).toBe(
      'range=7d&page=2&trail=t&alert=a'
    );
  });

  it('encodes ids that carry reserved characters', () => {
    const state = { range: '24h' as const, trail: 'a b&c=d', page: 1 };

    expect(parseTrailUrlState(buildTrailUrlSearch(state))).toEqual(state);
  });
});
