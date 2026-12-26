/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  NO_ENVIRONMENTS,
  keyBuckets,
  termsAggregate,
  topHitsAggregate,
} from '../../../lib/helpers/aggregate_fixtures.test_helpers';
import type { HttpRequestsAggregations, ResourcesAggregations } from './search_responses';
import { toHttpRequests, toSlowestResources } from './to_network';

type RequestBucket = HttpRequestsAggregations['inEnvironment']['requests']['buckets'][number];
type ResourceBucket =
  ResourcesAggregations['inEnvironment']['resources']['urls']['buckets'][number];

const percentile = (value: number | null) => {
  return {
    values: value === null ? [] : [{ key: 75, value }],
  };
};

/** The `top_hits` of a request the search found, with the fields it asked for. */
const sampleHit = (traceId: string, timestamp: string, durationNs: number) => ({
  trace_id: [traceId],
  '@timestamp': [timestamp],
  duration: [durationNs],
});

const sample = (hit?: ReturnType<typeof sampleHit>) => ({
  doc_count: hit ? 1 : 0,
  request: topHitsAggregate(hit ? [hit] : []),
});

const request = (
  url: string,
  method: string,
  count: number,
  failed: number,
  p95Ns: number | null,
  samples: {
    slowest?: ReturnType<typeof sampleHit>;
    slowestFailed?: ReturnType<typeof sampleHit>;
    weight?: number;
    withOutcomeWeight?: number;
    failedWeight?: number;
  } = {}
): RequestBucket => {
  return {
    key: [url, method],
    key_as_string: `${url}|${method}`,
    doc_count: count,
    weight: { value: samples.weight ?? count },
    withOutcome: { doc_count: count, weight: { value: samples.withOutcomeWeight ?? count } },
    failed: {
      doc_count: failed,
      weight: { value: samples.failedWeight ?? failed },
      slowest: sample(samples.slowestFailed),
    },
    duration: { values: p95Ns === null ? [] : [{ key: 95, value: p95Ns }] },
    slowest: sample(samples.slowest),
  };
};

const resources = (buckets: ResourceBucket[]): ResourcesAggregations => {
  return {
    ...NO_ENVIRONMENTS,
    inEnvironment: {
      doc_count: 0,
      resources: { doc_count: 0, urls: termsAggregate(buckets) },
    },
  };
};

