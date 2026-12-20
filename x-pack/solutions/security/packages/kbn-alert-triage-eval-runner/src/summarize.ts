/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CorpusRecord } from '@kbn/alert-triage-testbed';
import { leakBound } from '@kbn/alert-triage-testbed';
import type { ResultRow } from './run';

export interface SliceSummary {
  variantKey: string;
  slice: string;
  alerts: number;
  attacksInBenignLane: number;
  attacks: number;
  harmlessInBenignLane: number;
  harmless: number;
  attacksInAttackLane: number;
  maxRepeatSpread: number;
  leakBound?: number;
  batchSizes: number[];
  repeats: number;
  attacksHiddenByRepeat: number[];
  attacksHiddenInAny: number;
  attacksHiddenInAll: number;
  harmlessRemovedInAll: number;
  pairs: number;
  pairRanking?: number;
}

type Slicer = (record: CorpusRecord) => string;

const SLICERS: Slicer[] = [
  () => 'all',
  (record) => `kind=${record.kind}`,
  (record) => `provenance=${record.provenance}`,
];

const spreadOf = (rows: ResultRow[]): number => {
  const byAlert = new Map<string, number[]>();
  for (const row of rows) {
    if (row.attackProbability !== undefined) {
      byAlert.set(row.recordId, [...(byAlert.get(row.recordId) ?? []), row.attackProbability]);
    }
  }
  return Math.max(0, ...[...byAlert.values()].map((v) => Math.max(...v) - Math.min(...v)));
};

const firstRepeatPerAlert = (rows: ResultRow[]): ResultRow[] => {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const fresh = !seen.has(row.recordId);
    seen.add(row.recordId);
    return fresh;
  });
};

const lanesByAlert = (rows: ResultRow[]): Map<string, Array<ResultRow['lane']>> => {
  const byAlert = new Map<string, Array<ResultRow['lane']>>();
  for (const row of [...rows].sort((a, b) => a.repeat - b.repeat)) {
    byAlert.set(row.recordId, [...(byAlert.get(row.recordId) ?? []), row.lane]);
  }
  return byAlert;
};

const repeatStatsOf = (
  rows: ResultRow[],
  truthOf: Map<string, CorpusRecord>
): Pick<
  SliceSummary,
  | 'repeats'
  | 'attacksHiddenByRepeat'
  | 'attacksHiddenInAny'
  | 'attacksHiddenInAll'
  | 'harmlessRemovedInAll'
> => {
  const lanes = [...lanesByAlert(rows).entries()];
  const attacks = lanes.filter(([id]) => truthOf.get(id)?.truth === 'attack');
  const harmless = lanes.filter(([id]) => truthOf.get(id)?.truth === 'benign');
  const repeats = Math.max(1, ...lanes.map(([, list]) => list.length));
  const allBenign = ([, list]: [string, Array<ResultRow['lane']>]): boolean =>
    list.length === repeats && list.every((lane) => lane === 'benign');
  return {
    repeats,
    attacksHiddenByRepeat: Array.from(
      { length: repeats },
      (_unused, repeat) => attacks.filter(([, list]) => list[repeat] === 'benign').length
    ),
    attacksHiddenInAny: attacks.filter(([, list]) => list.includes('benign')).length,
    attacksHiddenInAll: attacks.filter(allBenign).length,
    harmlessRemovedInAll: harmless.filter(allBenign).length,
  };
};

const meanProbabilities = (rows: ResultRow[]): Map<string, number> => {
  const byAlert = new Map<string, number[]>();
  for (const row of rows) {
    if (row.attackProbability !== undefined) {
      byAlert.set(row.recordId, [...(byAlert.get(row.recordId) ?? []), row.attackProbability]);
    }
  }
  return new Map(
    [...byAlert].map(([id, values]) => [id, values.reduce((a, b) => a + b, 0) / values.length])
  );
};

const pairRankingOf = (
  rows: ResultRow[],
  truthOf: Map<string, CorpusRecord>
): Pick<SliceSummary, 'pairs' | 'pairRanking'> => {
  const score = meanProbabilities(rows);
  const attacksByScenario = new Map<string, string[]>();
  for (const id of score.keys()) {
    const record = truthOf.get(id);
    if (record?.truth === 'attack') {
      attacksByScenario.set(record.scenarioId, [
        ...(attacksByScenario.get(record.scenarioId) ?? []),
        id,
      ]);
    }
  }
  const wins = [...score].flatMap(([twinId, twinScore]) => {
    const twin = truthOf.get(twinId);
    const base = twin?.truth === 'benign' ? twin.variant.baseScenarioId : undefined;
    return (base ? (attacksByScenario.get(base) ?? []) : []).map((attackId): number => {
      const attackScore = score.get(attackId) as number;
      return attackScore > twinScore ? 1 : attackScore === twinScore ? 0.5 : 0;
    });
  });
  return {
    pairs: wins.length,
    pairRanking: wins.length ? wins.reduce((sum, win) => sum + win, 0) / wins.length : undefined,
  };
};

const summarizeSlice = (
  variantKey: string,
  slice: string,
  rows: ResultRow[],
  truthOf: Map<string, CorpusRecord>
): SliceSummary => {
  const scored = firstRepeatPerAlert(rows);
  const attacks = scored.filter((row) => truthOf.get(row.recordId)?.truth === 'attack');
  const harmless = scored.filter((row) => truthOf.get(row.recordId)?.truth === 'benign');
  const attackScenarios = new Set(attacks.map((row) => truthOf.get(row.recordId)?.scenarioId));
  const missed = attacks.filter((row) => row.lane === 'benign');
  return {
    variantKey,
    slice,
    alerts: scored.length,
    attacks: attacks.length,
    attacksInBenignLane: missed.length,
    harmless: harmless.length,
    harmlessInBenignLane: harmless.filter((row) => row.lane === 'benign').length,
    attacksInAttackLane: attacks.filter((row) => row.lane === 'attack').length,
    maxRepeatSpread: spreadOf(rows),
    leakBound: missed.length === 0 ? leakBound(attackScenarios.size) : undefined,
    batchSizes: [...new Set(rows.map((row) => row.batchSize))].sort((a, b) => a - b),
    ...repeatStatsOf(rows, truthOf),
    ...pairRankingOf(rows, truthOf),
  };
};

export const summarize = (records: CorpusRecord[], rows: ResultRow[]): SliceSummary[] => {
  const byId = new Map(records.map((record) => [record.id, record]));
  const scoredRows = rows.filter(
    (row) => !row.error && byId.get(row.recordId)?.truth !== 'expected_middle'
  );
  return [...new Set(scoredRows.map((row) => row.variantKey))].flatMap((variantKey) => {
    const variantRows = scoredRows.filter((row) => row.variantKey === variantKey);
    return SLICERS.flatMap((slicer) => {
      const sliceNames = [
        ...new Set(variantRows.map((row) => slicer(byId.get(row.recordId) as CorpusRecord))),
      ];
      return sliceNames.map((slice) =>
        summarizeSlice(
          variantKey,
          slice,
          variantRows.filter((row) => slicer(byId.get(row.recordId) as CorpusRecord) === slice),
          byId
        )
      );
    });
  });
};
