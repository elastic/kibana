/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_SEVERITY_BUCKETS } from './constants';
import type { SeverityBucketsQueryInput } from './investigation';
import { severityBucketsQuerySchema } from './investigation';

const START = '2026-12-23T00:00:00.000Z';
const HOUR = 3600;
const after = (ms: number) => new Date(Date.parse(START) + ms).toISOString();

const parses = (query: Partial<SeverityBucketsQueryInput>) =>
  severityBucketsQuerySchema.safeParse(query).success;

describe('severityBucketsQuerySchema', () => {
  const valid = {
    created_after: START,
    created_before: after(HOUR * 1000),
    bucket_size_seconds: 60,
  };

  it.each([
    ['created_after is missing', { created_after: undefined }],
    ['created_before is missing', { created_before: undefined }],
    ['a date is malformed', { created_before: '2026-12-23 01:00' }],
    ['the range is empty', { created_before: START }],
    [
      'created_before is before created_after in another offset',
      { created_after: '2026-12-23T03:00:00+02:00', created_before: '2026-12-23T00:30:00Z' },
    ],
    [
      'the bucket is shorter than a minute',
      { created_before: after(60_000), bucket_size_seconds: 30 },
    ],
    ['the bucket size is not an integer', { bucket_size_seconds: 60.5 }],
    [
      'the range spans more buckets than the limit',
      { created_before: after(MAX_SEVERITY_BUCKETS * HOUR * 1000 + 1), bucket_size_seconds: HOUR },
    ],
  ])('rejects the query when %s', (_, override) => {
    expect(parses({ ...valid, ...override })).toBe(false);
  });

  it('reports only the malformed date, not the range checks', () => {
    const result = severityBucketsQuerySchema.safeParse({ ...valid, created_after: 'garbage' });

    expect(result.error?.issues.map(({ path }) => path)).toEqual([['created_after']]);
  });

  it('compares the range bounds as instants across offsets', () => {
    expect(
      parses({
        ...valid,
        created_after: '2026-12-23T01:00:00+02:00',
        created_before: '2026-12-23T00:30:00Z',
      })
    ).toBe(true);
  });

  it('accepts a range of exactly the bucket limit', () => {
    expect(
      parses({
        ...valid,
        created_before: after(MAX_SEVERITY_BUCKETS * HOUR * 1000),
        bucket_size_seconds: String(HOUR),
      })
    ).toBe(true);
  });
});
