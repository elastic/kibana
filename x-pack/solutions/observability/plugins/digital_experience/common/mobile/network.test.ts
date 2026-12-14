/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql } from '@elastic/esql';
import {
  ENDPOINT_ID_SEGMENT_PATTERN,
  HTTP_CANCELLED_ERROR_TYPES,
  classifyMobileHttpRequests,
  mobileHttpRequests,
  toMobileEndpoint,
  type MobileEndpointRow,
} from './network';
import { OTEL_TRACES_INDEX } from '../otel_data';

const OPTIONS = { environment: 'production', indices: [OTEL_TRACES_INDEX] };

describe('mobileHttpRequests', () => {
  const buildQuery = (options: Partial<typeof OPTIONS> & { cancelledErrorTypes?: string[] } = {}) =>
    mobileHttpRequests({ serviceName: 'shop-android' }, { ...OPTIONS, ...options }).toRequest()
      .query;

  it('keeps every client span with a method, as the summaries count requests', () => {
    const query = buildQuery();
    expect(query).toContain('FROM traces-*.otel-*');
    expect(query).toContain('COALESCE(kind == "Client", FALSE)');
    expect(query).toContain('TO_STRING(`attributes.http.request.method`) IS NOT NULL');
    expect(query).toContain('`attributes.server.address`');
  });

  it("reads the space's remote clusters' traces too", () => {
    const query = buildQuery({ indices: [OTEL_TRACES_INDEX, `eu-west:${OTEL_TRACES_INDEX}`] });
    expect(query).toContain(`FROM ${OTEL_TRACES_INDEX}, eu-west:${OTEL_TRACES_INDEX}`);
  });

  it('reads the host and path of url.full with URI_PARTS when the SDK sends neither', () => {
    const query = flat(buildQuery());
    expect(query).toContain('URI_PARTS url_parts = `attributes.url.full`');
    expect(query).toMatch(
      /CASE\(`attributes\.server\.address` != "", `attributes\.server\.address`, `?url_parts\.domain`?\)/
    );
    expect(query).toMatch(
      /CASE\(`attributes\.url\.path` != "", `attributes\.url\.path`, COALESCE\(`?url_parts\.path`?, ""\)\)/
    );
    expect(query.indexOf('DROP url_parts.*')).toBeGreaterThan(query.indexOf('endpoint_path ='));
  });

  it('turns identifier segments into /{id}, the SDK’s url.template first', () => {
    const query = buildQuery();
    expect(query).toContain(ENDPOINT_ID_SEGMENT_PATTERN);
    expect(query).toContain('"/{id}"');
    expect(query).toContain('`attributes.url.template`');
  });

  it('classifies by status code, with one assertion per class', () => {
    const query = buildQuery();
    expect(query).toContain('http_status = TO_LONG(`attributes.http.response.status_code`)');
    expect(query).toContain('is_4xx = COALESCE(http_status >= 400 AND http_status < 500, FALSE)');
    expect(query).toContain('is_5xx = COALESCE(http_status >= 500 AND http_status < 600, FALSE)');
    expect(query).toContain(
      'is_network_failure = (COALESCE(http_status IS NULL OR http_status == 0, TRUE) AND COALESCE(`status.code` == "Error", FALSE))'
    );
    expect(query).toContain('is_failure = (is_4xx OR is_5xx OR is_network_failure)');
    expect(query).toContain(
      'has_outcome = (http_status IS NOT NULL OR COALESCE(`status.code` == "Error", FALSE))'
    );
    expect(query).not.toContain('error.type');
  });

  it('computes the duration in milliseconds, a negative one counting as none', () => {
    expect(flat(buildQuery())).toContain(
      'duration_ms = CASE(duration >= 0, duration / 1000000.0, NULL)'
    );
  });

  describe('cancelled requests', () => {
    it('has no error.type clause while no marker is agreed', () => {
      expect(HTTP_CANCELLED_ERROR_TYPES).toEqual([]);
      expect(buildQuery()).not.toContain('attributes.error.type');
    });

    it('drops the spans carrying a marker, so they are neither failures nor known outcomes', () => {
      const query = buildQuery({ cancelledErrorTypes: ['X'] });
      const drop = query.indexOf('WHERE NOT COALESCE(`attributes.error.type` IN ("X"), FALSE)');
      expect(drop).toBeGreaterThan(-1);
      expect(drop).toBeLessThan(query.indexOf('has_outcome ='));
      expect(drop).toBeLessThan(query.indexOf('is_network_failure ='));
    });

    it('keeps a cancellation without the marker, which counts as a network failure', () => {
      expect(buildQuery({ cancelledErrorTypes: ['X'] })).not.toContain('"java.io.IOException"');
    });
  });
});

