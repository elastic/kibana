/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES } from '../../../../common/indices';
import { FRUSTRATION_EVENTS } from '../../../../common/otel_data';
import { usageSearch } from './search_request';

/** The runtime field of the page filter, which reads the route of a page and then its URL. */
const PAGE_FIELD = 'digital_experience_filter_pageUrl';

const PARAMS = {
  indices: LOCAL_INDICES,
  serviceName: 'shop',
  start: 1000,
  end: 2000,
  apdexThresholdMs: 3000,
};
const SEGMENT_PARAMS = { ...PARAMS, withSegments: true };

const inEnvironment = (request: ReturnType<typeof usageSearch>) => {
  return request.aggs.inEnvironment;
};

describe('usageSearch', () => {
  it('searches the local OTel logs for aggregations only', () => {
    expect(usageSearch(PARAMS)).toMatchObject({
      index: 'logs-*.otel-*',
      size: 0,
      ignore_unavailable: true,
      allow_partial_search_results: false,
    });
  });

  it('filters the browser documents of the application, page loads, clicks, frustration, vitals and errors only', () => {
    const { filter } = usageSearch(PARAMS).query.bool;

    expect(filter).toContainEqual({ term: { 'telemetry.sdk.language': 'webjs' } });
    expect(filter).toContainEqual({ term: { 'service.name': 'shop' } });
    expect(filter).toContainEqual({
      terms: {
        event_name: [
          'browser.navigation',
          'browser.navigation_timing',
          'browser.user_action.click',
          'elastic.frustration.rage_click',
          'elastic.frustration.dead_click',
          'elastic.frustration.error_click',
          'browser.web_vital',
          'exception',
        ],
      },
    });
  });

  it('groups the web vitals and JS errors by route, to join them to the rows of the top pages', () => {
    const { pageSignals } = inEnvironment(usageSearch(PARAMS)).aggs;

    expect(pageSignals.filter).toEqual({
      bool: { filter: [{ terms: { event_name: ['browser.web_vital', 'exception'] } }] },
    });
    // By the indexed route, no script: these events carry no URL to fall back to. More candidates
    // than rows, as the pages with the most vitals need not be the most loaded.
    expect(pageSignals.aggs.pages.terms).toEqual({ field: 'attributes.url.template', size: 150 });
    expect(pageSignals.aggs.pages.aggs.lcp).toEqual({
      filter: { term: { 'browser.web_vital.name': { value: 'lcp', case_insensitive: true } } },
      aggs: {
        value: {
          percentiles: { field: 'browser.web_vital.value', percents: [75], keyed: false },
        },
      },
    });
    expect(pageSignals.aggs.pages.aggs.jsErrors).toEqual({
      filter: { term: { event_name: 'exception' } },
      aggs: { weight: { sum: { field: 'digital_experience_session_weight' } } },
    });
  });

  it('lists every environment for the picker and filters the usage to the selected one', () => {
    const all = usageSearch(PARAMS).aggs;
    const { aggs } = usageSearch({ ...PARAMS, environment: 'production' });

    expect(all.inEnvironment.filter).toEqual({ match_all: {} });
    expect(aggs.environments).toBeDefined();
    expect(aggs.environmentNames).toBeDefined();
    expect(aggs.environmentNotDefined).toBeDefined();
    expect(JSON.stringify(aggs.inEnvironment.filter)).toContain('production');
    expect(JSON.stringify(aggs.environments)).not.toContain('production');
  });

  const PAGE_LOAD = { term: { event_name: 'browser.navigation_timing' } };
  const ROUTE_CHANGE = {
    bool: {
      filter: [
        { term: { event_name: 'browser.navigation' } },
        { term: { 'attributes.browser.navigation.same_document': true } },
      ],
    },
  };

  it('ranks the top pages by their views, page loads and route changes together', () => {
    const { pageViews } = inEnvironment(usageSearch(PARAMS)).aggs;

    expect(pageViews.filter.bool.filter).toEqual([
      { bool: { should: [PAGE_LOAD, ROUTE_CHANGE], minimum_should_match: 1 } },
    ]);
    // The route of the page, or its URL for an app that reports none: the field the page filter reads
    expect(pageViews.aggs.pages.terms).toEqual({
      field: 'digital_experience_filter_pageUrl',
      // The pages the table pages through, ten at a time.
      size: 50,
      order: { weight: 'desc' },
    });
  });

  it('counts the page loads of each page, with their load time, and its route changes', () => {
    const { aggs } = inEnvironment(usageSearch(PARAMS)).aggs.pageViews.aggs.pages;

    expect(aggs.pageLoads.filter).toEqual(PAGE_LOAD);
    expect(aggs.pageLoads.aggs.loadTime.percentiles).toMatchObject({
      field: 'browser.navigation_timing.load_event_end',
      percents: [75],
    });
    expect(aggs.routeChanges.filter).toEqual(ROUTE_CHANGE);
    // The views are extrapolated for sampling: each count is the sum of the sessions' weights
    const weight = { sum: { field: 'digital_experience_session_weight' } };
    expect(aggs.weight).toEqual(weight);
    expect(aggs.pageLoads.aggs.weight).toEqual(weight);
    expect(aggs.routeChanges.aggs.weight).toEqual(weight);
    // Whether the page is named by its route, which its web vitals are joined on
    expect(aggs.routed.filter).toEqual({ exists: { field: 'attributes.url.template' } });
  });

  it('narrows the page views to the URL text', () => {
    const filters = { pageContains: [{ value: 'cart', exclude: false }] };
    const { pageViews } = inEnvironment(usageSearch({ ...PARAMS, filters })).aggs;

    expect(JSON.stringify(pageViews.filter)).toContain('*cart*');
  });

  it('scores each top page at the Apdex target T on its load event end', () => {
    const { pageLoads } = inEnvironment(usageSearch(PARAMS)).aggs.pageViews.aggs.pages.aggs;

    expect(pageLoads.aggs.apdex).toEqual({
      range: {
        field: 'browser.navigation_timing.load_event_end',
        keyed: true,
        ranges: [
          { key: 'satisfied', to: 3000.001 },
          { key: 'tolerating', from: 3000.001, to: 12000.001 },
          { key: 'frustrated', from: 12000.001 },
        ],
      },
    });
    expect(
      inEnvironment(usageSearch({ ...PARAMS, apdexThresholdMs: 1000 })).aggs.pageViews.aggs.pages
        .aggs.pageLoads.aggs.apdex.range.ranges[0]
    ).toEqual({ key: 'satisfied', to: 1000.001 });
  });

  it('leaves the breakdowns and their segments out when the session summaries give them', () => {
    const { pageLoads, segmentSignals } = inEnvironment(
      usageSearch({ ...SEGMENT_PARAMS, withBreakdowns: false })
    ).aggs;

    expect(Object.keys(pageLoads.aggs)).toEqual(['weight']);
    expect(segmentSignals).toBeUndefined();
  });

  it('reads the breakdowns from the fields the filters read, so a row is a value to filter on', () => {
    const { pageLoads } = inEnvironment(usageSearch(SEGMENT_PARAMS)).aggs;

    expect(pageLoads.aggs.browsers?.terms).toEqual({
      field: 'digital_experience_filter_browser',
      size: 10,
      order: { weight: 'desc' },
    });
    expect(pageLoads.aggs.operatingSystems?.terms).toEqual({
      field: 'digital_experience_filter_os',
      size: 10,
      order: { weight: 'desc' },
    });
    expect(pageLoads.aggs.devices?.terms).toEqual({
      field: 'digital_experience_filter_device',
      size: 10,
      order: { weight: 'desc' },
    });
    // Every country the list pages through, not only the top ten of the other breakdowns.
    expect(pageLoads.aggs.countries?.terms).toEqual({
      field: 'digital_experience_filter_country',
      size: 50,
      order: { weight: 'desc' },
    });
  });

  it('reads the vitals and errors of each segment from the same fields, over the vital and error events', () => {
    const { segmentSignals } = inEnvironment(usageSearch(SEGMENT_PARAMS)).aggs;

    expect(segmentSignals?.filter.bool.filter).toEqual([
      { terms: { event_name: ['browser.web_vital', 'exception'] } },
    ]);
    expect(segmentSignals?.aggs.browsers.terms).toEqual({
      field: 'digital_experience_filter_browser',
      size: 30,
    });
    expect(segmentSignals?.aggs.countries.terms).toEqual({
      field: 'digital_experience_filter_country',
      size: 30,
    });
    expect(Object.keys(segmentSignals?.aggs.devices.aggs ?? {})).toEqual([
      'lcp',
      'inp',
      'jsErrors',
    ]);
  });

  it('leaves the countries and the signals of the segments out unless asked, as the frustration page shows none', () => {
    const { pageLoads, segmentSignals } = inEnvironment(usageSearch(PARAMS)).aggs;

    expect(Object.keys(pageLoads.aggs)).toEqual([
      'weight',
      'browsers',
      'operatingSystems',
      'devices',
    ]);
    expect(segmentSignals).toBeUndefined();
  });

  it('counts the clicks by selector with its tag name', () => {
    const { selectors } = inEnvironment(usageSearch(PARAMS)).aggs.clicks.aggs;

    expect(selectors.terms).toEqual({
      field: 'browser.css_selector',
      size: 10,
      order: { weight: 'desc' },
    });
    expect(selectors.aggs.tagName.terms).toEqual({ field: 'browser.tag_name', size: 1 });
  });

  it('reads the frustration by type, element and page', () => {
    const { frustration } = inEnvironment(usageSearch(PARAMS)).aggs;
    const weight = { sum: { field: 'digital_experience_session_weight' } };
    const byType = { terms: { field: 'event_name', size: 3 }, aggs: { weight } };
    const sessionsByWeight = {
      terms: { field: 'digital_experience_session_weight', size: 1000 },
      aggs: { sessions: { cardinality: { field: 'session.id' } } },
    };

    expect(frustration).toEqual({
      filter: { bool: { filter: [{ terms: { event_name: [...FRUSTRATION_EVENTS] } }] } },
      aggs: {
        weight,
        byType,
        sessionsByWeight,
        elements: {
          terms: { field: 'browser.css_selector', size: 10, order: { weight: 'desc' } },
          aggs: {
            weight,
            byType,
            sessionsByWeight,
            tagName: { terms: { field: 'browser.tag_name', size: 1 } },
            topPage: { terms: { field: 'url.full', size: 1 } },
          },
        },
        pages: {
          // The URL without its query string, so a page's query strings are one row
          terms: { field: 'digital_experience_page_path', size: 30, order: { weight: 'desc' } },
          aggs: { weight, byType, sessionsByWeight },
        },
      },
    });
  });
});

