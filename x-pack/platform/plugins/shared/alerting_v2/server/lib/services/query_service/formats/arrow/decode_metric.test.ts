/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  decodeAggregateMetricDouble,
  decodeExponentialHistogram,
  decodeHistogram,
  decodeTDigest,
} from './decode_metric';

const emptyBuckets = { indices: [], counts: [] };

describe('decodeAggregateMetricDouble', () => {
  it('formats the metrics as JSON text with Java double notation', () => {
    expect(decodeAggregateMetricDouble({ min: 1, max: 1.5e7, sum: 1e-5, value_count: 3 })).toBe(
      '{"min":1.0,"max":1.5E7,"sum":1.0E-5,"value_count":3}'
    );
  });

  it('omits absent metrics', () => {
    expect(decodeAggregateMetricDouble({ min: null, max: 2, sum: null, value_count: null })).toBe(
      '{"max":2.0}'
    );
  });

  it('throws on a struct with a missing metric', () => {
    expect(() => decodeAggregateMetricDouble({ min: 1, max: 2, sum: 3 })).toThrow();
  });
});

describe('decodeHistogram', () => {
  it('formats the values and 64-bit counts as JSON text', () => {
    expect(decodeHistogram({ values: [0.1, 1], counts: [3n, 9007199254740993n] })).toBe(
      '{"values":[0.1,1.0],"counts":[3,9007199254740993]}'
    );
  });

  it('formats an empty histogram', () => {
    expect(decodeHistogram({ values: [], counts: [] })).toBe('{"values":[],"counts":[]}');
  });

  it('throws on counts that are not integers', () => {
    expect(() => decodeHistogram({ values: [1], counts: [1.5] })).toThrow();
  });
});

describe('decodeExponentialHistogram', () => {
  it('decodes a full histogram into numbers', () => {
    expect(
      decodeExponentialHistogram({
        scale: 3,
        sum: 10.5,
        min: 0.5,
        max: 4,
        zero: { count: 2n, threshold: 0.001 },
        positive: { indices: [1n, 2n], counts: [3n, 4n] },
        negative: { indices: [-1n], counts: [5n] },
      })
    ).toStrictEqual({
      scale: 3,
      sum: 10.5,
      min: 0.5,
      max: 4,
      zero: { count: 2, threshold: 0.001 },
      positive: { indices: [1, 2], counts: [3, 4] },
      negative: { indices: [-1], counts: [5] },
    });
  });

  it('leaves out an empty zero bucket and empty buckets', () => {
    expect(
      decodeExponentialHistogram({
        scale: -2,
        sum: 1.5,
        min: 1,
        max: 2,
        zero: { count: 0n, threshold: 0 },
        positive: { indices: [0n], counts: [1n] },
        negative: emptyBuckets,
      })
    ).toStrictEqual({
      scale: -2,
      sum: 1.5,
      min: 1,
      max: 2,
      positive: { indices: [0], counts: [1] },
    });
  });

  it('keeps only the non-zero field of the zero bucket', () => {
    expect(
      decodeExponentialHistogram({
        scale: 0,
        sum: 0,
        min: 0,
        max: 0,
        zero: { count: 3n, threshold: 0 },
        positive: emptyBuckets,
        negative: emptyBuckets,
      })
    ).toStrictEqual({ scale: 0, sum: 0, min: 0, max: 0, zero: { count: 3 } });
  });

  it('reduces an empty histogram to its scale', () => {
    expect(
      decodeExponentialHistogram({
        scale: 0,
        sum: null,
        min: null,
        max: null,
        zero: { count: 0n, threshold: 0 },
        positive: emptyBuckets,
        negative: emptyBuckets,
      })
    ).toStrictEqual({ scale: 0 });
  });

  it('throws on a struct with a missing field', () => {
    expect(() => decodeExponentialHistogram({ scale: 0 })).toThrow();
  });
});

describe('decodeTDigest', () => {
  it('formats the digest as JSON text', () => {
    expect(
      decodeTDigest({ min: 0.5, max: 2.5, sum: 5.5, centroids: [0.5, 2.5], counts: [2n, 1n] })
    ).toBe('{"min":0.5,"max":2.5,"sum":5.5,"centroids":[0.5,2.5],"counts":[2,1]}');
  });

  it('omits absent and NaN bounds, as an empty digest has', () => {
    expect(decodeTDigest({ min: null, max: NaN, sum: null, centroids: [], counts: [] })).toBe(
      '{"centroids":[],"counts":[]}'
    );
  });

  it('throws on a non-finite centroid', () => {
    expect(() =>
      decodeTDigest({ min: 1, max: 1, sum: 1, centroids: [Infinity], counts: [1n] })
    ).toThrow();
  });
});
