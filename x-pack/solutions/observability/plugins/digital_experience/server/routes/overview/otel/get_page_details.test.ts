/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES } from '../../../../common/indices';
import { summaryPageOf } from '../../../../common/sessions';
import {
  filtersOfPage,
  getPageDetails,
  pageSessionsSearch,
  pageVitalsSearch,
  toPageSegments,
  toPageSessions,
} from './get_page_details';

const PARAMS = {
  serviceName: 'storefront-web',
  start: Date.parse('2026-12-15T00:00:00.000Z'),
  end: Date.parse('2026-12-15T12:00:00.000Z'),
  indices: LOCAL_INDICES,
};

const vital = (samples: number) => ({
  doc_count: samples,
  p75: { values: [{ key: 75, value: samples ? 2000 : null }] },
  upToGood: { doc_count: Math.floor(samples / 2) },
  upToNeedsImprovement: { doc_count: samples },
});

describe('filtersOfPage', () => {
  it('narrows to the page, in place of the page filters, keeping the others', () => {
    expect(
      filtersOfPage(
        {
          browser: [{ value: 'Chrome', exclude: false }],
          pageUrl: [{ value: '/other', exclude: false }],
          pageContains: [{ value: 'checkout', exclude: false }],
        },
        '/products/{slug}'
      )
    ).toEqual({
      browser: [{ value: 'Chrome', exclude: false }],
      pageUrl: [{ value: '/products/{slug}', exclude: false }],
    });
  });
});

describe('summaryPageOf', () => {
  it('names a route as it is, and a URL by its path, as the summaries name a page', () => {
    expect(summaryPageOf('/products/{slug}')).toBe('/products/{slug}');
    expect(summaryPageOf('https://shop.example/cart')).toBe('/cart');
  });
});

describe('pageVitalsSearch', () => {
  it('reads the web vitals of the page, with their ratings, in the environment and filters', () => {
    const search = pageVitalsSearch({ ...PARAMS, environment: 'production', page: '/cart' });
    const filter = JSON.stringify(search.aggs.page.filter);

    expect(filter).toContain('/cart');
    expect(filter).toContain('production');
    expect(Object.keys(search.aggs.page.aggs)).toEqual([
      'lcp',
      'inp',
      'cls',
      'appVersion',
      'browser',
      'os',
      'device',
      'country',
    ]);
    expect(search.aggs.page.aggs.lcp.aggs).toHaveProperty('upToGood');
  });
});

describe('the segments of a page', () => {
  it('breaks the vitals down by the fields the filters read, counting the measurements above the needs-improvement limit', () => {
    const { browser, country } = pageVitalsSearch({ ...PARAMS, page: '/cart' }).aggs.page.aggs;

    expect(browser.terms).toEqual({ field: 'digital_experience_filter_browser', size: 10 });
    expect(country.terms.size).toBe(10);
    expect(JSON.stringify(browser.aggs.lcp.aggs.poor)).toContain('"gt":4000');
    expect(JSON.stringify(browser.aggs.inp.aggs.poor)).toContain('"gt":500');
  });

  it('reads each value with its measurements and poor ones of every vital, and none without data', () => {
    const counts = (samples: number, poor: number) => ({
      doc_count: samples,
      poor: { doc_count: poor },
    });
    const segments = toPageSegments({
      browser: {
        buckets: [
          { key: 'Chrome', lcp: counts(160, 22), inp: counts(100, 1), cls: counts(160, 0) },
        ],
      },
    });

    expect(segments.browser).toEqual([
      {
        name: 'Chrome',
        vitals: {
          lcp: { samples: 160, poor: 22 },
          inp: { samples: 100, poor: 1 },
          cls: { samples: 160, poor: 0 },
        },
      },
    ]);
    expect(segments.country).toEqual([]);
    expect(toPageSegments(undefined).appVersion).toEqual([]);
  });
});

describe('pageSessionsSearch', () => {
  it('counts the sessions that viewed, started on, failed a request on and ended on the page, by the route the summaries name it by', () => {
    const search = pageSessionsSearch({ ...PARAMS, page: 'https://shop.example/cart' });

    expect(search.index).toBe(LOCAL_INDICES.browserSessions);
    expect(search.aggs.viewed).toEqual({ filter: { term: { journey_routes: '/cart' } } });
    expect(search.aggs.started.filter).toEqual({ term: { entry_route: '/cart' } });
    expect(search.aggs.started.aggs.bounced).toEqual({ filter: { term: { bounced: true } } });
    expect(search.aggs.failedRequests).toEqual({
      filter: { term: { failed_request_routes: '/cart' } },
    });
    expect(search.aggs.exits).toEqual({ filter: { term: { exit_route: '/cart' } } });
    expect(search.aggs.withRoutes).toEqual({ filter: { exists: { field: 'journey_routes' } } });
  });
});

