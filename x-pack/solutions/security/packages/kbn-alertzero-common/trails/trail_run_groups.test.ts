/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  MAX_TRAIL_VERDICT_SCAN,
  TRAIL_RUN_GROUPS,
  getTrailRunGroupAlertCount,
  getTrailRunGroups,
} from '..';
import type { TrailRunGroup } from '..';

describe('trail run groups', () => {
  it('lists the three groups in display order', () => {
    expect([...TRAIL_RUN_GROUPS]).toEqual(['true_positive', 'false_positive', 'other']);
  });

  it('caps the verdict scan at 500 runs', () => {
    expect(MAX_TRAIL_VERDICT_SCAN).toBe(500);
  });
});

describe('getTrailRunGroups', () => {
  it.each<[string, Parameters<typeof getTrailRunGroups>[0], TrailRunGroup[]]>([
    ['only true positives', { true_positive: 3 }, ['true_positive']],
    ['only false positives', { false_positive: 2 }, ['false_positive']],
    [
      'true and false positives',
      { true_positive: 1, false_positive: 4 },
      ['true_positive', 'false_positive'],
    ],
    ['only inconclusive', { inconclusive: 2 }, ['other']],
    ['only no verdict', { no_verdict: 1 }, ['other']],
    ['inconclusive and no verdict', { inconclusive: 1, no_verdict: 1 }, ['other']],
    [
      'true positives with inconclusive',
      { true_positive: 2, inconclusive: 1 },
      ['true_positive', 'other'],
    ],
    [
      'false positives with no verdict',
      { false_positive: 1, no_verdict: 3 },
      ['false_positive', 'other'],
    ],
    [
      'all four verdicts',
      { true_positive: 1, false_positive: 1, inconclusive: 1, no_verdict: 1 },
      ['true_positive', 'false_positive', 'other'],
    ],
    [
      'explicit zeros for true and false positives with inconclusive',
      { true_positive: 0, false_positive: 0, inconclusive: 5 },
      ['other'],
    ],
    [
      'all counts zero',
      { true_positive: 0, false_positive: 0, inconclusive: 0, no_verdict: 0 },
      ['other'],
    ],
    ['an empty counts object', {}, ['other']],
    ['undefined counts (no readable classify output)', undefined, ['other']],
  ])('%s', (_name, counts, expected) => {
    expect(getTrailRunGroups(counts)).toEqual(expected);
  });

  it('never returns an empty list', () => {
    const samples = [
      undefined,
      {},
      { true_positive: 0 },
      { true_positive: 1 },
      { false_positive: 1 },
      { inconclusive: 1 },
      { no_verdict: 1 },
    ];

    samples.forEach((counts) => expect(getTrailRunGroups(counts).length).toBeGreaterThan(0));
  });

  it('orders the result like TRAIL_RUN_GROUPS and lists each group once', () => {
    const groups = getTrailRunGroups({
      no_verdict: 1,
      inconclusive: 1,
      false_positive: 1,
      true_positive: 1,
    });

    expect(groups).toEqual([...TRAIL_RUN_GROUPS]);
    expect(new Set(groups).size).toBe(groups.length);
  });
});

describe('getTrailRunGroupAlertCount', () => {
  const counts = { true_positive: 3, false_positive: 2, inconclusive: 4, no_verdict: 1 };

  it('is the true-positive count for true_positive', () => {
    expect(getTrailRunGroupAlertCount(counts, 'true_positive')).toBe(3);
  });

  it('is the false-positive count for false_positive', () => {
    expect(getTrailRunGroupAlertCount(counts, 'false_positive')).toBe(2);
  });

  it('is inconclusive plus no verdict for other', () => {
    expect(getTrailRunGroupAlertCount(counts, 'other')).toBe(5);
  });

  it('counts a missing verdict as zero', () => {
    expect(getTrailRunGroupAlertCount({ true_positive: 2 }, 'false_positive')).toBe(0);
    expect(getTrailRunGroupAlertCount({ true_positive: 2 }, 'other')).toBe(0);
    expect(getTrailRunGroupAlertCount({ inconclusive: 2 }, 'other')).toBe(2);
    expect(getTrailRunGroupAlertCount({ no_verdict: 2 }, 'other')).toBe(2);
    expect(getTrailRunGroupAlertCount({}, 'true_positive')).toBe(0);
  });

  it.each(TRAIL_RUN_GROUPS)('is undefined for %s when the counts are unknown', (group) => {
    expect(getTrailRunGroupAlertCount(undefined, group)).toBeUndefined();
  });
});