const flat = (query: string) => query.replace(/\s+/g, ' ');

describe('classifyMobileHttpRequests', () => {
  it('classifies any documents, so the rollup task counts requests as the tab does', () => {
    const { query } = classifyMobileHttpRequests(esql.from([OTEL_TRACES_INDEX])).toRequest();
    expect(query).toContain(`FROM ${OTEL_TRACES_INDEX}`);
    expect(query).toContain('COALESCE(kind == "Client", FALSE)');
    expect(query).toContain('is_failure = (is_4xx OR is_5xx OR is_network_failure)');
    expect(query).not.toContain('service.name');
  });

  it('drops the cancelled markers it is given', () => {
    const { query } = classifyMobileHttpRequests(esql.from([OTEL_TRACES_INDEX]), ['X']).toRequest();
    expect(query).toContain('WHERE NOT COALESCE(`attributes.error.type` IN ("X"), FALSE)');
  });
});

describe('toMobileEndpoint', () => {
  const row: MobileEndpointRow = {
    method: 'GET',
    host: 'api.example.com',
    endpoint: '/api/orders/{id}',
    count: 4,
    with_outcome: 3,
    client_errors: 1,
    server_errors: 0,
    network_failures: 1,
    slowest_sample: `2026-12-13T10:00:00.000Z ${'a'.repeat(32)}`,
    slowest_duration_ms: 30_000,
    slowest_failed_sample: `2026-12-13T12:00:00.000Z ${'b'.repeat(32)}`,
    slowest_failed_duration_ms: 30_000,
  };

  it("pairs each sample's trace with its own start, even when durations tie", () => {
    const { slowestRequest, slowestFailedRequest } = toMobileEndpoint(row);
    expect(slowestRequest).toMatchObject({
      traceId: 'a'.repeat(32),
      startTime: '2026-12-13T10:00:00.000Z',
      durationMs: 30_000,
    });
    expect(slowestFailedRequest).toMatchObject({
      traceId: 'b'.repeat(32),
      startTime: '2026-12-13T12:00:00.000Z',
    });
  });

  it("keeps the remote cluster of a sample's rollup, and none for this cluster's", () => {
    expect(
      toMobileEndpoint({
        ...row,
        slowest_sample: `2026-12-13T10:00:00.000Z ${'a'.repeat(32)} eu-west`,
      }).slowestRequest
    ).toMatchObject({ traceId: 'a'.repeat(32), cluster: 'eu-west' });
    expect(
      toMobileEndpoint({ ...row, slowest_sample: `2026-12-13T10:00:00.000Z ${'a'.repeat(32)} ` })
        .slowestRequest
    ).not.toHaveProperty('cluster');
  });

  it('has no sample without a payload, or with a malformed one', () => {
    expect(toMobileEndpoint({ ...row, slowest_sample: null }).slowestRequest).toBeNull();
    expect(
      toMobileEndpoint({ ...row, slowest_sample: 'not-a-date abc' }).slowestRequest
    ).toBeNull();
  });

  it('keeps an endpoint without a URL as null, apart from the "/" endpoint', () => {
    const { endpoint, ...rest } = row;
    expect(toMobileEndpoint(rest).endpoint).toBeNull();
    expect(toMobileEndpoint({ ...row, endpoint: '/' }).endpoint).toBe('/');
  });

  it('rates the failures over the known outcomes, not every request', () => {
    expect(toMobileEndpoint(row).failureRate).toBeCloseTo(2 / 3);
    expect(toMobileEndpoint({ ...row, with_outcome: 0 }).failureRate).toBeNull();
  });
});
