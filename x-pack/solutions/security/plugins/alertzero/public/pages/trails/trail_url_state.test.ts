/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildTrailUrlSearch, parseTrailUrlState } from './trail_url_state';

describe('trail_url_state', () => {
  it('defaults to 24h page 1', () => {
    expect(parseTrailUrlState('')).toEqual({ range: '24h', page: 1, view: 'summary' });
    expect(parseTrailUrlState('?')).toEqual({ range: '24h', page: 1, view: 'summary' });
  });

  it('ignores an invalid range', () => {
    expect(parseTrailUrlState('?range=1y')).toEqual({ range: '24h', page: 1, view: 'summary' });
    expect(parseTrailUrlState('?range=')).toEqual({ range: '24h', page: 1, view: 'summary' });
  });

  it('ignores an invalid page', () => {
    ['0', '-2', '1.5', 'abc', '', '201'].forEach((page) => {
      expect(parseTrailUrlState(`?page=${page}`).page).toBe(1);
    });
    expect(parseTrailUrlState('?page=200').page).toBe(200);
  });

  it('round-trips range, trail, alert, page and view', () => {
    const state = {
      range: '30d' as const,
      trail: 'batch-1',
      alert: 'alert-9',
      page: 3,
      view: 'graph' as const,
    };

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
    expect(parseTrailUrlState('?trail=&alert=')).toEqual({
      range: '24h',
      page: 1,
      view: 'summary',
    });
  });

  it('omits defaults and keeps a stable key order when building', () => {
    expect(buildTrailUrlSearch({})).toBe('');
    expect(buildTrailUrlSearch({ range: '24h', page: 1, view: 'summary' })).toBe('');
    expect(buildTrailUrlSearch({ alert: 'a', trail: 't', page: 2, range: '7d' })).toBe(
      'range=7d&page=2&trail=t&alert=a'
    );
  });

  describe('view', () => {
    it('reads view=graph as graph', () => {
      expect(parseTrailUrlState('?trail=t&view=graph').view).toBe('graph');
    });

    it('reads view=graph as graph when only an alert is open', () => {
      expect(parseTrailUrlState('?alert=a&view=graph').view).toBe('graph');
    });

    it('ignores view=graph when no trail or alert is open, so a later trail opens on the summary', () => {
      ['?view=graph', '?range=7d&page=2&view=graph', '?trail=&view=graph'].forEach((search) => {
        expect(parseTrailUrlState(search).view).toBe('summary');
      });
      expect(parseTrailUrlState(`?trail=${'a'.repeat(129)}&view=graph`).view).toBe('summary');
    });

    it('falls back to summary when view is absent, empty or not a known view', () => {
      ['', '?trail=t', '?view=', '?view=bogus', '?view=summary', '?view=GRAPH'].forEach(
        (search) => {
          expect(parseTrailUrlState(search).view).toBe('summary');
        }
      );
    });

    it('writes view=graph after alert for a graph view with a trail or an alert open', () => {
      expect(buildTrailUrlSearch({ trail: 't', view: 'graph' })).toBe('trail=t&view=graph');
      expect(buildTrailUrlSearch({ alert: 'a', view: 'graph' })).toBe('alert=a&view=graph');
      expect(
        buildTrailUrlSearch({ alert: 'a', trail: 't', page: 2, range: '7d', view: 'graph' })
      ).toBe('range=7d&page=2&trail=t&alert=a&view=graph');
    });

    it('never writes the summary view', () => {
      expect(buildTrailUrlSearch({ trail: 't', view: 'summary' })).toBe('trail=t');
      expect(buildTrailUrlSearch({ trail: 't' })).toBe('trail=t');
    });

    it('drops view when no trail or alert is open', () => {
      expect(buildTrailUrlSearch({ view: 'graph' })).toBe('');
      expect(buildTrailUrlSearch({ range: '7d', page: 2, view: 'graph' })).toBe('range=7d&page=2');
    });

    it('drops view when the trail and alert ids are over the bound', () => {
      expect(buildTrailUrlSearch({ trail: 'a'.repeat(129), view: 'graph' })).toBe('');
    });
  });

  it('encodes ids that carry reserved characters', () => {
    const state = { range: '24h' as const, trail: 'a b&c=d', page: 1, view: 'summary' as const };

    expect(parseTrailUrlState(buildTrailUrlSearch(state))).toEqual(state);
  });
});
