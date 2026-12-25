/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LoadProfile } from '@kbn/alert-triage-eval-runner';
import { planLines, planRun } from './plan_run';
import { recordOf } from './test_helpers';

const profileOf = (overrides: Partial<LoadProfile> = {}): LoadProfile => ({
  name: 'synthetic',
  hours: 2,
  alertsPerHour: 200,
  attackAlertShare: { cloud: 0.3, aggregate: 0, process: 0, file: 0, registry: 0, library: 0 },
  meanKeySize: 5,
  keySizeSigma: 1,
  sameWindow: 0.5,
  sameHour: 0.2,
  burstSize: 100,
  burstCount: 0,
  kindShares: { cloud: 1, aggregate: 0, process: 0, file: 0, registry: 0, library: 0 },
  rules: [{ id: 'rule-a', kind: 'cloud', severity: 'high', riskScore: 73, weight: 1 }],
  ...overrides,
});

const records = [
  ...Array.from({ length: 30 }, (_, i) =>
    recordOf({ id: `dev-${i}`, truth: i % 3 === 0 ? 'attack' : 'benign', split: 'dev' })
  ),
  ...Array.from({ length: 10 }, (_, i) =>
    recordOf({ id: `test-${i}`, truth: i % 3 === 0 ? 'attack' : 'benign', split: 'test' })
  ),
];

describe('planRun', () => {
  it('plans one document per drawn arrival and counts them per hour', () => {
    const plan = planRun({ records, profile: profileOf(), seed: 's1' });
    expect(plan.documents).toBe(plan.arrivals.length);
    expect(plan.perHour).toHaveLength(2);
    expect(plan.perHour.reduce((sum, count) => sum + count, 0)).toBe(plan.documents);
    expect(plan.documents).toBeGreaterThan(300);
  });

  it('draws from the working group only unless told otherwise, so a run never touches the final-check records', () => {
    const plan = planRun({ records, profile: profileOf(), seed: 's1' });
    expect(plan.arrivals.every((arrival) => arrival.recordId?.startsWith('dev-'))).toBe(true);
    const finalCheck = planRun({ records, profile: profileOf(), seed: 's1', split: 'test' });
    expect(finalCheck.arrivals.every((arrival) => arrival.recordId?.startsWith('test-'))).toBe(
      true
    );
  });

  it('refuses to plan from a split that has no records', () => {
    expect(() =>
      planRun({
        records: records.filter((record) => record.split === 'test'),
        profile: profileOf(),
        seed: 's1',
      })
    ).toThrow('no dev records');
  });

  it('fails when the split cannot supply a kind of alert the profile asks for, instead of writing alerts with no record', () => {
    const benignOnly = records.filter((record) => record.truth === 'benign');
    expect(() => planRun({ records: benignOnly, profile: profileOf(), seed: 's1' })).toThrow(
      'no attack record'
    );
  });

  it('follows the profile length, so a longer run expects more sweeps and more model calls', () => {
    const short = planRun({ records, profile: profileOf({ hours: 2 }), seed: 's1' });
    const long = planRun({ records, profile: profileOf({ hours: 4 }), seed: 's1' });
    expect(long.sweeps).toBeGreaterThan(short.sweeps);
    expect(long.expected.modelCalls).toBeGreaterThan(short.expected.modelCalls);
  });

  it('reports a worker field that every record lacks as missing in all documents', () => {
    const plan = planRun({ records, profile: profileOf(), seed: 's1' });
    const field = plan.missingFields.find(
      ({ field: name }) => name === 'process.parent.command_line'
    );
    expect(field?.share).toBe(1);
    expect(plan.missingFields.find(({ field: name }) => name === 'user.name')).toBeUndefined();
  });

  it('shows the plan as lines a person can read before confirming a run', () => {
    const profile = profileOf();
    const text = planLines(planRun({ records, profile, seed: 's1' }), profile).join('\n');
    expect(text).toContain('documents to write:');
    expect(text).toContain('expected model calls:');
    expect(text).toContain('process.parent.command_line');
  });
});
