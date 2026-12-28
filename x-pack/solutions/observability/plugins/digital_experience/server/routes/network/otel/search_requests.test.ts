/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES, resolveIndices } from '../../../../common/indices';
import { DOMAIN_PATTERN, httpRequestsSearch, resourcesSearch } from './search_requests';

const PARAMS = {
  indices: LOCAL_INDICES,
  serviceName: 'shop',
  start: 1000,
  end: 2000,
};

describe('the index', () => {
  it('names the remote clusters of the settings', () => {
    const indices = resolveIndices(['eu-west']);

    expect(resourcesSearch({ ...PARAMS, indices }).index).toBe(
      'logs-*.otel-*,eu-west:logs-*.otel-*'
    );
    expect(httpRequestsSearch({ ...PARAMS, indices }).index).toBe(
      'traces-*.otel-*,eu-west:traces-*.otel-*'
    );
  });
});

describe('network filters', () => {
  const url = 'https://Api.Example.com:8443/a?x=42#fragment';
  const params = {
    ...PARAMS,
    filters: { browser: [{ value: 'Chrome', exclude: false }] },
    facets: {
      domain: [{ value: 'Api.Example.com', exclude: false }],
      requestUrl: [{ value: url, exclude: true }],
      method: [{ value: 'POST', exclude: true }],
      statusCode: [
        { value: '500', exclude: false },
        { value: '0', exclude: false },
      ],
    },
  };
  const browser = { terms: { digital_experience_filter_browser: ['Chrome'] } };
  const domain = { terms: { digital_experience_filter_domain: ['api.example.com'] } };
  const requestUrl = { bool: { must_not: [{ terms: { 'url.full': [url] } }] } };
  const status = { terms: { 'http.response.status_code': ['500', '0'] } };
  const method = { bool: { must_not: [{ terms: { 'http.request.method': ['POST'] } }] } };

  it('applies shared dimensions, host and exact URL to both lists but request attributes to spans only', () => {
    const requests = httpRequestsSearch(params);
    const resources = resourcesSearch(params);
    expect(requests.aggs.inEnvironment.filter?.bool?.filter).toEqual(
      expect.arrayContaining([browser, domain, requestUrl, status, method])
    );
    expect(resources.aggs.inEnvironment.filter?.bool?.filter).toEqual([
      { match_all: {} },
      browser,
      domain,
      requestUrl,
    ]);
    expect(resources.aggs).not.toHaveProperty('filterOptions');
    for (const request of [requests, resources]) {
      expect(request.runtime_mappings.digital_experience_filter_domain).toMatchObject({
        type: 'keyword',
        script: { params: { field: 'url.full' }, source: expect.stringContaining('toLowerCase') },
      });
      expect(request.runtime_mappings).toHaveProperty('digital_experience_filter_browser');
      expect(request.query.bool.filter).not.toContainEqual(browser);
    }
  });

  it('counts HTTP client spans in the selected environment except for the current selection', () => {
    const { filterOptions } = httpRequestsSearch({ ...params, environment: 'production' }).aggs;
    expect(JSON.stringify(filterOptions.filter)).toContain('production');
    expect(filterOptions.aggs.method.filter.bool.filter).toEqual([
      browser,
      status,
      domain,
      requestUrl,
    ]);
    expect(filterOptions.aggs.browser.filter.bool.filter).toEqual([
      method,
      status,
      domain,
      requestUrl,
    ]);
    expect(filterOptions.aggs.domain.aggs.selected).toEqual({
      filters: {
        filters: {
          'Api.Example.com': { term: { digital_experience_filter_domain: 'api.example.com' } },
        },
        keyed: false,
      },
    });
    expect(filterOptions.aggs.statusCode.aggs.values).toEqual({
      terms: { field: 'http.response.status_code', size: 10 },
    });
  });

  it.each<[string, string | undefined]>([
    [url, 'api.example.com'],
    ['HTTP://User:Pass@EXAMPLE.com?next=other.org', 'example.com'],
    ['http://127.0.0.1:8080#fragment', '127.0.0.1'],
    ['https://example.com/path@different.test', 'example.com'],
    ['https://example.com', 'example.com'],
    ['ftp://example.com', undefined],
    ['//example.com', undefined],
    ['/relative', undefined],
  ])('extracts the host of %s', (input, host) => {
    expect(new RegExp(DOMAIN_PATTERN).exec(input.toLowerCase())?.[1]).toBe(host);
  });
});