describe('toHttpRequests', () => {
  it('returns no requests without aggregations', () => {
    expect(toHttpRequests(undefined)).toEqual([]);
  });

  it('maps each URL and method in the order of the search, durations from nanoseconds to milliseconds', () => {
    const aggregations: HttpRequestsAggregations = {
      ...NO_ENVIRONMENTS,
      inEnvironment: {
        doc_count: 0,
        requests: termsAggregate([
          request('https://api/cart', 'GET', 6, 0, 1_500_000),
          request('https://api/products', 'GET', 4, 1, 250_000_000),
          request('https://api/products', 'POST', 1, 0, null),
        ]),
      },
    };

    expect(toHttpRequests(aggregations)).toEqual([
      {
        method: 'GET',
        url: 'https://api/cart',
        count: 6,
        p95Ms: 1.5,
        failedCount: 0,
        failedRatio: 0,
        slowestRequest: null,
        slowestFailedRequest: null,
      },
      {
        method: 'GET',
        url: 'https://api/products',
        count: 4,
        p95Ms: 250,
        failedCount: 1,
        failedRatio: 0.25,
        slowestRequest: null,
        slowestFailedRequest: null,
      },
      {
        method: 'POST',
        url: 'https://api/products',
        count: 1,
        p95Ms: null,
        failedCount: 0,
        failedRatio: 0,
        slowestRequest: null,
        slowestFailedRequest: null,
      },
    ]);
  });

  it('maps the slowest request and the slowest failed request of a group, with their traces, whose backend spans are not counted yet', () => {
    const aggregations: HttpRequestsAggregations = {
      ...NO_ENVIRONMENTS,
      inEnvironment: {
        doc_count: 0,
        requests: termsAggregate([
          request('https://api/products', 'GET', 4, 1, 250_000_000, {
            slowest: sampleHit('a'.repeat(32), '2021-01-18T12:30:00.000Z', 900_000_000),
            slowestFailed: sampleHit('b'.repeat(32), '2021-01-18T12:31:00.000Z', 400_000_000),
          }),
        ]),
      },
    };

    const [group] = toHttpRequests(aggregations);

    expect(group.slowestRequest).toEqual({
      traceId: 'a'.repeat(32),
      startTime: '2021-01-18T12:30:00.000Z',
      durationMs: 900,
      backendSpanCount: null,
      openableInApm: null,
      traceIndices: null,
    });
    expect(group.slowestFailedRequest).toEqual({
      traceId: 'b'.repeat(32),
      startTime: '2021-01-18T12:31:00.000Z',
      durationMs: 400,
      backendSpanCount: null,
      openableInApm: null,
      traceIndices: null,
    });
  });

  it('has no sample request for a hit that lacks its trace, start or duration', () => {
    const aggregations: HttpRequestsAggregations = {
      ...NO_ENVIRONMENTS,
      inEnvironment: {
        doc_count: 0,
        requests: termsAggregate([
          request('https://api/products', 'GET', 2, 1, 1_000_000, {
            slowest: { trace_id: [], '@timestamp': ['2021-01-18T12:30:00.000Z'], duration: [1] },
            slowestFailed: { trace_id: ['a'.repeat(32)], '@timestamp': [], duration: [1] },
          }),
        ]),
      },
    };

    const [group] = toHttpRequests(aggregations);

    expect(group.slowestRequest).toBeNull();
    expect(group.slowestFailedRequest).toBeNull();
  });

  it('uses extrapolated weights and rounds mixed-sampling-rate counts', () => {
    // 1 request at 0.25 (weight 4) + 1 at 0.3 (weight 3.333) = 7.333; failed: 1 at 0.3 (weight 3.333)
    const aggregations: HttpRequestsAggregations = {
      ...NO_ENVIRONMENTS,
      inEnvironment: {
        doc_count: 0,
        requests: termsAggregate([
          request('https://api/checkout', 'POST', 2, 1, 100_000_000, {
            weight: 4 + 1 / 0.3,
            withOutcomeWeight: 4 + 1 / 0.3,
            failedWeight: 1 / 0.3,
          }),
        ]),
      },
    };

    expect(toHttpRequests(aggregations)).toEqual([
      {
        method: 'POST',
        url: 'https://api/checkout',
        count: 7,
        p95Ms: 100,
        failedCount: 3,
        failedRatio: 1 / 0.3 / (4 + 1 / 0.3),
        slowestRequest: null,
        slowestFailedRequest: null,
      },
    ]);
  });
});

describe('toSlowestResources', () => {
  it('returns no resources without aggregations', () => {
    expect(toSlowestResources(undefined)).toEqual([]);
  });

  it('flags the render-blocking resources and maps null percentiles', () => {
    const aggregations = resources([
      {
        key: 'https://cdn/app.js',
        doc_count: 2,
        weight: { value: 6.4 },
        duration: percentile(850.5),
        transferSize: percentile(4096),
        initiatorType: termsAggregate(keyBuckets(['script'])),
        renderBlocking: { doc_count: 1 },
      },
      {
        key: 'https://cdn/logo.svg',
        doc_count: 1,
        weight: { value: 1 },
        duration: percentile(null),
        transferSize: percentile(null),
        initiatorType: termsAggregate([]),
        renderBlocking: { doc_count: 0 },
      },
    ]);

    expect(toSlowestResources(aggregations)).toEqual([
      {
        url: 'https://cdn/app.js',
        initiatorType: 'script',
        renderBlocking: true,
        count: 6,
        p75Ms: 850.5,
        transferSizeP75Bytes: 4096,
      },
      {
        url: 'https://cdn/logo.svg',
        initiatorType: null,
        renderBlocking: false,
        count: 1,
        p75Ms: null,
        transferSizeP75Bytes: null,
      },
    ]);
  });
});
