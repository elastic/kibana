/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApplicationEntryPagesResponse } from '../../../../../common/types/overview';
import type { PageEntries } from './page_entries';
import { outcomeRateOf, pageOutcomeOf } from './page_outcomes';

const RESPONSE: ApplicationEntryPagesResponse = {
  hasSummaries: true,
  entryPages: [],
  isComplete: true,
  pageSessions: [
    { page: '/products/{slug}', viewed: 200, recordedViewed: 200, failedRequests: 30, exits: 50 },
    { page: '/cart', viewed: 40, recordedViewed: 40, failedRequests: 0, exits: 10 },
    { page: '/about', viewed: 4, recordedViewed: 4, failedRequests: 1, exits: 2 },
  ],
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

describe('outcomeRateOf', () => {
  it('is the share of the sessions that viewed the page', () => {
    expect(outcomeRateOf(30, 200)).toBe(0.15);
  });

  it('is none with too few sessions that viewed the page, as one of them decides it', () => {
    expect(outcomeRateOf(1, 9)).toBeNull();
    expect(outcomeRateOf(1, 10)).toBe(0.1);
  });

  it('needs the sessions recorded, not what they stand for under sampling, to be enough', () => {
    expect(outcomeRateOf(40, 400, 4)).toBeNull();
    expect(outcomeRateOf(40, 400, 10)).toBe(0.1);
  });

  it('never passes 1, as a journey is cut to its first pages and an exit page may be past them', () => {
    expect(outcomeRateOf(12, 10)).toBe(1);
  });
});

describe('pageOutcomeOf', () => {
  it('reads the sessions of a page by its route', () => {
    expect(pageOutcomeOf(entries(), '/products/{slug}')).toEqual({
      kind: 'known',
      page: '/products/{slug}',
      viewed: 200,
      recordedViewed: 200,
      failedRequests: 30,
      exits: 50,
    });
  });

  it('names a page without a route by the path of its URL, as the summaries do', () => {
    expect(pageOutcomeOf(entries(), 'https://shop.example.com/cart')).toMatchObject({
      kind: 'known',
      page: '/cart',
      viewed: 40,
      exits: 10,
    });
  });

  it('counts a page listed without failed requests as having none, when the list is complete', () => {
    expect(pageOutcomeOf(entries(), '/cart')).toMatchObject({ failedRequests: 0 });
  });

  it('does not know a count of none from a list that left pages out', () => {
    const response = {
      ...RESPONSE,
      pageSessionsComplete: { viewed: true, failedRequests: false, exits: true },
    };

    expect(pageOutcomeOf(entries({ response }), '/cart')).toMatchObject({
      kind: 'known',
      failedRequests: null,
      exits: 10,
    });
  });

  it('counts no session of a page missing from complete lists, and none known from a partial one', () => {
    expect(pageOutcomeOf(entries(), '/search')).toMatchObject({
      kind: 'known',
      viewed: 0,
      failedRequests: 0,
      exits: 0,
    });
    const response = {
      ...RESPONSE,
      pageSessionsComplete: { viewed: false, failedRequests: true, exits: true },
    };
    expect(pageOutcomeOf(entries({ response }), '/search')).toMatchObject({ kind: 'unknown' });
  });

  it('knows no sessions of a page missing from summaries written before they named pages by route', () => {
    const response = { ...RESPONSE, pageSessions: [], summariesWithoutRoutes: true };

    expect(pageOutcomeOf(entries({ response }), '/search')).toMatchObject({
      kind: 'unknown',
      reason: expect.stringContaining('before they named pages by route'),
    });
  });

  it('counts no session when the filters match none of the summaries', () => {
    const response = { ...RESPONSE, pageSessions: [] };

    expect(pageOutcomeOf(entries({ response }), '/cart')).toMatchObject({
      kind: 'known',
      viewed: 0,
    });
  });

  it('knows nothing without summaries, with a query, or after an error, instead of counting none', () => {
    expect(
      pageOutcomeOf(entries({ response: { ...RESPONSE, hasSummaries: false } }), '/cart')
    ).toMatchObject({ kind: 'unknown', reason: expect.stringContaining('No session summaries') });
    expect(pageOutcomeOf(entries({ hasQuery: true }), '/cart')).toMatchObject({
      kind: 'unknown',
      reason: expect.stringContaining('query'),
    });
    expect(
      pageOutcomeOf(entries({ response: undefined, error: new Error('boom') }), '/cart')
    ).toMatchObject({ kind: 'unknown', reason: expect.stringContaining('boom') });
  });

  it('is loading until the first response', () => {
    expect(pageOutcomeOf(entries({ response: undefined, isLoading: true }), '/cart')).toEqual({
      kind: 'loading',
    });
  });
});
