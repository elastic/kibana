/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  Direction,
  LeaderboardEvaluator,
  LeaderboardModel,
  LeaderboardSlice,
} from '@kbn/evals-common';

export const BY_SUITE = 'by-suite' as const;

export const formatPercent = (value: number | null | undefined): string =>
  value === null || value === undefined ? '—' : `${Math.round(value * 100)}%`;

/** Joins names as "a, b and c". */
export const joinList = (items: string[], separator: string, lastSeparator: string): string =>
  items.length <= 1
    ? items.join('')
    : `${items.slice(0, -1).join(separator)}${lastSeparator}${items[items.length - 1]}`;

/** Ranked model ids grouped by tier, best tier first. */
export const groupByTier = (models: LeaderboardModel[]): string[][] => {
  const tiers = new Map<number, string[]>();
  for (const { modelId, status, tier } of models) {
    if (status !== 'ranked' || tier === null) {
      continue;
    }
    tiers.set(tier, [...(tiers.get(tier) ?? []), modelId]);
  }
  return [...tiers.entries()].sort(([a], [b]) => a - b).map(([, modelIds]) => modelIds);
};

export type ScorecardColumnKind = 'suite' | 'evaluator' | 'dataset_evaluator';

export interface ScorecardColumn {
  key: string;
  kind: ScorecardColumnKind;
  label: string;
  suiteId: string;
  direction?: Direction;
  /** Datasets an evaluator column averages over. */
  datasets?: number;
  datasetName?: string;
  /** Dataset heading, set on the first column of each dataset group. */
  group?: string;
  value: (model: LeaderboardModel) => { value: number | null; examples?: number };
}

/** Datasets in `datasetOrder` first, in that order, then the rest by name. */
const compareDatasets = (datasetOrder: string[]) => {
  const position = (datasetId: string) => {
    const index = datasetOrder.indexOf(datasetId);
    return index === -1 ? datasetOrder.length : index;
  };
  return (a: LeaderboardSlice, b: LeaderboardSlice) =>
    position(a.datasetId) - position(b.datasetId) ||
    a.datasetName.localeCompare(b.datasetName) ||
    a.evaluatorName.localeCompare(b.evaluatorName);
};

const buildDatasetColumns = (
  suiteId: string,
  slices: LeaderboardSlice[],
  datasetOrder: string[]
): ScorecardColumn[] =>
  slices
    .filter((slice) => slice.ranked && slice.suiteId === suiteId)
    .sort(compareDatasets(datasetOrder))
    .map((slice, index, sorted) => ({
      key: `slice:${slice.sliceId}`,
      kind: 'dataset_evaluator',
      label: slice.evaluatorName,
      suiteId,
      direction: slice.direction,
      datasetName: slice.datasetName,
      ...(sorted[index - 1]?.datasetId !== slice.datasetId && { group: slice.datasetName }),
      value: ({ sliceMeans }) => {
        const sliceMean = sliceMeans.find(({ sliceId }) => sliceId === slice.sliceId);
        return { value: sliceMean?.mean ?? null, examples: sliceMean?.examples };
      },
    }));

/**
 * The scorecard's breakdown columns: one per suite when `breakdown` is `BY_SUITE`,
 * otherwise one per evaluator of the suite named by `breakdown`, or one per dataset and
 * evaluator when `groupByDataset` is set.
 */
export const buildScorecardColumns = (
  breakdown: string,
  evaluators: LeaderboardEvaluator[],
  slices: LeaderboardSlice[] = [],
  groupByDataset = false,
  datasetOrder: string[] = []
): ScorecardColumn[] => {
  if (breakdown === BY_SUITE) {
    const suiteIds = [...new Set(evaluators.map(({ suiteId }) => suiteId))].sort();
    return suiteIds.map((suiteId) => ({
      key: `suite:${suiteId}`,
      kind: 'suite',
      label: suiteId,
      suiteId,
      value: ({ suiteScores }) => ({
        value: suiteScores.find((suiteScore) => suiteScore.suiteId === suiteId)?.score ?? null,
      }),
    }));
  }
  if (groupByDataset) {
    return buildDatasetColumns(breakdown, slices, datasetOrder);
  }
  return evaluators
    .filter(({ suiteId }) => suiteId === breakdown)
    .map((evaluator) => ({
      key: `evaluator:${evaluator.suiteId}:${evaluator.evaluatorName}`,
      kind: 'evaluator',
      label: evaluator.evaluatorName,
      suiteId: evaluator.suiteId,
      direction: evaluator.direction,
      datasets: evaluator.datasets,
      value: ({ evaluatorScores }) => {
        const score = evaluatorScores.find(
          ({ suiteId, evaluatorName }) =>
            suiteId === evaluator.suiteId && evaluatorName === evaluator.evaluatorName
        );
        return { value: score?.mean ?? null, examples: score?.examples };
      },
    }));
};

/**
 * How strongly to shade a ranked model's cell, from 0 for the worst ranked model in the
 * column to 1 for the best. Undefined for cells that should not be shaded.
 */
export const getCellIntensity = (
  column: ScorecardColumn,
  models: LeaderboardModel[],
  model: LeaderboardModel
): number | undefined => {
  const own = column.value(model).value;
  if (model.status !== 'ranked' || own === null) {
    return undefined;
  }
  const lowerIsBetter = column.direction === 'minimize';
  const values = models
    .filter(({ status }) => status === 'ranked')
    .map((candidate) => column.value(candidate).value)
    .filter((value): value is number => value !== null);
  const best = lowerIsBetter ? Math.min(...values) : Math.max(...values);
  const worst = lowerIsBetter ? Math.max(...values) : Math.min(...values);
  return best === worst ? 1 : Math.abs(own - worst) / Math.abs(best - worst);
};
