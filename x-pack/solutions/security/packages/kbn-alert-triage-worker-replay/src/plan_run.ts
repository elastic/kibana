/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CorpusRecord } from '@kbn/alert-triage-testbed';
import {
  NOVEMBER_BASE_CONFIG,
  drawArrivals,
  reportOf,
  simulateWorker,
} from '@kbn/alert-triage-eval-runner';
import type { Lane, LoadProfile, ReplayReport } from '@kbn/alert-triage-eval-runner';
import { buildAlertDocument } from './alert_document';
import type { Arrival } from './alert_document';

const HOUR_MS = 60 * 60 * 1000;

export interface PlanRunOptions {
  records: readonly CorpusRecord[];
  profile: LoadProfile;
  seed: string;
  split?: CorpusRecord['split'];
}

export interface MissingField {
  field: string;
  share: number;
}

export interface RunPlan {
  arrivals: Arrival[];
  documents: number;
  attacks: number;
  perHour: number[];
  sweeps: number;
  expected: ReplayReport;
  missingFields: MissingField[];
}

export const planRun = ({ records, profile, seed, split = 'dev' }: PlanRunOptions): RunPlan => {
  const pool = records.filter((record) => record.split === split);
  if (!pool.length) throw new Error(`the corpus has no ${split} records to draw from`);
  const lanes = new Map<string, Lane>(pool.map((record) => [record.id, 'middle']));
  const arrivals = drawArrivals({ profile, records: pool, lanes, seed });
  const simulation = simulateWorker(arrivals, {
    ...NOVEMBER_BASE_CONFIG,
    seed,
    durationMinutes: profile.hours * 60,
  });

  const byId = new Map(pool.map((record) => [record.id, record]));
  const perHour = Array.from({ length: Math.ceil(profile.hours) }, () => 0);
  const missing = new Map<string, number>();
  for (const arrival of arrivals) {
    const record = byId.get(arrival.recordId ?? '');
    if (!record) {
      throw new Error(
        `the ${split} split has no ${arrival.truth} record for the ${arrival.kind} alerts the profile asks for`
      );
    }
    perHour[Math.min(perHour.length - 1, Math.floor(arrival.atMs / HOUR_MS))] += 1;
    const { absentFields } = buildAlertDocument({ record, arrival, runId: 'plan', timestamp: '' });
    for (const field of absentFields) missing.set(field, (missing.get(field) ?? 0) + 1);
  }

  return {
    arrivals,
    documents: arrivals.length,
    attacks: arrivals.filter((arrival) => arrival.truth === 'attack').length,
    perHour,
    sweeps: simulation.sweeps,
    expected: reportOf(simulation),
    missingFields: [...missing.entries()]
      .map(([field, count]) => ({ field, share: count / arrivals.length }))
      .sort((a, b) => b.share - a.share || a.field.localeCompare(b.field)),
  };
};

export const planLines = (plan: RunPlan, profile: LoadProfile): string[] => {
  const { expected } = plan;
  return [
    `profile ${profile.name}: ${profile.hours} h at ${profile.alertsPerHour} alerts an hour`,
    `documents to write: ${plan.documents} (${plan.attacks} attacks)`,
    `alerts per hour: ${plan.perHour.join(', ')}`,
    `expected sweeps: ${plan.sweeps}`,
    `expected model calls: ${expected.modelCalls} (cost ${expected.costUnits} units)`,
    `expected alerts with a verdict: ${expected.withVerdict} of ${expected.openAlerts} (${Math.round(expected.verdictShare * 100)}%)`,
    `worker fields missing from the documents: ${
      plan.missingFields.length
        ? plan.missingFields
            .map(({ field, share }) => `${field} (${Math.round(share * 100)}%)`)
            .join(', ')
        : 'none'
    }`,
  ];
};