describe('toPageSessions', () => {
  const aggregations = {
    withRoutes: { doc_count: 100 },
    viewed: { doc_count: 40 },
    started: { doc_count: 20, bounced: { doc_count: 5 } },
    failedRequests: { doc_count: 8 },
    exits: { doc_count: 15 },
  };

  it('counts the sessions of the page', () => {
    expect(toPageSessions(aggregations, 100)).toEqual({
      sessions: { viewed: 40, started: 20, bounced: 5, failedRequests: 8, exits: 15 },
      sessionsGap: null,
    });
  });

  it('leaves them unknown when the summaries of the range predate the routes, rather than zero', () => {
    expect(toPageSessions({ ...aggregations, withRoutes: { doc_count: 0 } }, 100)).toEqual({
      sessions: null,
      sessionsGap: 'summariesWithoutRoutes',
    });
  });

  it('counts zero sessions when there were none at all', () => {
    expect(
      toPageSessions(
        {
          withRoutes: { doc_count: 0 },
          viewed: { doc_count: 0 },
          started: { doc_count: 0, bounced: { doc_count: 0 } },
          failedRequests: { doc_count: 0 },
          exits: { doc_count: 0 },
        },
        0
      ).sessions
    ).toEqual({ viewed: 0, started: 0, bounced: 0, failedRequests: 0, exits: 0 });
  });
});

describe('getPageDetails', () => {
  const summaries = { from: PARAMS.start - 1, until: PARAMS.end, lagThresholdMs: 0 } as never;
  const esClient = () => {
    const search = jest.fn((name: string) =>
      Promise.resolve(
        name.endsWith('page_details')
          ? {
              aggregations: {
                page: {
                  lcp: vital(40),
                  inp: vital(10),
                  cls: vital(0),
                },
              },
            }
          : {
              hits: { total: { value: 100 } },
              aggregations: {
                withRoutes: { doc_count: 100 },
                viewed: { doc_count: 40 },
                started: { doc_count: 20, bounced: { doc_count: 5 } },
                failedRequests: { doc_count: 8 },
                exits: { doc_count: 15 },
              },
            }
      )
    );
    return { search } as never;
  };

  it('has the vitals of the page with their ratings, and its sessions', async () => {
    const details = await getPageDetails({
      ...PARAMS,
      esClient: esClient(),
      summaries,
      page: '/cart',
    });

    expect(details.webVitals.lcp).toEqual({
      p75Ms: 2000,
      sampleCount: 40,
      ratings: { good: 0.5, needsImprovement: 0.5, poor: 0 },
    });
    expect(details.webVitals.cls).toEqual({ p75: null, sampleCount: 0, ratings: null });
    expect(details.sessions).toEqual({
      viewed: 40,
      started: 20,
      bounced: 5,
      failedRequests: 8,
      exits: 15,
    });
  });

  it('reads no sessions, and says why, with a KQL query or without summaries for the range', async () => {
    const client = esClient();
    const withQuery = await getPageDetails({
      ...PARAMS,
      kuery: { match_all: {} },
      esClient: client,
      summaries,
      page: '/cart',
    });
    expect(withQuery).toMatchObject({ sessions: null, sessionsGap: 'unsupportedFilter' });
    expect((client as unknown as { search: jest.Mock }).search).toHaveBeenCalledTimes(1);

    const withoutSummaries = await getPageDetails({
      ...PARAMS,
      esClient: esClient(),
      summaries: null,
      page: '/cart',
    });
    expect(withoutSummaries).toMatchObject({ sessions: null, sessionsGap: 'noSummaries' });
  });

  it('reads the sessions whatever page filter the Overview has, as the page replaces it', async () => {
    const details = await getPageDetails({
      ...PARAMS,
      filters: { pageUrl: [{ value: '/other', exclude: false }] },
      esClient: esClient(),
      summaries,
      page: '/cart',
    });

    expect(details.sessionsGap).toBeNull();
  });
});
