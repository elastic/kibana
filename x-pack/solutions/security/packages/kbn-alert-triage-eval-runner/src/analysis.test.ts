/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { compareVariants, cutoffSweep } from './analysis';
import type { ResultRow } from './run';
import { attackRecord } from './test_helpers';

const row = (
  variantKey: string,
  recordId: string,
  lane: ResultRow['lane'],
  attackProbability = 0.5,
  repeat = 0,
  confidence = 0.95
): ResultRow => ({
  requestId: `${variantKey}${recordId}${repeat}`,
  variantKey,
  recordId,
  repeat,
  batchSize: 1,
  attackProbability,
  confidence,
  lane,
  latencyMs: 1,
});

const records = [
  attackRecord({ id: 'a1', scenarioId: 's1' }),
  attackRecord({ id: 'a2', scenarioId: 's2' }),
  attackRecord({ id: 'b1', truth: 'benign', scenarioId: 's3' }),
  attackRecord({ id: 'b2', truth: 'benign', scenarioId: 's4' }),
  attackRecord({ id: 'm1', truth: 'expected_middle', scenarioId: 's5' }),
];

describe('compareVariants', () => {
  const rows = [
    row('A', 'a1', 'benign'),
    row('A', 'a2', 'middle'),
    row('A', 'b1', 'benign'),
    row('A', 'b2', 'middle'),
    row('A', 'm1', 'benign'),
    row('B', 'a1', 'middle'),
    row('B', 'a2', 'benign'),
    row('B', 'b1', 'benign'),
    row('B', 'b2', 'benign'),
    row('B', 'm1', 'middle'),
  ];

  it('names the attacks that only one variant hides, so a flip is traceable', () => {
    const result = compareVariants(records, rows, 'A', 'B');
    expect(result.attacksHiddenOnlyInA).toEqual(['a1']);
    expect(result.attacksHiddenOnlyInB).toEqual(['a2']);
    expect(result.attacksHiddenInBoth).toBe(0);
  });

  it('counts the harmless alerts each variant removes, and leaves expected_middle out', () => {
    const result = compareVariants(records, rows, 'A', 'B');
    expect(result).toMatchObject({
      alerts: 4,
      harmlessRemovedInBoth: 1,
      harmlessRemovedOnlyInB: 1,
      harmlessRemovedOnlyInA: 0,
    });
  });

  it('only compares alerts that both variants scored', () => {
    expect(
      compareVariants(
        records,
        rows.filter((r) => r.recordId !== 'a2'),
        'A',
        'B'
      ).alerts
    ).toBe(3);
  });
});

describe('cutoffSweep', () => {
  const rows = [
    row('V', 'a1', 'middle', 0.04, 0),
    row('V', 'a1', 'middle', 0.08, 1),
    row('V', 'a2', 'middle', 0.5),
    row('V', 'b1', 'benign', 0.01),
    row('V', 'b2', 'benign', 0.06, 0, 0.5),
    row('V', 'm1', 'benign', 0.01),
  ];

  it('averages the repeats of an alert before applying the bound', () => {
    const [low, high] = cutoffSweep(records, rows, 'V', [0.05, 0.07], 0.9);
    expect(low.attacksHidden).toBe(0);
    expect(high.attacksHidden).toBe(1);
  });

  it('applies the confidence floor and leaves expected_middle out', () => {
    const [point] = cutoffSweep(records, rows, 'V', [0.1], 0.9);
    expect(point).toMatchObject({ harmlessRemoved: 1, harmless: 2, attacks: 2 });
    expect(cutoffSweep(records, rows, 'V', [0.1], 0.4)[0].harmlessRemoved).toBe(2);
  });

  it('counts an alert exactly at the bound as removed, as the lane rule says "at most"', () => {
    const onBound = [row('V', 'a1', 'middle', 0.05), row('V', 'b1', 'middle', 0.05)];
    const [point] = cutoffSweep(records, onBound, 'V', [0.05], 0.9);
    expect(point).toMatchObject({ attacksHidden: 1, harmlessRemoved: 1 });
  });

  it('does not remove an alert whose probability sits on the not-enough-evidence answer', () => {
    const third = {
      ...row('V', 'a1', 'middle', 0.04),
      probabilities: { true_positive: 0.04, false_positive: 0.06, not_enough_evidence: 0.9 },
    };
    const [point] = cutoffSweep(records, [third], 'V', [0.05], 0.9);
    expect(point.attacksHidden).toBe(0);
  });
});
