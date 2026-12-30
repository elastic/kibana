/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES } from '../../../../common/indices';
import { errorsEnvironmentsSearch } from './environments_search';

const PARAMS = { indices: LOCAL_INDICES, serviceName: 'shop', start: 1000, end: 2000 };
const PAGE_FIELD = 'digital_experience_filter_pageUrl';

describe('errorsEnvironmentsSearch', () => {
  it('searches the browser documents of the application in the local OTel logs', () => {
    const request = errorsEnvironmentsSearch(PARAMS);
    const { filter } = request.query.bool;

    expect(request).toMatchObject({ index: 'logs-*.otel-*', size: 0, ignore_unavailable: true });
    expect(filter).toContainEqual({ term: { 'telemetry.sdk.language': 'webjs' } });
    expect(filter).toContainEqual({ term: { 'service.name': 'shop' } });
  });

  it('lists every environment of the application, whatever the groups are filtered to', () => {
    const { aggs } = errorsEnvironmentsSearch(PARAMS);

    expect(aggs.environments).toBeDefined();
    expect(aggs.environmentNames).toBeDefined();
    expect(aggs.environmentNotDefined).toBeDefined();
    expect(Object.keys(aggs)).toHaveLength(3);
  });

  it('keeps the documents the KQL query matches', () => {
    const kuery = { match: { 'browser.name': 'Chrome' } };

    expect(errorsEnvironmentsSearch({ ...PARAMS, kuery }).query.bool.filter).toContainEqual(kuery);
    expect(errorsEnvironmentsSearch(PARAMS).query.bool.filter).not.toContainEqual(kuery);
  });

  it('counts exceptions in the selected environment, ignoring only each facet’s own selection', () => {
    const { aggs, runtime_mappings: runtimeMappings } = errorsEnvironmentsSearch({
      ...PARAMS,
      environment: 'production',
      filters: {
        browser: [{ value: 'Chrome', exclude: false }],
        pageUrl: [{ value: '/cart?id=1', exclude: false }],
      },
      facets: { errorType: [{ value: 'TypeError', exclude: true }] },
      includeFilterOptions: true,
    });
    const browser = { terms: { digital_experience_filter_browser: ['Chrome'] } };
    const excludedType = { bool: { must_not: [{ terms: { 'exception.type': ['TypeError'] } }] } };
    expect(runtimeMappings).toHaveProperty(PAGE_FIELD);
    expect(JSON.stringify(aggs.filterOptions?.filter)).toContain('production');
    expect(aggs.filterOptions?.filter?.bool?.filter).toContainEqual({
      bool: { filter: [{ term: { event_name: 'exception' } }] },
    });
    expect(aggs.filterOptions?.aggs.errorType).toEqual({
      filter: { bool: { filter: [browser, { terms: { [PAGE_FIELD]: ['/cart'] } }] } },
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

  it('keeps the optional parameter when counting a selected route template', () => {
    const route = '/products/:id?';
    const { aggs } = errorsEnvironmentsSearch({
      ...PARAMS,
      filters: { pageUrl: [{ value: route, exclude: false }] },
      includeFilterOptions: true,
    });
    expect(aggs.filterOptions?.aggs.pageUrl.aggs.selected.filters).toEqual({
      keyed: false,
      filters: { [route]: { term: { [PAGE_FIELD]: route } } },
    });
  });
});
