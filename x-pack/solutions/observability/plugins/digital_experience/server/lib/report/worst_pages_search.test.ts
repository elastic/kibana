/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES } from '../../../common/indices';
import { CORE_WEB_VITAL_THRESHOLDS } from '../../../common/core_web_vitals';
import { MAX_WORST_PAGE_LENGTH, MAX_WORST_PAGES } from '../../../common/types/scorecard';
import type { ApplicationSearch } from '../../routes/application_tab_route';
import {
  MIN_WORST_PAGE_LOADS,
  toWorstPages,
  worstPagesSearch,
  type WorstPagesAggregations,
} from './worst_pages_search';

const search = {
  serviceName: 'shop',
  start: 1000,
  end: 2000,
  indices: LOCAL_INDICES,
} as ApplicationSearch;

describe('worstPagesSearch', () => {
  const request = worstPagesSearch(search);
  const pages = request.aggs.inEnvironment.aggs.pages;

  it('searches the browser logs of the application in the period, end excluded', () => {
    expect(request.query.bool.filter).toContainEqual({
      range: { '@timestamp': { gte: 1000, lt: 2000, format: 'epoch_millis' } },
    });
    expect(JSON.stringify(request.query)).toContain('shop');
  });

  it('groups the page loads, vitals and errors of each route, most loaded first', () => {
    expect(pages.terms.order).toEqual({ loads: 'desc' });
    expect(Object.keys(pages.aggs)).toEqual(
      expect.arrayContaining(['loads', 'lcp', 'inp', 'cls', 'jsErrors'])
    );
  });

  it('keeps the routes with a vital that is not good and enough page loads, and the most loaded five', () => {
    const { buckets_path: paths, script } = pages.aggs.failing.bucket_selector;

    expect(paths).toEqual({
      loads: 'loads>_count',
      lcp: 'lcp>value[75.0]',
      inp: 'inp>value[75.0]',
      cls: 'cls>value[75.0]',
    });
    expect(script.params.minLoads).toBe(MIN_WORST_PAGE_LOADS);
    // As the vitals are stored, as floats: a CLS of 0.1 is good.
    expect(script.params.limits).toEqual({
      lcp: CORE_WEB_VITAL_THRESHOLDS.lcp.good,
      inp: CORE_WEB_VITAL_THRESHOLDS.inp.good,
      cls: Math.fround(CORE_WEB_VITAL_THRESHOLDS.cls.good),
    });
    expect(pages.aggs.mostLoaded.bucket_sort).toEqual({
      sort: [{ 'loads>_count': { order: 'desc' } }],
      size: MAX_WORST_PAGES,
    });
  });

  it('narrows the page loads by the URL text filters, and takes the kuery', () => {
    const narrowed = worstPagesSearch({
      ...search,
      filters: { pageContains: [{ value: 'cart', exclude: false }] },
      kuery: { match_all: {} },
    });

    expect(JSON.stringify(narrowed.aggs)).toContain('cart');
    expect(narrowed.query.bool.filter).toContainEqual({ match_all: {} });
  });
});

describe('toWorstPages', () => {
  const vital = (value: number | null) => ({
    doc_count: 1,
    value: { values: [{ key: 75, value }] },
  });
  const bucket = (
    key: string,
    loads: number,
    p75s: { lcp?: number | null; inp?: number | null; cls?: number | null }
  ) => ({
    key,
    loads: { doc_count: loads },
    lcp: vital(p75s.lcp ?? null),
    inp: vital(p75s.inp ?? null),
    cls: vital(p75s.cls ?? null),
    jsErrors: { doc_count: 0 },
  });
  const aggregations = (buckets: ReturnType<typeof bucket>[]): WorstPagesAggregations => ({
    inEnvironment: { pages: { buckets } },
  });

  it('lists the vitals that are not good of each page the search kept', () => {
    expect(
      toWorstPages(
        aggregations([
          bucket('/all', 300, { lcp: 5000, inp: 600, cls: 0.3 }),
          bucket('/lcp', 100, { lcp: 3000, inp: 100, cls: 0.01 }),
        ])
      ).map(({ page, failing }) => [page, failing])
    ).toEqual([
      ['/all', ['lcp', 'inp', 'cls']],
      ['/lcp', ['lcp']],
    ]);
  });

  it('does not call a vital at the edge of good, or without samples, failing', () => {
    expect(
      toWorstPages(
        aggregations([
          bucket('/edge', 100, { lcp: 2500, inp: 200, cls: 0.1 }),
          bucket('/unknown', 100, {}),
        ])
      )
    ).toEqual([]);
  });

  it('cuts a query string or a fragment an app reports in a route, as the page filter reads it', () => {
    expect(
      toWorstPages(
        aggregations([
          bucket('/orders/{id}?email=alice@example.com&token=abc#section', 100, { lcp: 4000 }),
          bucket('/cart#/step/2', 90, { lcp: 4000 }),
          bucket('?only=query', 80, { lcp: 4000 }),
        ])
      ).map(({ page }) => page)
    ).toEqual(['/orders/{id}', '/cart#/step/2']);
  });

  it('keeps at most five pages, and leaves out one too long to be a route', () => {
    const many = Array.from({ length: 8 }, (_, index) =>
      bucket(`/page-${index}`, 100 - index, { lcp: 4000 })
    );

    expect(
      toWorstPages(
        aggregations([bucket('x'.repeat(MAX_WORST_PAGE_LENGTH + 1), 500, { lcp: 4000 }), ...many])
      )
    ).toHaveLength(MAX_WORST_PAGES);
    expect(toWorstPages(aggregations(many)).map(({ page }) => page)).toEqual(
      many.slice(0, MAX_WORST_PAGES).map(({ key }) => key)
    );
  });

  it('has none without a response, or one without routes', () => {
    expect(toWorstPages(undefined)).toEqual([]);
    expect(toWorstPages({ inEnvironment: {} })).toEqual([]);
  });
});
