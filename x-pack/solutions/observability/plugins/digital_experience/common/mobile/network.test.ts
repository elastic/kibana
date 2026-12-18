/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ENDPOINT_ID_SEGMENT_PATTERN,
  HTTP_CANCELLED_ERROR_TYPES,
  httpRequestFailedCondition,
  mobileConnectionsQuery,
  mobileEndpointsQuery,
  mobileHttpRequests,
  mobileRequestFailureRateTrendQuery,
  mobileRequestLatencyTrendQuery,
  mobileRequestStatusTrendQuery,
  toMobileEndpoint,
  type MobileEndpointRow,
} from './network';
import { OTEL_TRACES_INDEX } from '../otel_data';
import { MOBILE_CONNECTION_ROWS, MOBILE_ENDPOINT_ROWS } from '../types/network';

const OPTIONS = { environment: 'production', indices: [OTEL_TRACES_INDEX] };

describe('httpRequestFailedCondition', () => {
  it('fails a 4xx or 5xx status, and no status or the status 0 with an error span', () => {
    expect(httpRequestFailedCondition({ status: 'status', hasNoResponse: 'span_is_error' })).toBe(
      '((status >= 400 AND status < 600) OR (span_is_error AND (status IS NULL OR status == 0)))'
    );
  });
});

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
      /CASE\(`attributes\.url\.path` != "", `attributes\.url\.path`, `?url_parts\.path`?\)/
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
    expect(query).toContain(
      'http_status = CASE(TO_LONG(`attributes.http.response.status_code`) != 0, TO_LONG(`attributes.http.response.status_code`))'
    );
    expect(query).toContain('is_4xx = COALESCE(http_status >= 400 AND http_status < 500, FALSE)');
    expect(query).toContain('is_5xx = COALESCE(http_status >= 500 AND http_status < 600, FALSE)');
    expect(query).toContain(
      'is_network_failure = (http_status IS NULL AND COALESCE(`status.code` == "Error", FALSE))'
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

const PANEL_FILTERS = { serviceName: 'shop-android' };

/** The position of `text` in `query`, failing when it is missing. */
const positionOf = (query: string, text: string): number => {
  const position = query.indexOf(text);
  expect(position).toBeGreaterThan(-1);
  return position;
};

describe('mobileEndpointsQuery', () => {
  const query = flat(mobileEndpointsQuery(PANEL_FILTERS, OPTIONS).toRequest().query);

  it('counts each request once by its trace and span ids, before grouping by endpoint', () => {
    const perSpan = positionOf(query, 'BY trace_id = trace_id, span_id = span_id');
    expect(positionOf(query, 'WHERE span_id IS NOT NULL')).toBeLessThan(perSpan);
    expect(perSpan).toBeLessThan(positionOf(query, 'BY method, host, endpoint'));
  });

  it('computes the 95th percentile and the failure classes in the same pass', () => {
    expect(query).toContain('p95 = PERCENTILE(duration_ms, 95)');
    expect(query).toContain('with_outcome = COUNT(*) WHERE has_outcome');
    expect(query).toContain('network_failures = COUNT(*) WHERE is_network_failure');
  });

  it("pairs each sample's start, trace and cluster in one payload, the cluster from _index", () => {
    expect(query).toContain(`FROM ${OTEL_TRACES_INDEX} METADATA _index`);
    expect(query).toContain(
      'sample_request = CONCAT(TO_STRING(@timestamp), " ", trace_id, " ", request_cluster)'
    );
    expect(query).toContain('slowest_sample = TOP(duration_ms, 1, "desc", sample_request)');
  });

  it('classifies each request by its URL before grouping it per span', () => {
    expect(positionOf(query, 'URI_PARTS url_parts')).toBeLessThan(
      positionOf(query, 'BY trace_id = trace_id, span_id = span_id')
    );
    expect(query).toContain('endpoint = MAX(endpoint)');
  });

  it('sorts by count with ties by key, so the same endpoints make the row limit', () => {
    expect(query).toContain(
      `SORT count DESC, method, host, endpoint | LIMIT ${MOBILE_ENDPOINT_ROWS}`
    );
  });
});

describe('mobileConnectionsQuery', () => {
  const query = flat(mobileConnectionsQuery(PANEL_FILTERS, OPTIONS).toRequest().query);

  it('groups each request once by the connection type and carrier of its span', () => {
    expect(positionOf(query, 'BY trace_id = trace_id, span_id = span_id')).toBeLessThan(
      positionOf(query, 'BY connection_type, carrier')
    );
    expect(query).toContain('p95 = PERCENTILE(duration_ms, 95)');
  });

  it('keeps the carrier on cellular only, so wifi is one row whatever SIM reports it', () => {
    expect(query).toContain(
      'carrier = MAX(CASE(`attributes.network.connection.type` == "cell", CASE(`attributes.network.carrier.name` != "", `attributes.network.carrier.name`, NULL)))'
    );
  });

  it("doesn't parse the URLs or read the clusters, which it doesn't group by", () => {
    expect(query).not.toContain('URI_PARTS');
    expect(query).not.toContain('REPLACE(');
    expect(query).not.toContain('METADATA _index');
    expect(query).not.toContain('endpoint = MAX(endpoint)');
  });

  it('rates the failures over the known outcomes', () => {
    expect(query).toContain(
      'failure_rate = CASE(with_outcome > 0, TO_DOUBLE(failed) / with_outcome)'
    );
    expect(query).toContain(`LIMIT ${MOBILE_CONNECTION_ROWS}`);
  });
});

describe('mobile request trends', () => {
  it.each([
    ['latency', mobileRequestLatencyTrendQuery, 'p95 = PERCENTILE(duration_ms, 95)'],
    ['failure rate', mobileRequestFailureRateTrendQuery, 'failure_rate ='],
    ['status', mobileRequestStatusTrendQuery, 'no_response = COUNT(*) WHERE is_network_failure'],
  ])(
    'buckets each %s request once by its start, leaving Lens the time range',
    (_name, trendQuery, aggregation) => {
      const query = flat(trendQuery(PANEL_FILTERS, OPTIONS));
      expect(positionOf(query, 'BY trace_id = trace_id, span_id = span_id')).toBeLessThan(
        positionOf(query, aggregation)
      );
      expect(query).toContain('BUCKET(@timestamp, 50, ?_tstart, ?_tend)');
      expect(query).toContain('"shop-android"');
      expect(query).not.toContain('?service_name');
    }
  );

  it.each([
    ['latency', mobileRequestLatencyTrendQuery],
    ['failure rate', mobileRequestFailureRateTrendQuery],
    ['status', mobileRequestStatusTrendQuery],
  ])(
    "leaves out a %s span at the range's very end before grouping it, as the tables do",
    (_name, trendQuery) => {
      // Lens's time filter includes the end, so a span there would join a request whose other
      // export is inside the range, or count where the tables don't.
      const query = flat(trendQuery(PANEL_FILTERS, OPTIONS));
      expect(positionOf(query, 'WHERE @timestamp < TO_DATETIME(?_tend)')).toBeLessThan(
        positionOf(query, 'BY trace_id = trace_id, span_id = span_id')
      );
    }
  );

  it.each([
    ['latency', mobileRequestLatencyTrendQuery],
    ['failure rate', mobileRequestFailureRateTrendQuery],
    ['status', mobileRequestStatusTrendQuery],
  ])("doesn't parse the %s requests' URLs, which it doesn't group by", (_name, trendQuery) => {
    const query = flat(trendQuery(PANEL_FILTERS, OPTIONS));
    expect(query).not.toContain('URI_PARTS');
    expect(query).not.toContain('REPLACE(');
  });

  it("doesn't read Lens's range end in the tables, whose time filter already leaves it out", () => {
    expect(flat(mobileEndpointsQuery(PANEL_FILTERS, OPTIONS).toRequest().query)).not.toContain(
      '?_tend'
    );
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

  it('has no time spent without a timed request, apart from a measured zero', () => {
    expect(toMobileEndpoint(row).timeSpentMs).toBeNull();
    expect(toMobileEndpoint({ ...row, time_spent: null }).timeSpentMs).toBeNull();
    expect(toMobileEndpoint({ ...row, time_spent: 0 }).timeSpentMs).toBe(0);
  });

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

  it("keeps the remote cluster of a sample's span, and none for this cluster's", () => {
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
