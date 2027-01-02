/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CorpusRecord } from '@kbn/alert-triage-testbed';
import type { Lane } from './lanes';
import {
  conservativeLanes,
  estimatePopulation,
  laneRatesByRule,
  validatePopulation,
} from './population';
import type { Population } from './population';
import type { ResultRow } from './run';
import { attackRecord } from './test_helpers';

const base = attackRecord();

const recordOf = (
  id: string,
  ruleId: string,
  truth: CorpusRecord['truth'],
  twinClass?: 'routine' | 'hard'
): CorpusRecord =>
  attackRecord({
    id,
    truth,
    rule: { ...base.rule, ruleId },
    variant: { kind: 'base', changedIndicators: [], twinClass },
  });

const stratumOf = (
  ruleId: string,
  name: string,
  truth: CorpusRecord['truth'],
  twinClass: 'routine' | 'hard' | undefined,
  total: number,
  closed: number
): Array<[CorpusRecord, Lane]> =>
  Array.from({ length: total }, (_unused, index) => [
    recordOf(`${ruleId}-${name}-${index}`, ruleId, truth, twinClass),
    index < closed ? 'benign' : 'middle',
  ]);

const measured = [
  ...stratumOf('ec2', 'routine', 'benign', 'routine', 30, 20),
  ...stratumOf('ec2', 'hard', 'benign', 'hard', 10, 1),
  ...stratumOf('ec2', 'attack', 'attack', undefined, 20, 1),
  ...stratumOf('okta', 'routine', 'benign', 'routine', 30, 8),
  ...stratumOf('eks', 'routine', 'benign', 'routine', 10, 0),
];
const records = measured.map(([record]) => record);
const lanes = new Map(measured.map(([record, lane]) => [record.id, lane]));
const rates = laneRatesByRule(records, lanes);

const population: Population = {
  name: 'three rules of a 30 day export',
  rules: [
    { ruleId: 'ec2', share: 203479 / 1552934, repeatShare: 0.985 },
    { ruleId: 'okta', share: 99154 / 1552934, repeatShare: 0.365 },
    { ruleId: 'eks', share: 5492 / 1552934, repeatShare: 0.984 },
    { ruleId: 'not-rendered', share: 0.071, repeatShare: 0.05 },
  ],
};

