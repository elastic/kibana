/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apdexAggregation, esqlApdexStats, toApdexCounts } from './apdex';

describe('apdexAggregation', () => {
  it('builds keyed ranges with the bounds moved up by an epsilon at T = 3000', () => {
    expect(apdexAggregation('load_time.histogram', 3000)).toEqual({
      range: {
        field: 'load_time.histogram',
        keyed: true,
        ranges: [
          { key: 'satisfied', to: 3000.001 },
          { key: 'tolerating', from: 3000.001, to: 12000.001 },
          { key: 'frustrated', from: 12000.001 },
        ],
      },
    });
  });
});

describe('toApdexCounts', () => {
  it('reads the document count of each band', () => {
    expect(
      toApdexCounts({
        buckets: {
          satisfied: { doc_count: 700 },
          tolerating: { doc_count: 200 },
          frustrated: { doc_count: 100 },
        },
      })
    ).toEqual({ satisfied: 700, tolerating: 200, frustrated: 100 });
  });

  it('is all zeros without an aggregation', () => {
    expect(toApdexCounts(undefined)).toEqual({ satisfied: 0, tolerating: 0, frustrated: 0 });
  });
});

describe('esqlApdexStats', () => {
  it('counts the rows of the filter by band with <= T and <= 4T', () => {
    expect(esqlApdexStats('load_ms', 3000, 'is_page_load')).toEqual([
      'apdex_satisfied = COUNT(*) WHERE (is_page_load) AND load_ms <= 3000',
      'apdex_tolerating = COUNT(*) WHERE (is_page_load) AND load_ms > 3000 AND load_ms <= 12000',
      'apdex_frustrated = COUNT(*) WHERE (is_page_load) AND load_ms > 12000',
    ]);
  });
});
