/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { hasEmptyOldBaseCandidate, planSliEmptyIndexCleanup } from './plan_sli_empty_index_cleanup';

// Cutoff with the 91-day lookback: 2026-09-02T00:00:00.000Z
const now = new Date('2026-12-02T00:00:00.000Z');

const docsCounts = (entries: Array<[string, number]>): ReadonlyMap<string, number> =>
  new Map(entries);

const plan = (
  entries: Array<[string, number]>,
  transformDestIndices: ReadonlySet<string> = new Set()
) => planSliEmptyIndexCleanup({ docsCountByIndex: docsCounts(entries), transformDestIndices, now });

describe('planSliEmptyIndexCleanup', () => {
  it('selects an empty dated index only once its week ends before the cutoff', () => {
    expect(
      plan([
        ['.slo-observability.sli-v3.6.2026-08-25', 0],
        ['.slo-observability.sli-v3.6.2026-08-26', 0],
      ])
    ).toEqual({ emptyDated: ['.slo-observability.sli-v3.6.2026-08-25'], emptyOldBase: [] });
  });

  it('keeps an empty day-01 index until its whole month is past the cutoff', () => {
    const planAt = (at: string) =>
      planSliEmptyIndexCleanup({
        docsCountByIndex: docsCounts([['.slo-observability.sli-v3.6.2026-08-01', 0]]),
        transformDestIndices: new Set(),
        now: new Date(at),
      }).emptyDated;

    // Cutoff 2026-08-26: past the first week of August, not the whole month.
    expect(planAt('2026-11-25T00:00:00.000Z')).toEqual([]);
    expect(planAt('2026-12-01T00:00:01.000Z')).toEqual(['.slo-observability.sli-v3.6.2026-08-01']);
  });

  it('never selects a dated index holding documents', () => {
    expect(plan([['.slo-observability.sli-v3.6.2024-01-10', 1]]).emptyDated).toEqual([]);
  });

  it('selects the empty dated indices of every v3 resources version', () => {
    expect(
      plan([
        ['.slo-observability.sli-v3.2024-01-10', 0],
        ['.slo-observability.sli-v3.5.2024-01-10', 0],
        ['.slo-observability.sli-v3.6.2024-01-10', 0],
      ]).emptyDated
    ).toEqual([
      '.slo-observability.sli-v3.2024-01-10',
      '.slo-observability.sli-v3.5.2024-01-10',
      '.slo-observability.sli-v3.6.2024-01-10',
    ]);
  });

  it('selects the empty base indices of older resources versions', () => {
    expect(
      plan([
        ['.slo-observability.sli-v3', 0],
        ['.slo-observability.sli-v3.5', 0],
      ])
    ).toEqual({
      emptyDated: [],
      emptyOldBase: ['.slo-observability.sli-v3', '.slo-observability.sli-v3.5'],
    });
  });

  it('never selects the current base index, a newer one or one holding documents', () => {
    expect(
      plan([
        ['.slo-observability.sli-v3.6', 0],
        ['.slo-observability.sli-v3.10', 0],
        ['.slo-observability.sli-v3.4', 12],
      ]).emptyOldBase
    ).toEqual([]);
  });

  it('keeps an old base index that a transform writes to', () => {
    expect(
      plan(
        [
          ['.slo-observability.sli-v3.4', 0],
          ['.slo-observability.sli-v3.5', 0],
        ],
        new Set(['.slo-observability.sli-v3.4'])
      ).emptyOldBase
    ).toEqual(['.slo-observability.sli-v3.5']);
  });

  it('keeps every old base index when the transform destinations are unknown', () => {
    expect(
      planSliEmptyIndexCleanup({
        docsCountByIndex: docsCounts([
          ['.slo-observability.sli-v3.5', 0],
          ['.slo-observability.sli-v3.6.2024-01-10', 0],
        ]),
        transformDestIndices: undefined,
        now,
      })
    ).toEqual({ emptyDated: ['.slo-observability.sli-v3.6.2024-01-10'], emptyOldBase: [] });
  });

  it('never selects summary, other major version or malformed indices', () => {
    expect(
      plan([
        ['.slo-observability.sli-v2', 0],
        ['.slo-observability.sli-v2.2024-01-10', 0],
        ['.slo-observability.sli-v30.2024-01-10', 0],
        ['.slo-observability.summary-v3.6', 0],
        ['.slo-observability.summary-v3.6.temp', 0],
        ['.slo-observability.sli-v3.6.2024-02-30', 0],
        ['.slo-observability.sli-v3.6.2024-01-10-restored', 0],
      ])
    ).toEqual({ emptyDated: [], emptyOldBase: [] });
  });
});

describe('hasEmptyOldBaseCandidate', () => {
  it('is true when an old base index is empty', () => {
    expect(
      hasEmptyOldBaseCandidate(
        docsCounts([
          ['.slo-observability.sli-v3.6', 0],
          ['.slo-observability.sli-v3.5', 0],
        ])
      )
    ).toBe(true);
  });

  it('is false when no old base index is empty', () => {
    expect(
      hasEmptyOldBaseCandidate(
        docsCounts([
          ['.slo-observability.sli-v3.6', 0],
          ['.slo-observability.sli-v3.10', 0],
          ['.slo-observability.sli-v3.5', 3],
          ['.slo-observability.sli-v3.6.2024-01-10', 0],
        ])
      )
    ).toBe(false);
  });
});
