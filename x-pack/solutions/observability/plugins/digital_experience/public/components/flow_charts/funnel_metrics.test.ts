/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { computeStageMetrics } from './funnel_metrics';

describe('computeStageMetrics', () => {
  const metrics = computeStageMetrics([
    { id: 'a', label: 'A', value: 100 },
    { id: 'b', label: 'B', value: 40 },
    { id: 'c', label: 'C', value: 10 },
  ]);

  it('gives the share of the first stage and of the previous one', () => {
    expect(metrics.map(({ shareOfFirst }) => shareOfFirst)).toEqual([1, 0.4, 0.1]);
    expect(metrics.map(({ conversionFromPrevious }) => conversionFromPrevious)).toEqual([1, 0.4, 0.25]);
  });

  it('gives what each stage lost, and its share of the previous stage', () => {
    expect(metrics.map(({ dropOff }) => dropOff)).toEqual([0, 60, 30]);
    expect(metrics.map(({ dropOffShare }) => dropOffShare)).toEqual([0, 0.6, 0.75]);
  });

  it('numbers the stages and keeps their ids', () => {
    expect(metrics.map(({ id, index }) => [id, index])).toEqual([['a', 0], ['b', 1], ['c', 2]]);
  });

  it('does not divide by zero and never reports a negative drop-off', () => {
    const odd = computeStageMetrics([
      { id: 'a', label: 'A', value: 0 },
      { id: 'b', label: 'B', value: 3 },
    ]);
    expect(odd[1]).toMatchObject({ shareOfFirst: 0, conversionFromPrevious: 0, dropOff: 0, dropOffShare: 0 });
    expect(computeStageMetrics([])).toEqual([]);
  });
});
