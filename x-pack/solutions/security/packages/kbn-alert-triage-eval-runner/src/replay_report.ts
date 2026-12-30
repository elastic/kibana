/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Arrival, ReplayTruth } from './replay_types';
import type { SimulationResult, Verdict, VerdictSource } from './worker_simulation';

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;

export interface SourceCounts {
  verdicts: number;
  attacksDismissed: number;
  attacksFound: number;
}

export interface ReplayReport {
  openAlerts: number;
  openAttacks: number;
  withVerdict: number;
  withoutVerdict: number;
  verdictShare: number;
  verdictsPerHour: number;
  within15Minutes: number;
  within15MinutesShare: number;
  modelCalls: number;
  modelCallsPer1000Verdicts: number;
  costUnits: number;
  attacksFound: number;
  attacksDismissed: number;
  attacksInconclusive: number;
  attacksWithoutVerdict: number;
  harmlessWronglyEscalated: number;
  bySource: Record<VerdictSource, SourceCounts>;
  distinctAttackRecordsDismissed: number;
  distinctRecordsDismissedByFilter: number;
  truthToVerdict: Record<string, number>;
}

const emptySource = (): SourceCounts => ({ verdicts: 0, attacksDismissed: 0, attacksFound: 0 });

const isAttack = (alert: Arrival): boolean => alert.truth === 'attack';

export const reportOf = (result: SimulationResult): ReplayReport => {
  const { arrivals, decisions, config } = result;
  const bySource: Record<VerdictSource, SourceCounts> = {
    model: emptySource(),
    filter: emptySource(),
    cache: emptySource(),
  };
  const truthToVerdict: Record<string, number> = {};
  const dismissedRecords = new Set<string>();
  const filterDismissedRecords = new Set<string>();
  let within15 = 0;
  let found = 0;
  let dismissed = 0;
  let inconclusive = 0;
  let escalated = 0;
  for (const alert of arrivals) {
    const decision = decisions.get(alert.id);
    if (decision) {
      const counts = bySource[decision.source];
      counts.verdicts += 1;
      const key = `${alert.truth === 'attack' ? 'tp' : 'fp'}>${shortOf(decision.verdict)}`;
      truthToVerdict[key] = (truthToVerdict[key] ?? 0) + 1;
      if (decision.atMs - alert.atMs <= FIFTEEN_MINUTES_MS) within15 += 1;
      if (isAttack(alert) && decision.verdict === 'true_positive') {
        counts.attacksFound += 1;
        found += 1;
      }
      if (isAttack(alert) && decision.verdict === 'false_positive') {
        counts.attacksDismissed += 1;
        dismissed += 1;
        dismissedRecords.add(alert.recordId ?? alert.id);
        if (decision.source === 'filter') filterDismissedRecords.add(alert.recordId ?? alert.id);
      }
      if (isAttack(alert) && decision.verdict === 'inconclusive') inconclusive += 1;
      if (!isAttack(alert) && decision.verdict === 'true_positive') escalated += 1;
    }
  }
  const openAttacks = arrivals.filter(isAttack).length;
  const withVerdict = decisions.size;
  const hours = config.durationMinutes / 60;
  return {
    openAlerts: arrivals.length,
    openAttacks,
    withVerdict,
    withoutVerdict: arrivals.length - withVerdict,
    verdictShare: arrivals.length ? withVerdict / arrivals.length : 0,
    verdictsPerHour: withVerdict / hours,
    within15Minutes: within15,
    within15MinutesShare: arrivals.length ? within15 / arrivals.length : 0,
    modelCalls: result.modelCalls,
    modelCallsPer1000Verdicts: withVerdict ? (result.modelCalls * 1000) / withVerdict : 0,
    costUnits: result.costUnits,
    attacksFound: found,
    attacksDismissed: dismissed,
    attacksInconclusive: inconclusive,
    attacksWithoutVerdict: arrivals.filter((alert) => isAttack(alert) && !decisions.has(alert.id))
      .length,
    harmlessWronglyEscalated: escalated,
    bySource,
    distinctAttackRecordsDismissed: dismissedRecords.size,
    distinctRecordsDismissedByFilter: filterDismissedRecords.size,
    truthToVerdict,
  };
};

const shortOf = (verdict: Verdict): string =>
  verdict === 'true_positive' ? 'tp' : verdict === 'false_positive' ? 'fp' : 'inc';

export const truthOfLabel = (
  label: 'attack' | 'benign' | 'expected_middle'
): ReplayTruth | undefined => (label === 'expected_middle' ? undefined : label);
