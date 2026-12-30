/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { TOP_ROWS } from '../../../../common/top_rows';
import {
  keyBuckets,
  NO_ENVIRONMENTS,
  termsAggregate,
} from '../../../lib/helpers/aggregate_fixtures.test_helpers';
import type { UsageAggregations } from './search_response';
import { toUsage } from './to_usage';

const percentile = (value: number | null) => {
  return {
    values: value === null ? [] : [{ key: 75, value }],
  };
};

type Aggregations = UsageAggregations['inEnvironment'];

const w = (value: number) => ({ value });

const sessionsAt = (buckets: Array<[weight: number, sessions: number]>) =>
  termsAggregate(
    buckets.map(([key, value]) => ({
      key,
      doc_count: value,
      sessions: { value },
    }))
  );

const EMPTY_FRUSTRATION: Aggregations['frustration'] = {
  doc_count: 0,
  weight: w(0),
  byType: termsAggregate([]),
  sessionsByWeight: termsAggregate([]),
  elements: termsAggregate([]),
  pages: termsAggregate([]),
};

const byType = (rage = 0, dead = 0, error = 0) => {
  return termsAggregate(
    [
      { key: 'elastic.frustration.rage_click', doc_count: rage, weight: w(rage) },
      { key: 'elastic.frustration.dead_click', doc_count: dead, weight: w(dead) },
      { key: 'elastic.frustration.error_click', doc_count: error, weight: w(error) },
    ].filter(({ doc_count: count }) => count > 0)
  );
};

const logs = (
  pageLoads: Partial<Aggregations['pageLoads']> = {},
  clicks: Aggregations['clicks'] = {
    doc_count: 0,
    weight: w(0),
    selectors: termsAggregate([]),
  },
  frustration: Partial<Aggregations['frustration']> = {},
  pageSignals: Aggregations['pageSignals'] = { doc_count: 0, pages: termsAggregate([]) },
  segmentSignals: Partial<Aggregations['segmentSignals']> = {},
  pageViews: Aggregations['pageViews'] = { doc_count: 0, pages: termsAggregate([]) }
): UsageAggregations => {
  return {
    ...NO_ENVIRONMENTS,
    inEnvironment: {
      doc_count: 0,
      pageLoads: {
        doc_count: 0,
        weight: w(0),
        browsers: termsAggregate([]),
        operatingSystems: termsAggregate([]),
        devices: termsAggregate([]),
        countries: termsAggregate([]),
        ...pageLoads,
      },
      clicks,
      frustration: { ...EMPTY_FRUSTRATION, ...frustration },
      pageSignals,
      pageViews,
      segmentSignals: {
        doc_count: 0,
        browsers: termsAggregate([]),
        operatingSystems: termsAggregate([]),
        devices: termsAggregate([]),
        countries: termsAggregate([]),
        regions: termsAggregate([]),
        cities: termsAggregate([]),
        ...segmentSignals,
      },
    },
  };
};

type PageApdex = Aggregations['pageViews']['pages']['buckets'][number]['pageLoads']['apdex'];

/** The bands as Elasticsearch returns them, under `buckets`, unlike the keyed `range` type infers. */
const apdexBuckets = (satisfied = 0, tolerating = 0, frustrated = 0): PageApdex =>
  ({
    buckets: {
      satisfied: { doc_count: satisfied },
      tolerating: { doc_count: tolerating },
      frustrated: { doc_count: frustrated },
    },
  }) as unknown as PageApdex;

const NO_SIGNALS = {
  lcpP75Ms: null,
  inpP75Ms: null,
  clsP75: null,
  lcpSamples: null,
  inpSamples: null,
  clsSamples: null,
  jsErrors: null,
};
const NO_SEGMENT_SIGNALS = { lcpP75Ms: null, inpP75Ms: null, jsErrors: null };

const EMPTY = {
  topPages: [],
  breakdowns: {
    pageLoads: 0,
    browsers: [],
    operatingSystems: [],
    devices: [],
    countries: [],
    regions: [],
    cities: [],
  },
  hasCountryVitals: false,
  topClicks: [],
  totalClicks: 0,
  frustration: { rageClicks: 0, deadClicks: 0, errorClicks: 0, total: 0, sessions: 0 },
  frustratedElements: [],
  frustratedPages: [],
};

