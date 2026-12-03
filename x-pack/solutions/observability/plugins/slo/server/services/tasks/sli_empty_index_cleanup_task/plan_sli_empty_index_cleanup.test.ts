/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { planSliEmptyIndexCleanup } from './plan_sli_empty_index_cleanup';

// Cutoff with the 91-day lookback: 2026-09-02T00:00:00.000Z
const NOW = '2026-12-02T00:00:00.000Z';

const plan = (entries: Array<[string, number]>, now: string = NOW) =>
  planSliEmptyIndexCleanup({ docsCountByIndex: new Map(entries), now: new Date(now) });

describe('planSliEmptyIndexCleanup', () => {
  it('selects an empty dated index only once its week ends before the cutoff', () => {
    expect(
      plan([
        ['.slo-observability.sli-v3.6.2026-08-25', 0],
        ['.slo-observability.sli-v3.6.2026-08-26', 0],
      ])
    ).toEqual(['.slo-observability.sli-v3.6.2026-08-25']);
  });

  it('keeps an empty day-01 index until its whole month is past the cutoff', () => {
    const entries: Array<[string, number]> = [['.slo-observability.sli-v3.6.2026-08-01', 0]];

    // Cutoff 2026-08-26: past the first week of August, not the whole month.
    expect(plan(entries, '2026-11-25T00:00:00.000Z')).toEqual([]);
    expect(plan(entries, '2026-12-01T00:00:01.000Z')).toEqual([
      '.slo-observability.sli-v3.6.2026-08-01',
    ]);
  });

  it('never selects a dated index holding documents', () => {
    expect(plan([['.slo-observability.sli-v3.6.2024-01-10', 1]])).toEqual([]);
  });

  it('selects the empty dated indices of every v3 resources version', () => {
    expect(
      plan([
        ['.slo-observability.sli-v3.2024-01-10', 0],
        ['.slo-observability.sli-v3.5.2024-01-10', 0],
        ['.slo-observability.sli-v3.6.2024-01-10', 0],
      ])
    ).toEqual([
      '.slo-observability.sli-v3.2024-01-10',
      '.slo-observability.sli-v3.5.2024-01-10',
      '.slo-observability.sli-v3.6.2024-01-10',
    ]);
  });

  it('never selects a base, summary, other major version or malformed index', () => {
    expect(
      plan([
        ['.slo-observability.sli-v3', 0],
        ['.slo-observability.sli-v3.5', 0],
        ['.slo-observability.sli-v3.6', 0],
        ['.slo-observability.sli-v2', 0],
        ['.slo-observability.sli-v2.2024-01-10', 0],
        ['.slo-observability.sli-v30.2024-01-10', 0],
        ['.slo-observability.summary-v3.6', 0],
        ['.slo-observability.summary-v3.6.temp', 0],
        ['.slo-observability.sli-v3.6.2024-02-30', 0],
        ['.slo-observability.sli-v3.6.2024-01-10-restored', 0],
      ])
    ).toEqual([]);
  });
});