describe('usageSearch with filters', () => {
  const FILTERS = {
    browser: [
      { value: 'Chrome', exclude: false },
      { value: 'Safari', exclude: true },
    ],
    country: [{ value: 'DE', exclude: false }],
    pageUrl: [{ value: 'https://shop.example.com/', exclude: false }],
  };

  it('defines the runtime fields the filters read', () => {
    expect(Object.keys(usageSearch(PARAMS).runtime_mappings)).toEqual([
      'digital_experience_filter_browser',
      'digital_experience_filter_os',
      'digital_experience_filter_device',
      'digital_experience_filter_country',
      'digital_experience_filter_appVersion',
      'digital_experience_filter_pageUrl',
      'digital_experience_page_path',
      'digital_experience_session_weight',
    ]);
  });

  it('adds region and city runtime fields and aggregations when withSegments is true', () => {
    const request = usageSearch({ ...PARAMS, withSegments: true });
    expect(request.runtime_mappings).toHaveProperty('digital_experience_geo_region');
    expect(request.runtime_mappings).toHaveProperty('digital_experience_geo_city');
    const aggs = inEnvironment(request).aggs;
    expect(aggs.pageLoads.aggs).toHaveProperty('regions');
    expect(aggs.pageLoads.aggs).toHaveProperty('cities');
    expect(aggs.segmentSignals?.aggs).toHaveProperty('regions');
    expect(aggs.segmentSignals?.aggs).toHaveProperty('cities');
  });

  it('narrows the pages, breakdowns and clicks to the selected browser, country and page', () => {
    const { filter } = inEnvironment(usageSearch({ ...PARAMS, filters: FILTERS }));

    expect(filter).toEqual({
      bool: {
        filter: [
          { match_all: {} },
          { terms: { digital_experience_filter_browser: ['Chrome'] } },
          { bool: { must_not: [{ terms: { digital_experience_filter_browser: ['Safari'] } }] } },
          { terms: { digital_experience_filter_country: ['DE'] } },
          { terms: { [PAGE_FIELD]: ['https://shop.example.com/'] } },
        ],
      },
    });
  });

  it('narrows the page loads and frustration to the URL text, not the clicks', () => {
    const filters = { pageContains: [{ value: 'cart', exclude: false }] };
    const { pageLoads, clicks, frustration } = inEnvironment(
      usageSearch({ ...PARAMS, filters })
    ).aggs;

    expect(JSON.stringify(pageLoads.filter)).toContain('*cart*');
    expect(JSON.stringify(frustration.filter)).toContain('*cart*');
    expect(clicks.filter).toEqual({
      bool: { filter: [{ term: { event_name: 'browser.user_action.click' } }] },
    });
  });

  it('is unchanged without a selection', () => {
    expect(inEnvironment(usageSearch({ ...PARAMS, filters: {} })).filter).toEqual({
      match_all: {},
    });
  });

  it('keeps the documents the KQL query matches', () => {
    const kuery = { match: { 'browser.name': 'Chrome' } };

    expect(usageSearch({ ...PARAMS, kuery }).query.bool.filter).toContainEqual(kuery);
    expect(usageSearch(PARAMS).query.bool.filter).not.toContainEqual(kuery);
  });
});
