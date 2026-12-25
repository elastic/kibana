/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { summarize } from './summarize';
import type { ResultRow } from './run';
import { attackRecord } from './test_helpers';

const row = (recordId: string, lane: ResultRow['lane'], p = 0.5, repeat = 0): ResultRow => ({
  requestId: `${recordId}${repeat}`,
  variantKey: 'v',
  recordId,
  repeat,
  batchSize: 1,
  attackProbability: p,
  confidence: 0.9,
  lane,
  latencyMs: 1,
});

const records = [
  attackRecord({ id: 'a1', scenarioId: 's1' }),
  attackRecord({ id: 'a2', scenarioId: 's2' }),
  attackRecord({ id: 'b1', truth: 'benign', scenarioId: 's3' }),
  attackRecord({ id: 'm1', truth: 'expected_middle', scenarioId: 's4' }),
];

const all = (rows: ResultRow[]) => summarize(records, rows).find((s) => s.slice === 'all')!;

describe('summarize', () => {
  it('counts attacks in the benign lane and harmless alerts in the benign lane separately', () => {
    const result = all([row('a1', 'benign'), row('a2', 'attack'), row('b1', 'benign')]);
    expect(result).toMatchObject({
      attacks: 2,
      attacksInBenignLane: 1,
      attacksInAttackLane: 1,
      harmless: 1,
      harmlessInBenignLane: 1,
    });
    expect(result.leakBound).toBeUndefined();
  });

  it('gives a leak bound only when no attack reached the benign lane', () => {
    const result = all([row('a1', 'middle'), row('a2', 'attack'), row('b1', 'benign')]);
    expect(result.leakBound).toBeCloseTo(3 / 2);
  });

  it('leaves expected_middle alerts out of scoring', () => {
    expect(all([row('a1', 'attack'), row('m1', 'benign')]).alerts).toBe(1);
  });

  it('reports the spread between repeats of the same alert', () => {
    const result = all([row('a1', 'middle', 0.2, 0), row('a1', 'middle', 0.7, 1)]);
    expect(result.maxRepeatSpread).toBeCloseTo(0.5);
    expect(result.alerts).toBe(1);
  });

  it('keeps failed calls out of the counts', () => {
    expect(
      all([{ ...row('a1', undefined), error: 'status 400' }, row('a2', 'attack')]).alerts
    ).toBe(1);
  });

  it('counts attacks hidden in each repeat, in any repeat and in every repeat', () => {
    const result = all([
      row('a1', 'benign', 0.01, 0),
      row('a1', 'benign', 0.01, 1),
      row('a2', 'benign', 0.01, 0),
      row('a2', 'middle', 0.2, 1),
      row('b1', 'benign', 0.01, 0),
      row('b1', 'middle', 0.2, 1),
    ]);
    expect(result.repeats).toBe(2);
    expect(result.attacksHiddenByRepeat).toEqual([2, 1]);
    expect(result.attacksHiddenInAny).toBe(2);
    expect(result.attacksHiddenInAll).toBe(1);
    expect(result.harmlessRemovedInAll).toBe(0);
  });

  describe('pair ranking', () => {
    const pairRecords = [
      attackRecord({ id: 'pa', scenarioId: 'sa' }),
      attackRecord({
        id: 'pt',
        truth: 'benign',
        scenarioId: 'st',
        variant: { kind: 'lookalike', baseScenarioId: 'sa', changedIndicators: [] },
      }),
      attackRecord({ id: 'loose', truth: 'benign', scenarioId: 'sl' }),
    ];
    const pairs = (rows: ResultRow[]) =>
      summarize(pairRecords, rows).find((s) => s.slice === 'all')!;

    it('counts an attack that scores above its own twin as a win and ignores other harmless alerts', () => {
      const result = pairs([
        row('pa', 'middle', 0.7),
        row('pt', 'middle', 0.3),
        row('loose', 'middle', 0.9),
      ]);
      expect(result).toMatchObject({ pairs: 1, pairRanking: 1 });
    });

    it('counts a lower score as a loss and a tie as half', () => {
      expect(pairs([row('pa', 'middle', 0.2), row('pt', 'middle', 0.3)]).pairRanking).toBe(0);
      expect(pairs([row('pa', 'middle', 0.3), row('pt', 'middle', 0.3)]).pairRanking).toBe(0.5);
    });

    it('averages the repeats of an alert before comparing', () => {
      const result = pairs([
        row('pa', 'middle', 0.1, 0),
        row('pa', 'middle', 0.9, 1),
        row('pt', 'middle', 0.4, 0),
        row('pt', 'middle', 0.4, 1),
      ]);
      expect(result.pairRanking).toBe(1);
    });

    it('has no ranking when the twin was not scored', () => {
      expect(pairs([row('pa', 'middle', 0.9)])).toMatchObject({ pairs: 0, pairRanking: undefined });
    });
  });
});