describe('resourcesSearch', () => {
  it('searches every browser log, for the picker to list every environment', () => {
    const request = resourcesSearch(PARAMS);
    const { filter } = request.query.bool;
    const aggs = request.aggs;

    expect(request).toMatchObject({ index: 'logs-*.otel-*', size: 0 });
    expect(filter).toContainEqual({ term: { 'service.name': 'shop' } });
    expect(JSON.stringify(filter)).not.toContain('browser.resource_timing');
    expect(aggs.environments).toBeDefined();
    expect(aggs.inEnvironment.filter).toEqual({ match_all: {} });
  });

  it('lists the resource timings without the API calls', () => {
    const { resources } = resourcesSearch(PARAMS).aggs.inEnvironment.aggs;

    expect(resources.filter.bool.filter).toEqual([
      { term: { event_name: 'browser.resource_timing' } },
    ]);
    expect(resources.filter.bool.must_not).toEqual([
      { terms: { 'browser.resource_timing.initiator_type': ['fetch', 'xmlhttprequest'] } },
    ]);
  });

  it('orders the resources by the p75 duration and flags the render-blocking ones', () => {
    const { urls } = resourcesSearch(PARAMS).aggs.inEnvironment.aggs.resources.aggs;

    // 50, for the table to page through and filter on the render-blocking ones.
    expect(urls.terms).toEqual({
      field: 'url.full',
      size: 50,
      shard_size: 200,
      order: { 'duration.75': 'desc' },
    });
    expect(urls.aggs.duration.percentiles.field).toBe('browser.resource_timing.duration');
    expect(urls.aggs.transferSize.percentiles.field).toBe('browser.resource_timing.transfer_size');
    expect(urls.aggs.renderBlocking.filter.bool.filter).toEqual([
      { term: { 'browser.resource_timing.render_blocking_status': 'blocking' } },
    ]);
  });
});

describe('httpRequestsSearch', () => {
  it('searches the client HTTP spans of the application in the local OTel traces', () => {
    const request = httpRequestsSearch(PARAMS);
    const { filter } = request.query.bool;

    expect(request).toMatchObject({ index: 'traces-*.otel-*', size: 0 });
    expect(filter).toContainEqual({ term: { 'telemetry.sdk.language': 'webjs' } });
    expect(filter).toContainEqual({ term: { kind: 'Client' } });
    expect(filter).toContainEqual({ exists: { field: 'http.request.method' } });
  });

  it('groups by URL and method, with the weighted outcomes and the p95 duration', () => {
    const { requests } = httpRequestsSearch(PARAMS).aggs.inEnvironment.aggs;

    expect(requests.multi_terms).toEqual({
      terms: [{ field: 'url.full' }, { field: 'http.request.method' }],
      size: 10,
      order: { weight: 'desc' },
      collect_mode: 'breadth_first',
    });
    expect(Object.keys(requests.aggs)).toEqual([
      'weight',
      'withOutcome',
      'failed',
      'duration',
      'slowest',
    ]);
    expect(requests.aggs.duration.percentiles).toMatchObject({ field: 'duration', percents: [95] });
  });

  it('takes the slowest request of each group, and the slowest failed one, that has a trace', () => {
    const { requests } = httpRequestsSearch(PARAMS).aggs.inEnvironment.aggs;
    const slowestWithTrace = {
      filter: { exists: { field: 'trace_id' } },
      aggs: {
        request: {
          top_hits: {
            size: 1,
            _source: false,
            fields: ['trace_id', '@timestamp', 'duration', 'http.response.status_code'],
            sort: [{ duration: { order: 'desc' } }],
          },
        },
      },
    };

    expect(requests.aggs.slowest).toEqual(slowestWithTrace);
    expect(requests.aggs.failed.aggs).toEqual({
      weight: { sum: { field: 'digital_experience_session_weight' } },
      slowest: slowestWithTrace,
    });
  });

  it('lists every environment for the picker and filters the requests to the selected one', () => {
    const aggs = httpRequestsSearch({ ...PARAMS, environment: 'staging' }).aggs;

    expect(aggs.environments).toBeDefined();
    expect(aggs.environmentNotDefined).toBeDefined();
    expect(JSON.stringify(aggs.inEnvironment.filter)).toContain('staging');
  });
});
