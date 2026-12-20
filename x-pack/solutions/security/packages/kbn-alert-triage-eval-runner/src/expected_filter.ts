/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CorpusRecord } from '@kbn/alert-triage-testbed';
import type { Lane } from './lanes';
import type { LoadProfile } from './load_profile';

export interface BenignLaneShares {
  harmlessRoutine: number;
  harmlessHard: number;
  attack: number;
  records: { harmlessRoutine: number; harmlessHard: number; attack: number };
}

const shareOf = (records: readonly CorpusRecord[], lanes: ReadonlyMap<string, Lane>): number =>
  records.length
    ? records.filter((record) => lanes.get(record.id) === 'benign').length / records.length
    : 0;

export const isRoutine = (record: CorpusRecord): boolean => record.variant.twinClass === 'routine';

export const benignLaneShares = (
  records: readonly CorpusRecord[],
  lanes: ReadonlyMap<string, Lane>
): BenignLaneShares => {
  const scored = records.filter((record) => lanes.has(record.id));
  const harmless = scored.filter((record) => record.truth === 'benign');
  const routine = harmless.filter(isRoutine);
  const hard = harmless.filter((record) => !isRoutine(record));
  const attacks = scored.filter((record) => record.truth === 'attack');
  return {
    harmlessRoutine: shareOf(routine, lanes),
    harmlessHard: shareOf(hard, lanes),
    attack: shareOf(attacks, lanes),
    records: { harmlessRoutine: routine.length, harmlessHard: hard.length, attack: attacks.length },
  };
};

export interface ExpectedFilter {
  harmlessCloudAlerts: number;
  attackCloudAlerts: number;
  filterVerdicts: number;
  attacksDismissed: number;
}

export const expectedFilter = (
  profile: LoadProfile,
  shares: BenignLaneShares,
  routineShare: number
): ExpectedFilter => {
  const cloud = profile.alertsPerHour * profile.hours * profile.kindShares.cloud;
  const attackShare = profile.attackAlertShare.cloud;
  const harmlessShare =
    shares.harmlessRoutine * routineShare + shares.harmlessHard * (1 - routineShare);
  return {
    harmlessCloudAlerts: cloud * (1 - attackShare),
    attackCloudAlerts: cloud * attackShare,
    filterVerdicts: cloud * (1 - attackShare) * harmlessShare + cloud * attackShare * shares.attack,
    attacksDismissed: cloud * attackShare * shares.attack,
  };
};
