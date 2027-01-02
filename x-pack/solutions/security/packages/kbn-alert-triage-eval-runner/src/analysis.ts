/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CorpusRecord } from '@kbn/alert-triage-testbed';
import { nonBenignProbabilityOf } from './lanes';
import type { ResultRow } from './run';

export interface VariantComparison {
  alerts: number;
  attacksHiddenOnlyInA: string[];
  attacksHiddenOnlyInB: string[];
  attacksHiddenInBoth: number;
  harmlessRemovedOnlyInA: number;
  harmlessRemovedOnlyInB: number;
  harmlessRemovedInBoth: number;
}

export interface SweepPoint {
  bound: number;
  attacksHidden: number;
  attacks: number;
  harmlessRemoved: number;
  harmless: number;
}

const scored = (records: CorpusRecord[], rows: ResultRow[], variantKey: string): ResultRow[] => {
  const truthOf = new Map(records.map((record) => [record.id, record.truth]));
  return rows.filter(
    (row) =>
      !row.error &&
      row.variantKey === variantKey &&
      (truthOf.get(row.recordId) === 'attack' || truthOf.get(row.recordId) === 'benign')
  );
};

const firstRepeat = (rows: ResultRow[]): Map<string, ResultRow> => {
  const byAlert = new Map<string, ResultRow>();
  for (const row of [...rows].sort((a, b) => a.repeat - b.repeat)) {
    if (!byAlert.has(row.recordId)) byAlert.set(row.recordId, row);
  }
  return byAlert;
};

export const compareVariants = (
  records: CorpusRecord[],
  rows: ResultRow[],
  variantA: string,
  variantB: string
): VariantComparison => {
  const truthOf = new Map(records.map((record) => [record.id, record.truth]));
  const a = firstRepeat(scored(records, rows, variantA));
  const b = firstRepeat(scored(records, rows, variantB));
  const shared = [...a.keys()].filter((id) => b.has(id));
  const inBenign = (map: Map<string, ResultRow>, id: string): boolean =>
    map.get(id)?.lane === 'benign';
  const attacks = shared.filter((id) => truthOf.get(id) === 'attack');
  const harmless = shared.filter((id) => truthOf.get(id) === 'benign');
  return {
    alerts: shared.length,
    attacksHiddenOnlyInA: attacks.filter((id) => inBenign(a, id) && !inBenign(b, id)),
    attacksHiddenOnlyInB: attacks.filter((id) => !inBenign(a, id) && inBenign(b, id)),
    attacksHiddenInBoth: attacks.filter((id) => inBenign(a, id) && inBenign(b, id)).length,
    harmlessRemovedOnlyInA: harmless.filter((id) => inBenign(a, id) && !inBenign(b, id)).length,
    harmlessRemovedOnlyInB: harmless.filter((id) => !inBenign(a, id) && inBenign(b, id)).length,
    harmlessRemovedInBoth: harmless.filter((id) => inBenign(a, id) && inBenign(b, id)).length,
  };
};

const meanOf = (values: number[]): number => values.reduce((sum, v) => sum + v, 0) / values.length;

export const cutoffSweep = (
  records: CorpusRecord[],
  rows: ResultRow[],
  variantKey: string,
  bounds: number[],
  minConfidence: number
): SweepPoint[] => {
  const truthOf = new Map(records.map((record) => [record.id, record.truth]));
  const byAlert = new Map<string, ResultRow[]>();
  for (const row of scored(records, rows, variantKey)) {
    byAlert.set(row.recordId, [...(byAlert.get(row.recordId) ?? []), row]);
  }
  const alerts = [...byAlert.entries()].map(([id, group]) => ({
    truth: truthOf.get(id),
    probability: meanOf(
      group.map((row) =>
        row.attackProbability === undefined
          ? 1
          : nonBenignProbabilityOf(row.attackProbability, row.probabilities)
      )
    ),
    confidence: meanOf(group.map((row) => row.confidence ?? 0)),
  }));
  const attacks = alerts.filter((alert) => alert.truth === 'attack');
  const harmless = alerts.filter((alert) => alert.truth === 'benign');
  return bounds.map((bound) => {
    const removed = (alert: (typeof alerts)[number]): boolean =>
      alert.probability <= bound && alert.confidence >= minConfidence;
    return {
      bound,
      attacksHidden: attacks.filter(removed).length,
      attacks: attacks.length,
      harmlessRemoved: harmless.filter(removed).length,
      harmless: harmless.length,
    };
  });
};
