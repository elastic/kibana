/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toSourceRequestBuckets } from './source_requests_chart';

describe('toSourceRequestBuckets', () => {
  it('has every bucket of the window, splits the failures by class, and 0 for a bucket with no point', () => {
    const buckets = toSourceRequestBuckets({
      bucketMs: 60000,
      unit: '{request}',
      window: { start: '2026-10-19T11:45:00.000Z', end: '2026-10-19T11:48:00.000Z' },
      points: [
        {
          start: '2026-10-19T11:46:00.000Z',
          total: 50,
          failed: 10,
          authentication: 6,
          authorization: 0,
          throttled: 3,
        },
      ],
    });

    expect(buckets).toEqual([
      {
        x: Date.parse('2026-10-19T11:45:00.000Z'),
        accepted: 0,
        authentication: 0,
        authorization: 0,
        throttled: 0,
        other: 0,
      },
      {
        x: Date.parse('2026-10-19T11:46:00.000Z'),
        accepted: 40,
        authentication: 6,
        authorization: 0,
        throttled: 3,
        other: 1,
      },
      {
        x: Date.parse('2026-10-19T11:47:00.000Z'),
        accepted: 0,
        authentication: 0,
        authorization: 0,
        throttled: 0,
        other: 0,
      },
    ]);
  });
});