describe('toUsage', () => {
  it('maps missing aggregations to empty lists', () => {
    expect(toUsage(undefined)).toEqual(EMPTY);
    expect(toUsage(logs())).toEqual(EMPTY);
  });

  /** A page of the most viewed, by its page loads and route changes, named by its route or not. */
  const viewedPage = (
    key: string,
    {
      pageLoads = 0,
      routeChanges = 0,
      pageLoadsWeight = pageLoads,
      routeChangesWeight = routeChanges,
      loadTime = null,
      apdex = apdexBuckets(),
      routed = true,
    }: {
      pageLoads?: number;
      routeChanges?: number;
      /** The views the recorded ones stand for, extrapolated for sampling; the same by default. */
      pageLoadsWeight?: number;
      routeChangesWeight?: number;
      loadTime?: number | null;
      apdex?: ReturnType<typeof apdexBuckets>;
      routed?: boolean;
    }
  ) => ({
    key,
    doc_count: pageLoads + routeChanges,
    weight: w(pageLoadsWeight + routeChangesWeight),
    pageLoads: {
      doc_count: pageLoads,
      weight: w(pageLoadsWeight),
      loadTime: percentile(loadTime),
      apdex,
    },
    routeChanges: { doc_count: routeChanges, weight: w(routeChangesWeight) },
    routed: { doc_count: routed ? pageLoads + routeChanges : 0 },
  });
  const withPages = (
    pages: Array<ReturnType<typeof viewedPage>>,
    pageSignals?: Aggregations['pageSignals']
  ) => logs({}, undefined, {}, pageSignals, {}, { doc_count: 0, pages: termsAggregate(pages) });

  it('maps the top pages with their p75 load time, null without a timed load', () => {
    const usage = toUsage(
      withPages([
        viewedPage('https://shop/', {
          pageLoads: 4,
          loadTime: 1200.5,
          apdex: apdexBuckets(2, 1, 1),
          routed: false,
        }),
        viewedPage('https://shop/cart', { pageLoads: 1, routed: false }),
      ])
    );

    expect(usage.topPages).toEqual([
      {
        url: 'https://shop/',
        pageLoads: 4,
        routeChanges: 0,
        loadTimeP75Ms: 1200.5,
        apdex: 0.625,
        apdexSamples: 4,
        ...NO_SIGNALS,
      },
      {
        url: 'https://shop/cart',
        pageLoads: 1,
        routeChanges: 0,
        loadTimeP75Ms: null,
        apdex: null,
        apdexSamples: 0,
        ...NO_SIGNALS,
      },
    ]);
  });

  it('adds the web vitals and JS errors of each page, by its route, and none to a page without', () => {
    const usage = toUsage(
      withPages(
        [
          viewedPage('/products/{slug}', { pageLoads: 4, loadTime: 1200 }),
          // A page of an app without routes: its vitals and errors carry no URL to join on.
          viewedPage('https://shop/cart', { pageLoads: 2, loadTime: 900, routed: false }),
        ],
        {
          doc_count: 12,
          pages: termsAggregate([
            {
              key: '/products/{slug}',
              doc_count: 12,
              lcp: { doc_count: 4, value: percentile(2100) },
              inp: { doc_count: 2, value: percentile(180) },
              cls: { doc_count: 4, value: percentile(null) },
              jsErrors: { doc_count: 0, weight: w(0) },
            },
          ]),
        }
      )
    );

    expect(usage.topPages).toEqual([
      {
        url: '/products/{slug}',
        pageLoads: 4,
        routeChanges: 0,
        loadTimeP75Ms: 1200,
        apdex: null,
        apdexSamples: 0,
        lcpP75Ms: 2100,
        inpP75Ms: 180,
        clsP75: null,
        // The measurements, which the percentiles and the rating need enough of
        lcpSamples: 4,
        inpSamples: 2,
        clsSamples: 4,
        jsErrors: 0,
      },
      {
        url: 'https://shop/cart',
        pageLoads: 2,
        routeChanges: 0,
        loadTimeP75Ms: 900,
        apdex: null,
        apdexSamples: 0,
        ...NO_SIGNALS,
      },
    ]);
  });

  it('measures no vital or error of a routed page with none in the range, instead of not knowing', () => {
    const [page] = toUsage(withPages([viewedPage('/checkout', { pageLoads: 3 })])).topPages;

    expect(page).toMatchObject({
      lcpP75Ms: null,
      lcpSamples: 0,
      inpSamples: 0,
      clsSamples: 0,
      jsErrors: 0,
    });
  });

  it('does not know the vitals of a routed page outside the routes with the most of them', () => {
    const [page] = toUsage(
      withPages([viewedPage('/checkout', { pageLoads: 3 })], {
        doc_count: 500,
        pages: { ...termsAggregate([]), sum_other_doc_count: 500 },
      })
    ).topPages;

    expect(page).toMatchObject(NO_SIGNALS);
  });

  it('counts the route changes of each page apart from its page loads, in the order of views', () => {
    const pages = toUsage(
      withPages([
        // Reached mostly by route changes: the most viewed page, with few page loads
        viewedPage('/products/{slug}', { pageLoads: 3, routeChanges: 9000, loadTime: 1200 }),
        viewedPage('/', { pageLoads: 500, loadTime: 900 }),
        viewedPage('/account/orders/{id}', { routeChanges: 40 }),
      ])
    ).topPages;

    expect(
      pages.map(({ url, pageLoads, routeChanges, loadTimeP75Ms }) => [
        url,
        pageLoads,
        routeChanges,
        loadTimeP75Ms,
      ])
    ).toEqual([
      ['/products/{slug}', 3, 9000, 1200],
      ['/', 500, 0, 900],
      // Reached only by route changes: no page load and no load time
      ['/account/orders/{id}', 0, 40, null],
    ]);
  });

  it('maps the breakdowns with every page load', () => {
    const usage = toUsage(
      logs({
        doc_count: 8,
        weight: w(8),
        browsers: termsAggregate([
          { key: 'Chrome', doc_count: 3, weight: w(3) },
          { key: 'Safari', doc_count: 2, weight: w(2) },
        ]),
        operatingSystems: termsAggregate([{ key: 'macOS', doc_count: 5, weight: w(5) }]),
        devices: termsAggregate([
          { key: 'iPhone', doc_count: 3, weight: w(3) },
          { key: 'desktop', doc_count: 2, weight: w(2) },
        ]),
        countries: termsAggregate([
          { key: 'NL', doc_count: 5, weight: w(5) },
          { key: 'US', doc_count: 3, weight: w(3) },
        ]),
      })
    );

    expect(usage.breakdowns).toEqual({
      pageLoads: 8,
      browsers: [
        { name: 'Chrome', pageLoads: 3, ...NO_SEGMENT_SIGNALS },
        { name: 'Safari', pageLoads: 2, ...NO_SEGMENT_SIGNALS },
      ],
      operatingSystems: [{ name: 'macOS', pageLoads: 5, ...NO_SEGMENT_SIGNALS }],
      devices: [
        { name: 'iPhone', pageLoads: 3, ...NO_SEGMENT_SIGNALS },
        { name: 'desktop', pageLoads: 2, ...NO_SEGMENT_SIGNALS },
      ],
      countries: [
        { name: 'NL', pageLoads: 5, ...NO_SEGMENT_SIGNALS },
        { name: 'US', pageLoads: 3, ...NO_SEGMENT_SIGNALS },
      ],
      regions: [],
      cities: [],
    });
  });

  it('adds the web vitals and JS errors of each segment, by its name, and none to one without', () => {
    const usage = toUsage(
      logs(
        {
          doc_count: 8,
          weight: w(8),
          browsers: termsAggregate([
            { key: 'Chrome', doc_count: 5, weight: w(5) },
            { key: 'Safari', doc_count: 3, weight: w(3) },
          ]),
          countries: termsAggregate([{ key: 'NL', doc_count: 8, weight: w(8) }]),
        },
        undefined,
        {},
        undefined,
        {
          // Safari has no vital or error among the segments read, as one outside the candidates.
          browsers: termsAggregate([
            {
              key: 'Chrome',
              doc_count: 6,
              lcp: { doc_count: 4, value: percentile(2100) },
              inp: { doc_count: 2, value: percentile(180) },
              jsErrors: { doc_count: 3, weight: w(3) },
            },
          ]),
          countries: termsAggregate([
            {
              key: 'NL',
              doc_count: 2,
              lcp: { doc_count: 2, value: percentile(null) },
              inp: { doc_count: 0, value: percentile(null) },
              jsErrors: { doc_count: 0, weight: w(0) },
            },
          ]),
        }
      )
    );

    expect(usage.breakdowns.browsers).toEqual([
      { name: 'Chrome', pageLoads: 5, lcpP75Ms: 2100, inpP75Ms: 180, jsErrors: 3 },
      { name: 'Safari', pageLoads: 3, ...NO_SEGMENT_SIGNALS },
    ]);
    // A segment with errors but no timed vital keeps its error count.
    expect(usage.breakdowns.countries).toEqual([
      { name: 'NL', pageLoads: 8, lcpP75Ms: null, inpP75Ms: null, jsErrors: 0 },
    ]);
  });

  describe('hasCountryVitals', () => {
    const vitalsOf = (lcp: number, inp: number) => ({
      doc_count: lcp + inp,
      lcp: { doc_count: lcp, value: percentile(lcp > 0 ? 2000 : null) },
      inp: { doc_count: inp, value: percentile(inp > 0 ? 200 : null) },
      jsErrors: { doc_count: 0, weight: w(0) },
    });

    it('is true when a web vital has a country, even where no page load of the range has one', () => {
      // The vitals of a page loaded before the range: the breakdown of the page loads has no country.
      const usage = toUsage(
        logs({}, undefined, {}, undefined, {
          countries: termsAggregate([{ key: 'NL', ...vitalsOf(3, 0) }]),
        })
      );

      expect(usage.breakdowns.countries).toEqual([]);
      expect(usage.hasCountryVitals).toBe(true);
    });

    it('is true for an INP alone', () => {
      expect(
        toUsage(
          logs({}, undefined, {}, undefined, {
            countries: termsAggregate([{ key: 'NL', ...vitalsOf(0, 2) }]),
          })
        ).hasCountryVitals
      ).toBe(true);
    });

    it('is false when only JS errors have a country, as the map has nothing to shade by', () => {
      expect(
        toUsage(
          logs({}, undefined, {}, undefined, {
            countries: termsAggregate([{ key: 'NL', ...vitalsOf(0, 0), doc_count: 4 }]),
          })
        ).hasCountryVitals
      ).toBe(false);
    });

    it('is false without any country', () => {
      expect(toUsage(logs()).hasCountryVitals).toBe(false);
      expect(toUsage(undefined).hasCountryVitals).toBe(false);
    });
  });

  it('maps the clicks with their tag name, with every click', () => {
    const usage = toUsage(
      logs(
        {},
        {
          doc_count: 7,
          weight: w(7),
          selectors: termsAggregate([
            {
              key: '#add-to-cart',
              doc_count: 2,
              weight: w(2),
              tagName: termsAggregate(keyBuckets(['BUTTON'])),
            },
            { key: '.card', doc_count: 1, weight: w(1), tagName: termsAggregate([]) },
          ]),
        }
      )
    );

    expect(usage.topClicks).toEqual([
      { cssSelector: '#add-to-cart', tagName: 'BUTTON', count: 2 },
      { cssSelector: '.card', tagName: null, count: 1 },
    ]);
    expect(usage.totalClicks).toBe(7);
  });

  it('maps the frustration summary by type, with every signal and its sessions', () => {
    const usage = toUsage(
      logs({}, undefined, {
        doc_count: 9,
        weight: w(9),
        byType: byType(5, 3, 1),
        sessionsByWeight: sessionsAt([[1, 4]]),
      })
    );

    expect(usage.frustration).toEqual({
      rageClicks: 5,
      deadClicks: 3,
      errorClicks: 1,
      total: 9,
      sessions: 4,
    });
  });

  it('maps the frustrated elements, with the top page as a path', () => {
    const usage = toUsage(
      logs({}, undefined, {
        elements: termsAggregate([
          {
            key: '#buy',
            doc_count: 6,
            weight: w(6),
            byType: byType(4, 2),
            sessionsByWeight: sessionsAt([[1, 3]]),
            tagName: termsAggregate(keyBuckets(['BUTTON'])),
            topPage: termsAggregate(keyBuckets(['https://shop/cart?x=1#top'])),
          },
          {
            key: '.card',
            doc_count: 1,
            weight: w(1),
            byType: byType(0, 0, 1),
            sessionsByWeight: sessionsAt([[1, 1]]),
            tagName: termsAggregate([]),
            topPage: termsAggregate([]),
          },
        ]),
      })
    );

    expect(usage.frustratedElements).toEqual([
      {
        cssSelector: '#buy',
        tagName: 'BUTTON',
        rageClicks: 4,
        deadClicks: 2,
        errorClicks: 0,
        total: 6,
        sessions: 3,
        topPage: '/cart',
      },
      {
        cssSelector: '.card',
        tagName: null,
        rageClicks: 0,
        deadClicks: 0,
        errorClicks: 1,
        total: 1,
        sessions: 1,
        topPage: null,
      },
    ]);
  });

  it('folds the frustrated page URLs into paths: counts add up, sessions take the maximum', () => {
    const usage = toUsage(
      logs({}, undefined, {
        pages: termsAggregate([
          {
            key: 'https://shop/cart?a=1',
            doc_count: 4,
            weight: w(4),
            byType: byType(3, 1),
            sessionsByWeight: sessionsAt([[1, 2]]),
          },
          {
            key: 'https://shop/',
            doc_count: 5,
            weight: w(5),
            byType: byType(0, 0, 5),
            sessionsByWeight: sessionsAt([[1, 5]]),
          },
          {
            key: 'https://shop/cart?a=2',
            doc_count: 3,
            weight: w(3),
            byType: byType(1, 0, 2),
            sessionsByWeight: sessionsAt([[1, 3]]),
          },
        ]),
      })
    );

    expect(usage.frustratedPages).toEqual([
      {
        page: '/cart',
        rageClicks: 4,
        deadClicks: 1,
        errorClicks: 2,
        total: 7,
        sessions: 3,
      },
      { page: '/', rageClicks: 0, deadClicks: 0, errorClicks: 5, total: 5, sessions: 5 },
    ]);
  });

  it('caps the folded pages at TOP_ROWS, by total', () => {
    const urls = Array.from({ length: TOP_ROWS + 5 }, (_, index) => index);
    const usage = toUsage(
      logs({}, undefined, {
        pages: termsAggregate(
          urls.map((index) => ({
            key: `https://shop/page-${index}`,
            doc_count: index + 1,
            weight: w(index + 1),
            byType: byType(index + 1),
            sessionsByWeight: sessionsAt([[1, 1]]),
          }))
        ),
      })
    );

    expect(usage.frustratedPages).toHaveLength(TOP_ROWS);
    expect(usage.frustratedPages[0]).toMatchObject({ page: `/page-${TOP_ROWS + 4}` });
    expect(usage.frustratedPages[TOP_ROWS - 1].total).toBe(6);
  });

  it('skips page buckets without a path', () => {
    const usage = toUsage(
      logs({}, undefined, {
        pages: termsAggregate([
          {
            key: 'null',
            doc_count: 2,
            weight: w(2),
            byType: byType(2),
            sessionsByWeight: sessionsAt([[1, 1]]),
          },
        ]),
      })
    );

    expect(usage.frustratedPages).toEqual([]);
  });

  it('extrapolates counts and distinct frustration sessions across mixed sampling rates', () => {
    // 1 session at 0.25 (weight 4) + 2 sessions at 0.5 (weight 2) + 1 unsampled (weight 1) = 9 sessions
    const usage = toUsage(
      logs(
        {
          doc_count: 3,
          weight: w(9.4),
          browsers: termsAggregate([{ key: 'Chrome', doc_count: 3, weight: w(9.4) }]),
        },
        {
          doc_count: 3,
          weight: w(10.6),
          selectors: termsAggregate([
            {
              key: '#pay',
              doc_count: 2,
              weight: w(6.2),
              tagName: termsAggregate(keyBuckets(['BUTTON'])),
            },
          ]),
        },
        {
          doc_count: 4,
          weight: w(12.4),
          byType: byType(8.4, 4, 0),
          sessionsByWeight: sessionsAt([
            [4, 1],
            [2, 2],
            [1, 1],
          ]),
        },
        {
          doc_count: 2,
          pages: termsAggregate([
            {
              key: '/checkout',
              doc_count: 2,
              lcp: { doc_count: 1, value: percentile(1800) },
              inp: { doc_count: 0, value: percentile(null) },
              cls: { doc_count: 0, value: percentile(null) },
              jsErrors: { doc_count: 2, weight: w(5.6) },
            },
          ]),
        },
        {
          browsers: termsAggregate([
            {
              key: 'Chrome',
              doc_count: 2,
              lcp: { doc_count: 1, value: percentile(1800) },
              inp: { doc_count: 0, value: percentile(null) },
              jsErrors: { doc_count: 2, weight: w(5.6) },
            },
          ]),
        },
        {
          doc_count: 3,
          pages: termsAggregate([
            // 2 loads at 0.25 and 0.5 (weight 6.6), and 1 route change at 0.5 (weight 2)
            viewedPage('/checkout', {
              pageLoads: 2,
              pageLoadsWeight: 6.6,
              routeChanges: 1,
              routeChangesWeight: 2,
              loadTime: 800,
            }),
          ]),
        }
      )
    );

    expect(usage.breakdowns.pageLoads).toBe(9);
    expect(usage.breakdowns.browsers).toEqual([
      { name: 'Chrome', pageLoads: 9, lcpP75Ms: 1800, inpP75Ms: null, jsErrors: 6 },
    ]);
    expect(usage.topPages).toEqual([
      {
        url: '/checkout',
        pageLoads: 7,
        routeChanges: 2,
        loadTimeP75Ms: 800,
        apdex: null,
        apdexSamples: 0,
        lcpP75Ms: 1800,
        inpP75Ms: null,
        clsP75: null,
        lcpSamples: 1,
        inpSamples: 0,
        clsSamples: 0,
        jsErrors: 6,
      },
    ]);
    expect(usage.totalClicks).toBe(11);
    expect(usage.topClicks).toEqual([{ cssSelector: '#pay', tagName: 'BUTTON', count: 6 }]);
    expect(usage.frustration).toEqual({
      rageClicks: 8,
      deadClicks: 4,
      errorClicks: 0,
      total: 12,
      sessions: 9,
    });
  });

  it('maps region and city breakdowns with their segment signals when present', () => {
    const usage = toUsage(
      logs(
        {
          doc_count: 10,
          weight: w(20),
          regions: termsAggregate([{ key: 'California', doc_count: 6, weight: w(12) }]),
          cities: termsAggregate([{ key: 'San Francisco', doc_count: 4, weight: w(8) }]),
        },
        undefined,
        undefined,
        undefined,
        {
          regions: termsAggregate([
            {
              key: 'California',
              doc_count: 6,
              lcp: { doc_count: 3, value: percentile(2100) },
              inp: { doc_count: 2, value: percentile(140) },
              jsErrors: { doc_count: 1, weight: w(2) },
            },
          ]),
          cities: termsAggregate([
            {
              key: 'San Francisco',
              doc_count: 4,
              lcp: { doc_count: 2, value: percentile(1900) },
              inp: { doc_count: 1, value: percentile(120) },
              jsErrors: { doc_count: 0, weight: w(0) },
            },
          ]),
        }
      )
    );

    expect(usage.breakdowns.regions).toEqual([
      { name: 'California', pageLoads: 12, lcpP75Ms: 2100, inpP75Ms: 140, jsErrors: 2 },
    ]);
    expect(usage.breakdowns.cities).toEqual([
      { name: 'San Francisco', pageLoads: 8, lcpP75Ms: 1900, inpP75Ms: 120, jsErrors: 0 },
    ]);
  });
});
