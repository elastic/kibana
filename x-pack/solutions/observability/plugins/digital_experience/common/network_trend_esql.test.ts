/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Parser } from '@elastic/esql';
import {
  requestFailureRateTrendQuery,
  requestLatencyTrendQuery,
  requestStatusTrendQuery,
} from './network_trend_esql';

const QUERIES = {
  latency: requestLatencyTrendQuery,
  failureRate: requestFailureRateTrendQuery,
  status: requestStatusTrendQuery,
};

describe.each(Object.entries(QUERIES))('the %s trend query', (_name, query) => {
  it('counts the client spans with a method of the application, per bucket of the range', () => {
    const esql = query({ serviceName: 'shop' });

    expect(esql).toContain('FROM traces-*.otel-*');
    expect(esql).toContain('resource.attributes.service.name == "shop"');
    expect(esql).toContain('kind == "Client"');
    expect(esql).toContain('attributes.http.request.method IS NOT NULL');
    expect(esql).toContain('BY time = BUCKET(@timestamp, 50, ?_tstart, ?_tend)');
    expect(esql.trim().endsWith('| SORT time')).toBe(true);
  });

  it('reads unmapped attributes as null, so an attribute no index maps does not fail the query', () => {
    expect(query({ serviceName: 'shop' })).toMatch(/^SET unmapped_fields = "NULLIFY";\nFROM /);
  });

  it('keeps one environment in either field, or neither for "Not defined"', () => {
    expect(query({ serviceName: 'shop', environment: 'production' })).toContain(
      '(service.environment == "production" OR resource.attributes.deployment.environment.name == "production")'
    );
    expect(query({ serviceName: 'shop', environment: 'ENVIRONMENT_ALL' })).not.toContain(
      'service.environment =='
    );
  });

  it('escapes the service name', () => {
    expect(query({ serviceName: 'a"b' })).toContain('resource.attributes.service.name == "a\\"b"');
  });

  it('leaves the query unchanged with empty selections', () => {
    expect(query({ serviceName: 'shop', filters: { domain: [], browser: [] } })).toBe(
      query({ serviceName: 'shop' })
    );
  });

  it('narrows requests by the selected facets before aggregating', () => {
    const esql = query({
      serviceName: 'shop',
      filters: {
        browser: [{ value: 'Chrome', exclude: false }],
        os: [{ value: 'Linux', exclude: false }],
        country: [{ value: 'US', exclude: true }],
        method: [
          { value: 'GET', exclude: false },
          { value: 'POST', exclude: false },
        ],
        statusCode: [
          { value: '0', exclude: false },
          { value: '404', exclude: false },
        ],
        domain: [{ value: 'API.Example', exclude: false }],
        requestUrl: [{ value: 'https://API.Example:443/cart?x=*#item', exclude: false }],
      },
    });

    const [requests] = esql.split('| STATS');
    expect(requests).toContain('filter_browser = COALESCE(');
    expect(requests).toContain('filter_os = COALESCE(');
    expect(requests).toContain('filter_country = COALESCE(');
    expect(requests).toContain('filter_browser IN ("Chrome")');
    expect(requests).toContain('filter_os IN ("Linux")');
    expect(requests).toContain('(filter_country IS NULL OR NOT filter_country IN ("US"))');
    expect(requests).toContain('attributes.http.request.method IN ("GET", "POST")');
    expect(requests).toContain('attributes.http.response.status_code IN (0, 404)');
    expect(requests).toContain('filter_domain IN ("api.example")');
    expect(requests).toContain('attributes.url.full IN ("https://API.Example:443/cart?x=*#item")');
    expect(Parser.parse(esql).errors).toEqual([]);
  });

  it('is valid ES|QL', () => {
    const { errors } = Parser.parse(query({ serviceName: 'shop', environment: 'production' }));

    expect(errors).toEqual([]);
  });
});

