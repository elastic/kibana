/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES } from '../../../../common/indices';
import { NO_STACKTRACE, NO_TYPE, errorsSearch } from './search_request';

/** The runtime field of the page filter, which reads the route of a page and then its URL. */
const PAGE_FIELD = 'digital_experience_filter_pageUrl';

const PARAMS = {
  indices: LOCAL_INDICES,
  serviceName: 'shop',
  start: 1000,
  end: 2000,
};

describe('errorsSearch', () => {
  it('searches the exceptions of the application in the local OTel logs', () => {
    const request = errorsSearch(PARAMS);
    const { filter } = request.query.bool;

    expect(request).toMatchObject({ index: 'logs-*.otel-*', size: 0, ignore_unavailable: true });
    expect(filter).toContainEqual({ term: { 'telemetry.sdk.language': 'webjs' } });
    expect(filter).toContainEqual({ term: { 'service.name': 'shop' } });
    expect(JSON.stringify(filter)).not.toContain('exception');
  });

  it('lists every environment for the picker and filters the groups to the selected one', () => {
    const { aggs } = errorsSearch({ ...PARAMS, environment: 'production' });

    expect(aggs.environments).toBeDefined();
    expect(aggs.environmentNotDefined).toBeDefined();
    expect(JSON.stringify(aggs.inEnvironment.filter)).toContain('production');
    expect(aggs.inEnvironment.aggs.exceptions.filter.bool.filter).toEqual([
      { term: { event_name: 'exception' } },
    ]);
  });

  it('groups the errors by type and stack trace, never by message', () => {
    const { groups } = errorsSearch(PARAMS).aggs.inEnvironment.aggs.exceptions.aggs;

    expect(groups.multi_terms).toEqual({
      terms: [
        { field: 'exception.type', missing: NO_TYPE },
        { field: 'exception.stacktrace', missing: NO_STACKTRACE },
      ],
      size: 100,
    });
    expect(JSON.stringify(errorsSearch(PARAMS))).not.toContain('"field":"exception.message"}');
  });

  it('gives each group its latest message and last occurrence', () => {
    const groupAggs = errorsSearch(PARAMS).aggs.inEnvironment.aggs.exceptions.aggs.groups.aggs;

    expect(groupAggs.message.top_hits).toMatchObject({ size: 1, fields: ['exception.message'] });
    expect(groupAggs.lastSeen).toEqual({ max: { field: '@timestamp' } });
  });
});

describe('errorsSearch with filters', () => {
  const FILTERS = {
    browser: [{ value: 'Chrome', exclude: false }],
    pageUrl: [{ value: 'https://shop.example.com/', exclude: false }],
  };

  it('narrows the groups to the selected browser and page, not the picker environments', () => {
    const request = errorsSearch({ ...PARAMS, filters: FILTERS });

    expect(Object.keys(request.runtime_mappings)).toEqual(
      expect.arrayContaining([
        'digital_experience_filter_browser',
        'digital_experience_filter_pageUrl',
      ])
    );
    // Errors carry the route of their page, which the page filter reads first.
    expect(request.aggs.inEnvironment.filter).toEqual({
      bool: {
        filter: [
          { match_all: {} },
          { terms: { digital_experience_filter_browser: ['Chrome'] } },
          { terms: { [PAGE_FIELD]: ['https://shop.example.com/'] } },
        ],
      },
    });
    expect(request.aggs.environments).toBeDefined();
  });

  it('is unchanged without a selection', () => {
    expect(errorsSearch(PARAMS).aggs.inEnvironment.filter).toEqual({ match_all: {} });
    expect(errorsSearch(PARAMS).aggs).not.toHaveProperty('filterOptions');
  });

  it('matches and counts only the selected optional route template', () => {
    const route = '/products/:id?';
    const { aggs } = errorsSearch({
      ...PARAMS,
      filters: { pageUrl: [{ value: route, exclude: false }] },
      includeFilterOptions: true,
    });

    expect(aggs.inEnvironment.filter?.bool?.filter).toContainEqual({
      terms: { [PAGE_FIELD]: [route] },
    });
    expect(aggs.filterOptions?.aggs.pageUrl.aggs.selected.filters).toEqual({
      keyed: false,
      filters: { [route]: { term: { [PAGE_FIELD]: route } } },
    });
  });

  it('counts exceptions in the selected environment, ignoring only each facet’s own selection', () => {
    const { aggs } = errorsSearch({
      ...PARAMS,
      environment: 'production',
      filters: { ...FILTERS, pageUrl: [{ value: '/cart?id=1', exclude: false }] },
      facets: { errorType: [{ value: 'TypeError', exclude: true }] },
      includeFilterOptions: true,
    });
    const excludedType = { bool: { must_not: [{ terms: { 'exception.type': ['TypeError'] } }] } };
    const page = { terms: { [PAGE_FIELD]: ['/cart'] } };
    const browser = { terms: { digital_experience_filter_browser: ['Chrome'] } };
    expect(aggs.inEnvironment.filter?.bool?.filter).toEqual(
      expect.arrayContaining([browser, page, excludedType])
    );
    expect(JSON.stringify(aggs.filterOptions?.filter)).toContain('production');
    expect(aggs.filterOptions?.filter?.bool?.filter).toContainEqual({
      bool: { filter: [{ term: { event_name: 'exception' } }] },
    });
    expect(aggs.filterOptions?.aggs.errorType).toEqual({
      filter: { bool: { filter: [browser, page] } },
      aggs: {
        values: { terms: { field: 'exception.type', size: 10 } },
        selected: {
          filters: {
            filters: { TypeError: { term: { 'exception.type': 'TypeError' } } },
            keyed: false,
          },
        },
      },
    });
    expect(aggs.filterOptions?.aggs.pageUrl).toMatchObject({
      filter: { bool: { filter: [browser, excludedType] } },
      aggs: {
        selected: { filters: { filters: { '/cart?id=1': { term: { [PAGE_FIELD]: '/cart' } } } } },
      },
    });
  });

  it('keeps the documents the KQL query matches', () => {
    const kuery = { match: { 'browser.name': 'Chrome' } };

    expect(errorsSearch({ ...PARAMS, kuery }).query.bool.filter).toContainEqual(kuery);
    expect(errorsSearch(PARAMS).query.bool.filter).not.toContainEqual(kuery);
  });
});
