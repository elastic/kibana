/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CorpusRecord } from '@kbn/alert-triage-testbed';
import { drawArrivals } from './draw_arrivals';
import { benignLaneShares, expectedFilter } from './expected_filter';
import type { Lane } from './lanes';
import type { LoadProfile } from './load_profile';
import { attackRecord } from './test_helpers';

const recordOf = (
  id: string,
  truth: 'attack' | 'benign',
  twinClass?: 'routine' | 'hard'
): CorpusRecord =>
  attackRecord({ id, truth, variant: { kind: 'base', changedIndicators: [], twinClass } });

const records = [
  recordOf('a1', 'attack'),
  recordOf('a2', 'attack'),
  recordOf('r1', 'benign', 'routine'),
  recordOf('r2', 'benign', 'routine'),
  recordOf('h1', 'benign', 'hard'),
  recordOf('h2', 'benign', 'hard'),
];
const lanes = new Map<string, Lane>([
  ['a1', 'benign'],
  ['a2', 'middle'],
  ['r1', 'benign'],
  ['r2', 'benign'],
  ['h1', 'middle'],
  ['h2', 'attack'],
]);

const profile: LoadProfile = {
  name: 'p',
  hours: 2,
  alertsPerHour: 1000,
  attackAlertShare: { cloud: 0.25, aggregate: 0, process: 0, file: 0, registry: 0, library: 0 },
  meanKeySize: 5,
  keySizeSigma: 0.5,
  sameWindow: 0.5,
  sameHour: 0.2,
  burstSize: 1000,
  burstCount: 0,
  kindShares: { cloud: 1, aggregate: 0, process: 0, file: 0, registry: 0, library: 0 },
  rules: [],
};

describe('expected filter effect', () => {
  it('measures the benign lane share of routine harmless, hard harmless and attack records', () => {
    expect(benignLaneShares(records, lanes)).toMatchObject({
      harmlessRoutine: 1,
      harmlessHard: 0,
      attack: 0.5,
    });
  });

  it('is the expectation of the filter verdicts and of the attacks it dismisses', () => {
    const shares = benignLaneShares(records, lanes);
    const half = expectedFilter(profile, shares, 0.5);
    expect(half.harmlessCloudAlerts).toBe(1500);
    expect(half.attacksDismissed).toBe(250);
    expect(half.filterVerdicts).toBe(1500 * 0.5 + 250);
    expect(expectedFilter(profile, shares, 1).filterVerdicts).toBeGreaterThan(half.filterVerdicts);
  });

  it('drawing with a routine share puts more routine harmless records in the stream', () => {
    const routineAlerts = (routineShare: number): number =>
      drawArrivals({ profile, records, lanes, seed: 's', routineShare }).filter((alert) =>
        ['r1', 'r2'].includes(alert.recordId ?? '')
      ).length;
    expect(routineAlerts(0.9)).toBeGreaterThan(routineAlerts(0.1));
  });
});
