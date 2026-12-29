/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  LEADERBOARD_COMPLETION_EVALUATOR,
  LEADERBOARD_COST_EVALUATOR,
  type Direction,
  type LeaderboardEvaluator,
  type LeaderboardModel,
  type LeaderboardSlice,
} from '@kbn/evals-common';

export const BY_SUITE = 'by-suite' as const;

export const formatPercent = (value: number | null | undefined): string =>
  value === null || value === undefined ? '—' : `${Math.round(value * 100)}%`;

/** A score's 95% interval as "65–79%", or null for models without one. */
export const formatInterval = ({ scoreLower, scoreUpper }: LeaderboardModel): string | null =>
  scoreLower === null || scoreUpper === null
    ? null
    : `${Math.round(scoreLower * 100)}–${formatPercent(scoreUpper)}`;

/** Run-noise share above which more runs, rather than more examples, would narrow an interval. */
export const RUN_NOISE_SHARE_FOR_MORE_RUNS = 0.5;

export type RunsHint = 'more_runs' | 'more_examples';

/**
 * Whether more runs would narrow a model's interval (most of its uncertainty is run-to-run
 * noise) or only more examples would (most of it is which examples are in the dataset).
 */
export const getRunsHint = ({ runNoiseShare }: LeaderboardModel): RunsHint | null => {
  if (runNoiseShare === null) {
    return null;
  }
  return runNoiseShare >= RUN_NOISE_SHARE_FOR_MORE_RUNS ? 'more_runs' : 'more_examples';
};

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

/** Quality evaluators count towards the ranking; efficiency ones (tokens, latency) do not. */
export type ScorecardView = 'quality' | 'efficiency';

export interface ScorecardColumn {
  key: string;
  kind: ScorecardColumnKind;
  label: string;
  suiteId: string;
  direction?: Direction;
  /** Datasets an evaluator column averages over. */
  datasets?: number;
  datasetId?: string;
  datasetName?: string;
  /** Examples every ranked model attempted, which a model with no failures has a score for. */
  sharedExamples?: number;
  format: ScorecardFormat;
  value: (model: LeaderboardModel) => { value: number | null; examples?: number };
}

export type ScorecardFormat = 'percent' | 'number' | 'usd';

/** Quality scores as percentages, cost in dollars, other measurements as plain numbers. */
const getFormat = (evaluatorName: string, view: ScorecardView): ScorecardFormat => {
  if (evaluatorName === LEADERBOARD_COST_EVALUATOR) {
    return 'usd';
  }
  return view === 'quality' ? 'percent' : 'number';
};

/** A block of scorecard columns; dataset grouping gives one titled section per dataset. */
export interface ScorecardSection {
  key: string;
  title?: string;
  /** The suite the columns belong to, unless they compare suites. */
  suiteId?: string;
  /** Set on dataset sections, so completion can be shown for that dataset. */
  datasetId?: string;
  columns: ScorecardColumn[];
}

/** Completion rate below which a model's quality scores are flagged as resting on few runs. */
export const LOW_COMPLETION_RATE = 0.5;

/** A model's completed and total runs behind a section: its dataset, its suite or everything. */
export const getCompletion = (
  model: LeaderboardModel,
  { suiteId, datasetId }: Pick<ScorecardSection, 'suiteId' | 'datasetId'>
): { completed: number; total: number } | null => {
  if (suiteId === undefined) {
    return model.completion;
  }
  const entries = model.datasetCompletion.filter(
    (entry) =>
      entry.suiteId === suiteId && (datasetId === undefined || entry.datasetId === datasetId)
  );
  if (entries.length === 0) {
    return null;
  }
  return {
    completed: entries.reduce((sum, { completed }) => sum + completed, 0),
    total: entries.reduce((sum, { total }) => sum + total, 0),
  };
};

/**
 * Whether a ranked model's cell leaves out examples because every run of them failed, so it
 * averages fewer examples than the column's shared set.
 */
export const hasMissingExamples = (model: LeaderboardModel, column: ScorecardColumn): boolean => {
  if (model.status !== 'ranked' || column.sharedExamples === undefined) {
    return false;
  }
  const { examples } = column.value(model);
  return examples !== undefined && examples < column.sharedExamples;
};

/** Whether any cell in `sections` leaves out examples, so the scorecard needs its legend. */
export const anyMissingExamples = (
  sections: ScorecardSection[],
  models: LeaderboardModel[]
): boolean =>
  sections.some(({ columns }) =>
    columns.some((column) => models.some((model) => hasMissingExamples(model, column)))
  );

/** The synthetic completion evaluator has its own column, so it is not repeated. */
const isShownAsEvaluator = (evaluatorName: string) =>
  evaluatorName !== LEADERBOARD_COMPLETION_EVALUATOR;

const compactNumber = new Intl.NumberFormat(undefined, {
  notation: 'compact',
  maximumFractionDigits: 1,
});

const usdCents = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' });
// Per-example costs are often fractions of a cent, which cents alone would round to $0.00.
const usdSmall = new Intl.NumberFormat(undefined, {
  style: 'currency',
  currency: 'USD',
  maximumSignificantDigits: 3,
});
const usd = {
  format: (value: number) => (Math.abs(value) >= 0.1 ? usdCents : usdSmall).format(value),
};