describe('Network filters', () => {
  it('escapes literal values and keeps missing fields when excluding', () => {
    const esql = requestLatencyTrendQuery({
      serviceName: 'shop',
      filters: {
        method: [{ value: 'a"b', exclude: true }],
        domain: [{ value: 'a"b', exclude: true }],
        requestUrl: [{ value: 'https://example/"\\', exclude: true }],
        statusCode: [
          { value: '500', exclude: true },
          { value: '200) OR true', exclude: true },
        ],
      },
    });

    expect(esql).toContain(
      '(attributes.http.request.method IS NULL OR NOT attributes.http.request.method IN ("a\\"b"))'
    );
    expect(esql).toContain('(filter_domain IS NULL OR NOT filter_domain IN ("a\\"b"))');
    expect(esql).toContain(
      '(attributes.url.full IS NULL OR NOT attributes.url.full IN ("https://example/\\"\\\\"))'
    );
    expect(esql).toContain(
      '(attributes.http.response.status_code IS NULL OR NOT attributes.http.response.status_code IN (500))'
    );
    expect(esql).not.toContain('OR true');
    expect(Parser.parse(esql).errors).toEqual([]);
  });

  it('extracts only the lowercase DNS host or IPv4 address of absolute HTTP(S) URLs', () => {
    const esql = requestLatencyTrendQuery({
      serviceName: 'shop',
      filters: { domain: [{ value: 'api.example', exclude: false }] },
    });
    expect(esql).toContain('TO_LOWER(TO_STRING(attributes.url.full))');
    const pattern = esql.match(/\| GROK \w+ "([^"]+)"/)?.[1];
    expect(pattern).toBeDefined();
    const host = (url: string) =>
      new RegExp(pattern ?? '').exec(url.toLowerCase())?.groups?.filter_domain;
    expect(host('HTTPS://user:pw@API.Example:443/cart?x#y')).toBe('api.example');
    expect(host('http://127.0.0.1?x=@other')).toBe('127.0.0.1');
    expect(host('https://api.example#frag')).toBe('api.example');
    expect(host('https://api.example')).toBe('api.example');
    expect(host('/path/https://api.example')).toBeUndefined();
    expect(host('ftp://api.example')).toBeUndefined();
    expect(host('https://[::1]/')).toBeUndefined();
  });
});

describe('requestLatencyTrendQuery', () => {
  it('takes the median, 95th percentile and average duration, from nanoseconds to milliseconds', () => {
    const esql = requestLatencyTrendQuery({ serviceName: 'shop' });

    expect(esql).toContain(
      'STATS p50 = PERCENTILE(duration, 50), p95 = PERCENTILE(duration, 95), average = AVG(duration) BY'
    );
    expect(esql).toContain(
      'EVAL p50 = p50 / 1000000, p95 = p95 / 1000000, average = average / 1000000'
    );
  });
});

const ERROR_STATUS = 'status.code == "Error"';
const NO_RESPONSE =
  '((attributes.http.response.status_code IS NULL OR attributes.http.response.status_code == 0) AND status.code == "Error")';

describe('requestFailureRateTrendQuery', () => {
  it('divides the weighted failed requests by weighted requests with a known outcome, and has no point without one', () => {
    const esql = requestFailureRateTrendQuery({ serviceName: 'shop' });

    expect(esql).toContain('session_weight = CASE(');
    expect(esql).toContain(
      `failed = SUM(session_weight) WHERE (attributes.http.response.status_code >= 400 OR ${ERROR_STATUS})`
    );
    expect(esql).toContain(
      `with_outcome = SUM(session_weight) WHERE (attributes.http.response.status_code IS NOT NULL OR ${ERROR_STATUS})`
    );
    expect(esql).toContain(
      'EVAL failure_rate = CASE(with_outcome > 0, COALESCE(failed, 0.0) / with_outcome)'
    );
    expect(esql).toContain('KEEP time, failure_rate');
  });

  it('counts any error span as failed, whatever its status, as the requests table does', () => {
    const esql = requestFailureRateTrendQuery({ serviceName: 'shop' });

    // An error span with the status 0 of a failed XMLHttpRequest, or with a 2xx status, is failed
    expect(esql).toContain(
      'failed = SUM(session_weight) WHERE (attributes.http.response.status_code >= 400 OR status.code == "Error")'
    );
    expect(esql).not.toContain('status_code IS NULL');
  });
});

describe('requestStatusTrendQuery', () => {
  it('counts the requests of each class of response status, and those without a response, scaled by session sampling rate', () => {
    const esql = requestStatusTrendQuery({ serviceName: 'shop' });

    expect(esql).toContain('session_weight = CASE(');
    expect(esql).toContain(
      'success = SUM(session_weight) WHERE attributes.http.response.status_code >= 200 AND attributes.http.response.status_code < 300'
    );
    expect(esql).toContain(
      'redirect = SUM(session_weight) WHERE attributes.http.response.status_code >= 300 AND attributes.http.response.status_code < 400'
    );
    expect(esql).toContain(
      'client_error = SUM(session_weight) WHERE attributes.http.response.status_code >= 400 AND attributes.http.response.status_code < 500'
    );
    expect(esql).toContain(
      'server_error = SUM(session_weight) WHERE attributes.http.response.status_code >= 500,'
    );
    expect(esql).toContain(`no_response = SUM(session_weight) WHERE ${NO_RESPONSE}`);
    expect(esql).toContain('success = ROUND(COALESCE(success, 0.0))');
  });

  it('puts an error span with the status 0 of a failed XMLHttpRequest in no response, in no other class', () => {
    const esql = requestStatusTrendQuery({ serviceName: 'shop' });

    expect(esql).toContain(
      'no_response = SUM(session_weight) WHERE ((attributes.http.response.status_code IS NULL OR attributes.http.response.status_code == 0)'
    );
    // The status classes start at 200, so the status 0 is counted once, in no response
    expect(esql).not.toMatch(/status_code >= 0\b/);
  });
});
