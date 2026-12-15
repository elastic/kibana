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

const EMPTY_FRUSTRATION: Aggregations['frustration'] = {
  doc_count: 0,
  byType: termsAggregate([]),
  sessions: { value: 0 },
  elements: termsAggregate([]),
  pages: termsAggregate([]),
};

const byType = (rage = 0, dead = 0, error = 0) => {
  return termsAggregate(
    [
      { key: 'elastic.frustration.rage_click', doc_count: rage },
      { key: 'elastic.frustration.dead_click', doc_count: dead },
      { key: 'elastic.frustration.error_click', doc_count: error },
    ].filter(({ doc_count: count }) => count > 0)
  );
};

const logs = (
  pageLoads: Partial<Aggregations['pageLoads']> = {},
  clicks: Aggregations['clicks'] = {
    doc_count: 0,
    selectors: termsAggregate([]),
  },
  frustration: Partial<Aggregations['frustration']> = {},
  pageSignals: Aggregations['pageSignals'] = { doc_count: 0, pages: termsAggregate([]) },
  segmentSignals: Partial<Aggregations['segmentSignals']> = {},
  routeChanges: Aggregations['routeChanges'] = { doc_count: 0, pages: termsAggregate([]) }
): UsageAggregations => {
  return {
    ...NO_ENVIRONMENTS,
    inEnvironment: {
      doc_count: 0,
      pageLoads: {
        doc_count: 0,
        topPages: termsAggregate([]),
        browsers: termsAggregate([]),
        operatingSystems: termsAggregate([]),
        devices: termsAggregate([]),
        countries: termsAggregate([]),
        ...pageLoads,
      },
      clicks,
      frustration: { ...EMPTY_FRUSTRATION, ...frustration },
      pageSignals,
      routeChanges,
      segmentSignals: {
        doc_count: 0,
        browsers: termsAggregate([]),
        operatingSystems: termsAggregate([]),
        devices: termsAggregate([]),
        countries: termsAggregate([]),
        ...segmentSignals,
      },
    },
  };
};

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

  it('maps the top pages with their p75 load time, null without a timed load', () => {
    const usage = toUsage(
      logs({
        topPages: termsAggregate([
          {
            key: 'https://shop/',
            doc_count: 4,
            loadTime: percentile(1200.5),
          },
          {
            key: 'https://shop/cart',
            doc_count: 1,
            loadTime: percentile(null),
          },
        ]),
      })
    );

    expect(usage.topPages).toEqual([
      { url: 'https://shop/', pageLoads: 4, routeChanges: 0, loadTimeP75Ms: 1200.5, ...NO_SIGNALS },
      {
        url: 'https://shop/cart',
        pageLoads: 1,
        routeChanges: 0,
        loadTimeP75Ms: null,
        ...NO_SIGNALS,
      },
    ]);
  });

  it('adds the web vitals and JS errors of each page, by its route, and none to a page without', () => {
    const usage = toUsage(
      logs(
        {
          topPages: termsAggregate([
            { key: '/products/{slug}', doc_count: 4, loadTime: percentile(1200) },
            // A page of an app without routes: its vitals and errors carry no URL to join on.
            { key: 'https://shop/cart', doc_count: 2, loadTime: percentile(900) },
          ]),
        },
        undefined,
        {},
        {
          doc_count: 12,
          pages: termsAggregate([
            {
              key: '/products/{slug}',
              doc_count: 12,
              lcp: { doc_count: 4, value: percentile(2100) },
              inp: { doc_count: 2, value: percentile(180) },
              cls: { doc_count: 4, value: percentile(null) },
              jsErrors: { doc_count: 0 },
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
        ...NO_SIGNALS,
      },
    ]);
  });

  describe('route changes', () => {
    const routeChanges = (
      buckets: Array<{ key: string; doc_count: number }>,
      sumOtherDocCount = 0
    ): Aggregations['routeChanges'] => ({
      doc_count: 0,
      pages: { ...termsAggregate(buckets), sum_other_doc_count: sumOtherDocCount },
    });
    const withLoads = (
      changes: Aggregations['routeChanges'],
      loadsSumOther = 0
    ): UsageAggregations =>
      logs(
        {
          topPages: {
            ...termsAggregate([
              { key: '/products/{slug}', doc_count: 10, loadTime: percentile(1200) },
              { key: '/', doc_count: 5, loadTime: percentile(900) },
            ]),
            sum_other_doc_count: loadsSumOther,
          },
        },
        undefined,
        undefined,
        undefined,
        undefined,
        changes
      );

    it('counts the in-app route changes of each page apart from its page loads', () => {
      const pages = toUsage(
        withLoads(routeChanges([{ key: '/products/{slug}', doc_count: 30 }]))
      ).topPages;

      expect(
        pages.map(({ url, pageLoads, routeChanges: changes }) => [url, pageLoads, changes])
      ).toEqual([
        ['/products/{slug}', 10, 30],
        // Every route change was counted, so a page without any has none
        ['/', 5, 0],
      ]);
    });

    it('lists a page reached only by route changes, with no page load and no load time', () => {
      const pages = toUsage(
        withLoads(routeChanges([{ key: '/account/orders/{id}', doc_count: 40 }]))
      ).topPages;

      // Ordered by its views, page loads and route changes together
      expect(pages[0]).toEqual({
        url: '/account/orders/{id}',
        pageLoads: 0,
        routeChanges: 40,
        loadTimeP75Ms: null,
        ...NO_SIGNALS,
      });
    });

    it('does not know the route changes of a page outside the most navigated, instead of none', () => {
      const pages = toUsage(
        withLoads(routeChanges([{ key: '/products/{slug}', doc_count: 30 }], 12))
      ).topPages;

      expect(pages.find(({ url }) => url === '/')?.routeChanges).toBeNull();
    });

    it('leaves out a page reached by route changes when not every page load was counted', () => {
      const pages = toUsage(
        withLoads(routeChanges([{ key: '/account/orders/{id}', doc_count: 40 }]), 7)
      ).topPages;

      expect(pages.map(({ url }) => url)).not.toContain('/account/orders/{id}');
    });
  });

  it('maps the breakdowns with every page load', () => {
    const usage = toUsage(
      logs({
        doc_count: 8,
        browsers: termsAggregate([
          { key: 'Chrome', doc_count: 3 },
          { key: 'Safari', doc_count: 2 },
        ]),
        operatingSystems: termsAggregate([{ key: 'macOS', doc_count: 5 }]),
        devices: termsAggregate([
          { key: 'iPhone', doc_count: 3 },
          { key: 'desktop', doc_count: 2 },
        ]),
        countries: termsAggregate([
          { key: 'NL', doc_count: 5 },
          { key: 'US', doc_count: 3 },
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
    });
  });

  it('adds the web vitals and JS errors of each segment, by its name, and none to one without', () => {
    const usage = toUsage(
      logs(
        {
          doc_count: 8,
          browsers: termsAggregate([
            { key: 'Chrome', doc_count: 5 },
            { key: 'Safari', doc_count: 3 },
          ]),
          countries: termsAggregate([{ key: 'NL', doc_count: 8 }]),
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
              jsErrors: { doc_count: 3 },
            },
          ]),
          countries: termsAggregate([
            {
              key: 'NL',
              doc_count: 2,
              lcp: { doc_count: 2, value: percentile(null) },
              inp: { doc_count: 0, value: percentile(null) },
              jsErrors: { doc_count: 0 },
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
      jsErrors: { doc_count: 0 },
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
          selectors: termsAggregate([
            { key: '#add-to-cart', doc_count: 2, tagName: termsAggregate(keyBuckets(['BUTTON'])) },
            { key: '.card', doc_count: 1, tagName: termsAggregate([]) },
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
      logs({}, undefined, { doc_count: 9, byType: byType(5, 3, 1), sessions: { value: 4 } })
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
            byType: byType(4, 2),
            sessions: { value: 3 },
            tagName: termsAggregate(keyBuckets(['BUTTON'])),
            topPage: termsAggregate(keyBuckets(['https://shop/cart?x=1#top'])),
          },
          {
            key: '.card',
            doc_count: 1,
            byType: byType(0, 0, 1),
            sessions: { value: 1 },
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
            byType: byType(3, 1),
            sessions: { value: 2 },
          },
          { key: 'https://shop/', doc_count: 5, byType: byType(0, 0, 5), sessions: { value: 5 } },
          {
            key: 'https://shop/cart?a=2',
            doc_count: 3,
            byType: byType(1, 0, 2),
            sessions: { value: 3 },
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
            byType: byType(index + 1),
            sessions: { value: 1 },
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
          { key: 'null', doc_count: 2, byType: byType(2), sessions: { value: 1 } },
        ]),
      })
    );

    expect(usage.frustratedPages).toEqual([]);
  });
});
