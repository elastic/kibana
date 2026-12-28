/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import fs from 'fs';
import type { CorpusRecord } from '@kbn/alert-triage-testbed';
import { isRoutine } from './expected_filter';
import type { Lane } from './lanes';
import type { ResultRow } from './run';

export interface PopulationRule {
  ruleId: string;
  share: number;
  repeatShare: number;
}

export interface Population {
  name: string;
  rules: PopulationRule[];
}

const isShare = (value: number): boolean => Number.isFinite(value) && value >= 0 && value <= 1;

export const validatePopulation = (population: Population): Population => {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const rule of population.rules) {
    if (seen.has(rule.ruleId)) problems.push(`rule ${rule.ruleId} is listed twice`);
    seen.add(rule.ruleId);
    if (!isShare(rule.share)) problems.push(`rule ${rule.ruleId}: share must be between 0 and 1`);
    if (!isShare(rule.repeatShare))
      problems.push(`rule ${rule.ruleId}: repeatShare must be between 0 and 1`);
  }
  const total = population.rules.reduce((sum, rule) => sum + rule.share, 0);
  if (total > 1.001) problems.push(`shares must not sum above 1, got ${total.toFixed(3)}`);
  if (problems.length) throw new Error(`invalid population: ${problems.join('; ')}`);
  return population;
};

export const readPopulation = (file: string): Population =>
  validatePopulation(JSON.parse(fs.readFileSync(file, 'utf8')) as Population);

export const STRATA = ['routine', 'hard', 'attack'] as const;
export type Stratum = (typeof STRATA)[number];

export interface StratumRate {
  records: number;
  inBenignLane: number;
}

export type RuleRates = Record<Stratum, StratumRate>;

const ruleKeyOf = (record: CorpusRecord): string => record.rule.ruleId ?? record.rule.uuid;

const stratumOf = (record: CorpusRecord): Stratum | undefined => {
  if (record.truth === 'attack') return 'attack';
  if (record.truth === 'benign') return isRoutine(record) ? 'routine' : 'hard';
  return undefined;
};

export const conservativeLanes = (
  records: readonly CorpusRecord[],
  rows: readonly ResultRow[],
  variantKey: string
): Map<string, Lane> => {
  const truthOf = new Map(records.map((record) => [record.id, record.truth]));
  const byAlert = new Map<string, Lane[]>();
  for (const row of rows) {
    if (row.variantKey === variantKey && row.lane && !row.error) {
      byAlert.set(row.recordId, [...(byAlert.get(row.recordId) ?? []), row.lane]);
    }
  }
  return new Map(
    [...byAlert.entries()].map(([id, lanes]) => {
      const closed =
        truthOf.get(id) === 'attack'
          ? lanes.some((lane) => lane === 'benign')
          : lanes.every((lane) => lane === 'benign');
      return [id, closed ? 'benign' : (lanes.find((lane) => lane !== 'benign') ?? 'middle')];
    })
  );
};

export const laneRatesByRule = (
  records: readonly CorpusRecord[],
  lanes: ReadonlyMap<string, Lane>
): Map<string, RuleRates> => {
  const byRule = new Map<string, RuleRates>();
  for (const record of records) {
    const stratum = stratumOf(record);
    const lane = lanes.get(record.id);
    if (stratum && lane) {
      const rates = byRule.get(ruleKeyOf(record)) ?? {
        routine: { records: 0, inBenignLane: 0 },
        hard: { records: 0, inBenignLane: 0 },
        attack: { records: 0, inBenignLane: 0 },
      };
      rates[stratum].records += 1;
      if (lane === 'benign') rates[stratum].inBenignLane += 1;
      byRule.set(ruleKeyOf(record), rates);
    }
  }
  return byRule;
};

export interface PopulationSetting {
  routineCap: number;
  attackShare: number;
}

export interface RuleEstimate {
  ruleId: string;
  share: number;
  covered: boolean;
  missing: Stratum[];
  closedRoutinePer1000: number;
  closedHardPer1000: number;
  leakedPer1000: number;
}

export interface PopulationEstimate {
  coveredShare: number;
  closedRoutinePer1000: number;
  closedHardPer1000: number;
  leakedPer1000: number;
  attacksPer1000: number;
  attackRecords: number;
  rules: RuleEstimate[];
}

const rateOf = ({ records, inBenignLane }: StratumRate): number =>
  records ? inBenignLane / records : 0;

export const estimatePopulation = (
  population: Population,
  rates: ReadonlyMap<string, RuleRates>,
  { routineCap, attackShare }: PopulationSetting
): PopulationEstimate => {
  const rules = population.rules.map((rule): RuleEstimate => {
    const measured = rates.get(rule.ruleId);
    const covered = Boolean(measured && measured.routine.records + measured.hard.records > 0);
    if (!measured || !covered) {
      return {
        ruleId: rule.ruleId,
        share: rule.share,
        covered: false,
        missing: [...STRATA],
        closedRoutinePer1000: 0,
        closedHardPer1000: 0,
        leakedPer1000: 0,
      };
    }
    const routine = Math.min(routineCap, rule.repeatShare, 1 - attackShare);
    const hard = 1 - attackShare - routine;
    return {
      ruleId: rule.ruleId,
      share: rule.share,
      covered: true,
      missing: STRATA.filter((stratum) => measured[stratum].records === 0),
      closedRoutinePer1000: 1000 * rule.share * routine * rateOf(measured.routine),
      closedHardPer1000: 1000 * rule.share * hard * rateOf(measured.hard),
      leakedPer1000: 1000 * rule.share * attackShare * rateOf(measured.attack),
    };
  });
  const sum = (pick: (rule: RuleEstimate) => number): number =>
    rules.reduce((total, rule) => total + pick(rule), 0);
  const coveredShare = sum((rule) => (rule.covered ? rule.share : 0));
  return {
    coveredShare,
    closedRoutinePer1000: sum((rule) => rule.closedRoutinePer1000),
    closedHardPer1000: sum((rule) => rule.closedHardPer1000),
    leakedPer1000: sum((rule) => rule.leakedPer1000),
    attacksPer1000: 1000 * coveredShare * attackShare,
    attackRecords: rules.reduce(
      (total, rule) => total + (rule.covered ? (rates.get(rule.ruleId)?.attack.records ?? 0) : 0),
      0
    ),
    rules,
  };
};
