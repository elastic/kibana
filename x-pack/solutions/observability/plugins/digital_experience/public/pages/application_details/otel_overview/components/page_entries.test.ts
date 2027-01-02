/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApplicationEntryPagesResponse } from '../../../../../common/types/overview';
import { pageEntryOf, type PageEntries } from './page_entries';

const RESPONSE: ApplicationEntryPagesResponse = {
  hasSummaries: true,
  entryPages: [
    { page: '/products/{slug}', sessions: 40, recordedSessions: 40, bounceRate: 0.25 },
    { page: '/cart', sessions: 4, recordedSessions: 4, bounceRate: 0.5 },
  ],
  isComplete: true,
  pageSessions: [],
  pageSessionsComplete: { viewed: true, failedRequests: true, exits: true },
  summariesWithoutRoutes: false,
};

const entries = (overrides: Partial<PageEntries> = {}): PageEntries => ({
  response: RESPONSE,
  isLoading: false,
  error: undefined,
  hasQuery: false,
  sessionsHref: () => '/sessions',
  ...overrides,
});

describe('pageEntryOf', () => {
  it('reads the sessions that started on a page by its route, with their bounce rate', () => {
    expect(pageEntryOf(entries(), '/products/{slug}')).toEqual({
      kind: 'known',
      page: '/products/{slug}',
      sessions: 40,
      bounceRate: 0.25,
    });
  });

  it('names a page without a route by the path of its URL, as the summaries do', () => {
    expect(pageEntryOf(entries(), 'https://shop.example.com/cart')).toMatchObject({
      kind: 'known',
      page: '/cart',
      sessions: 4,
    });
  });

  it('shows no bounce rate of too few sessions', () => {
    expect(pageEntryOf(entries(), '/cart')).toMatchObject({ sessions: 4, bounceRate: null });
  });

  it('bounds the bounce rate by the sessions recorded, not by what sampling makes of them', () => {
    // 4 recorded sessions at a rate of 0.1 are 40, which is no sample for a bounce rate
    const sampled = {
      ...RESPONSE,
      entryPages: [{ page: '/cart', sessions: 40, recordedSessions: 4, bounceRate: 0.5 }],
    };

    expect(pageEntryOf(entries({ response: sampled }), '/cart')).toMatchObject({
      sessions: 40,
      bounceRate: null,
    });
  });

  it('counts no session for a page missing from a complete list, and none known from a partial one', () => {
    expect(pageEntryOf(entries(), '/search')).toMatchObject({ kind: 'known', sessions: 0 });
    expect(
      pageEntryOf(entries({ response: { ...RESPONSE, isComplete: false } }), '/search')
    ).toMatchObject({ kind: 'unknown' });
  });

  it('counts no session when the filters match none of the summaries', () => {
    expect(
      pageEntryOf(entries({ response: { ...RESPONSE, entryPages: [] } }), '/cart')
    ).toMatchObject({ kind: 'known', sessions: 0 });
  });

  it('knows no sessions of a page missing from summaries written before they named pages by route', () => {
    const response = { ...RESPONSE, summariesWithoutRoutes: true };
    expect(pageEntryOf(entries({ response }), '/search')).toMatchObject({
      kind: 'unknown',
      reason: expect.stringContaining('before they named pages by route'),
    });
    expect(pageEntryOf(entries({ response }), '/cart')).toMatchObject({ kind: 'known' });
  });

  it('knows none with a query, an error, or no summaries, and waits while loading', () => {
    expect(pageEntryOf(entries({ hasQuery: true }), '/cart')).toMatchObject({ kind: 'unknown' });
    expect(pageEntryOf(entries({ error: new Error('boom') }), '/cart')).toMatchObject({
      kind: 'unknown',
      reason: expect.stringContaining('boom'),
    });
    expect(
      pageEntryOf(
        entries({ response: { ...RESPONSE, hasSummaries: false, entryPages: [] } }),
        '/cart'
      )
    ).toMatchObject({ kind: 'unknown' });
    expect(pageEntryOf(entries({ response: undefined, isLoading: true }), '/cart')).toEqual({
      kind: 'loading',
    });
  });
});