/** Formats a value as a quality percentage, a dollar cost or a compact measurement. */
export const formatValue = (format: ScorecardFormat, value: number | null | undefined): string => {
  if (value === null || value === undefined) {
    return '—';
  }
  switch (format) {
    case 'percent':
      return formatPercent(value);
    case 'usd':
      return usd.format(value);
    case 'number':
      return compactNumber.format(value);
  }
};

export const formatScorecardValue = (
  column: ScorecardColumn,
  value: number | null | undefined
): string => formatValue(column.format, value);

/**
 * Whether an evaluator scores quality rather than measuring something such as tokens. It still
 * does when it cannot be ranked for now because no example was run by every ranked model.
 */
export const isQualityEvaluator = ({
  ranked,
  unrankedReason,
}: Pick<LeaderboardEvaluator, 'ranked' | 'unrankedReason'>): boolean =>
  ranked || unrankedReason === 'no_shared_examples';

/** The format of an evaluator's values, wherever they are shown. */
export const getEvaluatorFormat = (evaluator: LeaderboardEvaluator) =>
  getFormat(evaluator.evaluatorName, isQualityEvaluator(evaluator) ? 'quality' : 'efficiency');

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

const isInView = (
  evaluator: Pick<LeaderboardEvaluator, 'ranked' | 'unrankedReason'>,
  view: ScorecardView
) => isQualityEvaluator(evaluator) === (view === 'quality');

const sliceColumn = (slice: LeaderboardSlice, view: ScorecardView): ScorecardColumn => ({
  key: `slice:${slice.sliceId}`,
  kind: 'dataset_evaluator',
  label: slice.evaluatorName,
  suiteId: slice.suiteId,
  direction: slice.direction,
  datasetId: slice.datasetId,
  datasetName: slice.datasetName,
  sharedExamples: slice.sharedExamples,
  format: getFormat(slice.evaluatorName, view),
  value: ({ sliceMeans }) => {
    const sliceMean = sliceMeans.find(({ sliceId }) => sliceId === slice.sliceId);
    return { value: sliceMean?.mean ?? null, examples: sliceMean?.examples };
  },
});

const buildDatasetSections = (
  suiteId: string,
  slices: LeaderboardSlice[],
  view: ScorecardView,
  datasetOrder: string[]
): ScorecardSection[] => {
  const sections = new Map<string, ScorecardSection>();
  const suiteSlices = slices.filter((slice) => slice.suiteId === suiteId);
  // When nothing in the suite can be ranked, models still report scores on their own examples.
  const showUnshared = !suiteSlices.some(({ ranked }) => ranked);
  suiteSlices
    .filter(
      (slice) =>
        (slice.sharedExamples > 0 || showUnshared) &&
        isInView(slice, view) &&
        isShownAsEvaluator(slice.evaluatorName)
    )
    .sort(compareDatasets(datasetOrder))
    .forEach((slice) => {
      const section = sections.get(slice.datasetId) ?? {
        key: `dataset:${slice.datasetId}`,
        title: slice.datasetName,
        suiteId,
        datasetId: slice.datasetId,
        columns: [],
      };
      section.columns.push(sliceColumn(slice, view));
      sections.set(slice.datasetId, section);
    });
  return [...sections.values()];
};

const suiteColumns = (evaluators: LeaderboardEvaluator[]): ScorecardColumn[] =>
  [...new Set(evaluators.map(({ suiteId }) => suiteId))].sort().map((suiteId) => ({
    key: `suite:${suiteId}`,
    kind: 'suite',
    label: suiteId,
    suiteId,
    format: 'percent',
    value: ({ suiteScores }) => ({
      value: suiteScores.find((suiteScore) => suiteScore.suiteId === suiteId)?.score ?? null,
    }),
  }));

const evaluatorColumns = (
  suiteId: string,
  evaluators: LeaderboardEvaluator[],
  slices: LeaderboardSlice[],
  view: ScorecardView
): ScorecardColumn[] =>
  evaluators
    .filter(
      (evaluator) =>
        evaluator.suiteId === suiteId &&
        isInView(evaluator, view) &&
        isShownAsEvaluator(evaluator.evaluatorName)
    )
    .map((evaluator) => ({
      key: `evaluator:${evaluator.suiteId}:${evaluator.evaluatorName}`,
      kind: 'evaluator',
      label: evaluator.evaluatorName,
      suiteId: evaluator.suiteId,
      direction: evaluator.direction,
      datasets: evaluator.datasets,
      sharedExamples: slices
        .filter(
          (slice) =>
            slice.suiteId === evaluator.suiteId &&
            slice.evaluatorName === evaluator.evaluatorName &&
            isInView(slice, view)
        )
        .reduce((total, { sharedExamples }) => total + sharedExamples, 0),
      format: getFormat(evaluator.evaluatorName, view),
      value: ({ evaluatorScores }) => {
        const score = evaluatorScores.find(
          ({ suiteId: scoreSuiteId, evaluatorName }) =>
            scoreSuiteId === evaluator.suiteId && evaluatorName === evaluator.evaluatorName
        );
        return { value: score?.mean ?? null, examples: score?.examples };
      },
    }));