describe('population estimate', () => {
  it('counts records and benign lane hits per rule and stratum', () => {
    expect(rates.get('ec2')).toEqual({
      routine: { records: 30, inBenignLane: 20 },
      hard: { records: 10, inBenignLane: 1 },
      attack: { records: 20, inBenignLane: 1 },
    });
    expect(rates.get('okta')?.hard.records).toBe(0);
  });

  it('leaves alerts without a lane and alerts labelled expected_middle out of the rates', () => {
    const extra = [
      recordOf('unscored', 'ec2', 'benign', 'routine'),
      recordOf('mid', 'ec2', 'expected_middle'),
    ];
    const withMiddle = new Map<string, Lane>([...lanes, ['mid', 'benign']]);
    expect(laneRatesByRule([...records, ...extra], withMiddle).get('ec2')).toEqual(
      rates.get('ec2')
    );
  });

  it('reproduces the routine-only bound of the three template rules at their repeat share', () => {
    const estimate = estimatePopulation(population, rates, { routineCap: 1, attackShare: 0 });
    expect(estimate.closedRoutinePer1000).toBeCloseTo(92.3, 1);
    expect(estimate.coveredShare).toBeCloseTo(0.1983, 3);
  });

  it('caps the routine share of each rule at the cap and at its repeat share', () => {
    const half = estimatePopulation(population, rates, { routineCap: 0.5, attackShare: 0 });
    const [ec2, okta] = half.rules;
    expect(ec2.closedRoutinePer1000).toBeCloseTo(1000 * (203479 / 1552934) * 0.5 * (20 / 30), 6);
    expect(okta.closedRoutinePer1000).toBeCloseTo(1000 * (99154 / 1552934) * 0.365 * (8 / 30), 6);
  });

  it('gives the rest of the harmless alerts the hard rate and takes attacks out of both', () => {
    const estimate = estimatePopulation(population, rates, { routineCap: 0.5, attackShare: 0.02 });
    const [ec2] = estimate.rules;
    const share = 203479 / 1552934;
    expect(ec2.closedHardPer1000).toBeCloseTo(1000 * share * (1 - 0.02 - 0.5) * 0.1, 6);
    expect(ec2.leakedPer1000).toBeCloseTo(1000 * share * 0.02 * 0.05, 6);
    expect(estimate.attacksPer1000).toBeCloseTo(1000 * estimate.coveredShare * 0.02, 6);
    expect(estimate.attackRecords).toBe(20);
  });

  it('never lets routine and attack shares exceed the whole rule', () => {
    const estimate = estimatePopulation(population, rates, { routineCap: 1, attackShare: 0.5 });
    const [ec2] = estimate.rules;
    expect(ec2.closedRoutinePer1000).toBeCloseTo(1000 * (203479 / 1552934) * 0.5 * (20 / 30), 6);
    expect(ec2.closedHardPer1000).toBe(0);
  });

  it('counts a rule with no harmless records as not covered and closes nothing in it', () => {
    const estimate = estimatePopulation(population, rates, { routineCap: 1, attackShare: 0.01 });
    const missing = estimate.rules[3];
    expect(missing).toMatchObject({ covered: false, closedRoutinePer1000: 0, leakedPer1000: 0 });
    expect(estimate.rules[1].missing).toEqual(['hard', 'attack']);
  });

  it('does not count a rule as covered when only its attacks were scored', () => {
    const attacksOnly = laneRatesByRule(
      [recordOf('lone-attack', 'not-rendered', 'attack')],
      new Map<string, Lane>([['lone-attack', 'benign']])
    );
    const estimate = estimatePopulation(population, attacksOnly, {
      routineCap: 1,
      attackShare: 0.5,
    });
    expect(estimate.coveredShare).toBe(0);
    expect(estimate.leakedPer1000).toBe(0);
    expect(estimate.attackRecords).toBe(0);
  });

  it('rejects a population whose shares are out of range, repeated or above the whole', () => {
    expect(() =>
      validatePopulation({ name: 'x', rules: [{ ruleId: 'a', share: 1.2, repeatShare: 0 }] })
    ).toThrow('share must be between 0 and 1');
    expect(() =>
      validatePopulation({
        name: 'x',
        rules: [
          { ruleId: 'a', share: 0.6, repeatShare: 0 },
          { ruleId: 'a', share: 0.6, repeatShare: 2 },
        ],
      })
    ).toThrow(/listed twice.*repeatShare must be between 0 and 1.*must not sum above 1/);
  });
});

describe('conservative lanes over repeats', () => {
  const row = (
    recordId: string,
    repeat: number,
    lane: Lane | undefined,
    variantKey = 'v'
  ): ResultRow => ({
    requestId: `${recordId}-${repeat}`,
    variantKey,
    recordId,
    repeat,
    batchSize: 1,
    lane,
    latencyMs: 1,
  });
  const pair = [
    recordOf('benign-1', 'r', 'benign', 'routine'),
    recordOf('attack-1', 'r', 'attack'),
  ];

  it('closes a harmless alert only when every repeat does, and an attack when any repeat does', () => {
    const rows = [
      row('benign-1', 0, 'benign'),
      row('benign-1', 1, 'middle'),
      row('attack-1', 0, 'middle'),
      row('attack-1', 1, 'benign'),
    ];
    const result = conservativeLanes(pair, rows, 'v');
    expect(result.get('benign-1')).toBe('middle');
    expect(result.get('attack-1')).toBe('benign');
  });

  it('reads only the rows of the variant that carry a lane', () => {
    const rows = [
      row('benign-1', 0, 'benign'),
      row('benign-1', 1, 'middle', 'other'),
      row('benign-1', 2, undefined),
      { ...row('benign-1', 3, 'middle'), error: 'failed' },
    ];
    const result = conservativeLanes(pair, rows, 'v');
    expect(result.get('benign-1')).toBe('benign');
    expect(result.has('attack-1')).toBe(false);
  });
});
