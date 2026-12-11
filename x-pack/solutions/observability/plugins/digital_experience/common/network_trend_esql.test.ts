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

  it('is valid ES|QL', () => {
    const { errors } = Parser.parse(query({ serviceName: 'shop', environment: 'production' }));

    expect(errors).toEqual([]);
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
  it('divides the failed requests by those with a known outcome, and has no point without one', () => {
    const esql = requestFailureRateTrendQuery({ serviceName: 'shop' });

    expect(esql).toContain(
      `failed = COUNT(*) WHERE (attributes.http.response.status_code >= 400 OR ${ERROR_STATUS})`
    );
    expect(esql).toContain(
      `with_outcome = COUNT(*) WHERE (attributes.http.response.status_code IS NOT NULL OR ${ERROR_STATUS})`
    );
    expect(esql).toContain(
      'EVAL failure_rate = CASE(with_outcome > 0, TO_DOUBLE(failed) / with_outcome)'
    );
    expect(esql).toContain('KEEP time, failure_rate');
  });

  it('counts any error span as failed, whatever its status, as the requests table does', () => {
    const esql = requestFailureRateTrendQuery({ serviceName: 'shop' });

    // An error span with the status 0 of a failed XMLHttpRequest, or with a 2xx status, is failed
    expect(esql).toContain(
      'failed = COUNT(*) WHERE (attributes.http.response.status_code >= 400 OR status.code == "Error")'
    );
    expect(esql).not.toContain('status_code IS NULL');
  });
});

describe('requestStatusTrendQuery', () => {
  it('counts the requests of each class of response status, and those without a response', () => {
    const esql = requestStatusTrendQuery({ serviceName: 'shop' });

    expect(esql).toContain(
      'success = COUNT(*) WHERE attributes.http.response.status_code >= 200 AND attributes.http.response.status_code < 300'
    );
    expect(esql).toContain(
      'redirect = COUNT(*) WHERE attributes.http.response.status_code >= 300 AND attributes.http.response.status_code < 400'
    );
    expect(esql).toContain(
      'client_error = COUNT(*) WHERE attributes.http.response.status_code >= 400 AND attributes.http.response.status_code < 500'
    );
    expect(esql).toContain(
      'server_error = COUNT(*) WHERE attributes.http.response.status_code >= 500,'
    );
    expect(esql).toContain(`no_response = COUNT(*) WHERE ${NO_RESPONSE}`);
  });

  it('puts an error span with the status 0 of a failed XMLHttpRequest in no response, in no other class', () => {
    const esql = requestStatusTrendQuery({ serviceName: 'shop' });

    expect(esql).toContain(
      'no_response = COUNT(*) WHERE ((attributes.http.response.status_code IS NULL OR attributes.http.response.status_code == 0)'
    );
    // The status classes start at 200, so the status 0 is counted once, in no response
    expect(esql).not.toMatch(/status_code >= 0\b/);
  });
});