/**
 * The scorecard's column sections: suite scores when `breakdown` is `BY_SUITE`; otherwise the
 * evaluators of the suite named by `breakdown` that belong to `view`, in one section, or one
 * section per dataset when `groupByDataset` is set.
 */
export const buildScorecardSections = ({
  breakdown,
  evaluators,
  slices,
  view,
  groupByDataset,
  datasetOrder,
}: {
  breakdown: string;
  evaluators: LeaderboardEvaluator[];
  slices: LeaderboardSlice[];
  view: ScorecardView;
  groupByDataset: boolean;
  datasetOrder: string[];
}): ScorecardSection[] => {
  if (breakdown === BY_SUITE) {
    const columns = suiteColumns(evaluators.filter(isQualityEvaluator));
    return columns.length > 0 ? [{ key: 'suites', columns }] : [];
  }
  if (groupByDataset) {
    return buildDatasetSections(breakdown, slices, view, datasetOrder);
  }
  const columns = evaluatorColumns(breakdown, evaluators, slices, view);
  return columns.length > 0 ? [{ key: 'evaluators', suiteId: breakdown, columns }] : [];
};

/**
 * Mean win rate of each ranked model over `columns`: per column, the share of the other ranked
 * models it beats (ties count half), averaged over the columns. Neutral columns are left out,
 * and so are columns without shared examples, where models are scored on different ones.
 * Null for provisional models and models with no comparable column.
 */
export const getColumnWinRates = (
  columns: ScorecardColumn[],
  models: LeaderboardModel[]
): Map<string, number | null> => {
  const ranked = models.filter(({ status }) => status === 'ranked');
  const rates = new Map<string, number[]>(ranked.map(({ modelId }) => [modelId, []]));
  for (const column of columns) {
    if (
      (column.direction !== 'maximize' && column.direction !== 'minimize') ||
      column.sharedExamples === 0
    ) {
      continue;
    }
    const values = ranked.flatMap((model) => {
      const { value } = column.value(model);
      return value === null ? [] : [{ modelId: model.modelId, value }];
    });
    if (values.length < 2) {
      continue;
    }
    const lowerIsBetter = column.direction === 'minimize';
    for (const own of values) {
      const points = values.reduce((total, other) => {
        if (other.modelId === own.modelId) {
          return total;
        }
        if (other.value === own.value) {
          return total + 0.5;
        }
        const wins = lowerIsBetter ? own.value < other.value : own.value > other.value;
        return total + (wins ? 1 : 0);
      }, 0);
      rates.get(own.modelId)?.push(points / (values.length - 1));
    }
  }
  return new Map(
    models.map(({ modelId }) => {
      const modelRates = rates.get(modelId) ?? [];
      return [
        modelId,
        modelRates.length > 0
          ? modelRates.reduce((total, rate) => total + rate, 0) / modelRates.length
          : null,
      ];
    })
  );
};

/**
 * How strongly to shade a ranked model's cell, from 0 for the worst ranked model in the
 * column to 1 for the best. Undefined for cells that should not be shaded, including
 * neutral evaluators, where neither direction is better, and columns without shared examples,
 * whose values are not comparable.
 */
export const getCellIntensity = (
  column: ScorecardColumn,
  models: LeaderboardModel[],
  model: LeaderboardModel
): number | undefined => {
  const own = column.value(model).value;
  if (
    model.status !== 'ranked' ||
    own === null ||
    column.direction === 'neutral' ||
    column.sharedExamples === 0
  ) {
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

export interface CostQualityPoint {
  modelId: string;
  cost: number;
  quality: number;
}

/**
 * One point per ranked model with both a cost in `columns` and a quality score on `suiteId`
 * (its Overall when that suite has no score of its own). Empty when `columns` has no cost.
 */
export const getCostQualityPoints = (
  models: LeaderboardModel[],
  columns: ScorecardColumn[],
  suiteId: string
): CostQualityPoint[] => {
  const costColumn = columns.find(({ format }) => format === 'usd');
  if (!costColumn) {
    return [];
  }
  return models.flatMap((model) => {
    const { modelId, status, suiteScores, score } = model;
    const cost = costColumn.value(model).value;
    const quality =
      suiteScores.find((suiteScore) => suiteScore.suiteId === suiteId)?.score ?? score;
    return status !== 'ranked' || cost === null || quality === null
      ? []
      : [{ modelId, cost, quality }];
  });
};

/** The points no other point beats on both quality and cost, cheapest first. */
export const getCostFrontier = (points: CostQualityPoint[]): CostQualityPoint[] =>
  points
    .filter(
      (point) =>
        !points.some(
          (other) =>
            other !== point &&
            other.cost <= point.cost &&
            other.quality >= point.quality &&
            (other.cost < point.cost || other.quality > point.quality)
        )
    )
    .sort((a, b) => a.cost - b.cost);
