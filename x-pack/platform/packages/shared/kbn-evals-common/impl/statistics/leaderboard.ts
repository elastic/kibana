/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mean } from '@elastic/statistics';
import type { Direction } from '../schemas/common_attributes.gen';
import type {
  LeaderboardEvaluator,
  LeaderboardEvaluatorScore,
  LeaderboardHeadToHead,
  LeaderboardModel,
  LeaderboardSlice,
  LeaderboardSliceMean,
  LeaderboardUnrankedReason,
} from '../schemas/leaderboard/get_leaderboard_route.gen';
import { resolveDirection } from './pairing';
import {
  LEADERBOARD_COMPLETION_EVALUATOR,
  prepareObservations,
  selectLatestRuns,
  type LeaderboardObservation,
  type PreparedObservations,
  type ScoredObservation,
} from './completion';

export type { LeaderboardObservation } from './completion';

export interface LeaderboardSliceMetadata {
  datasetName?: string;
  direction?: Direction;
  judgeModels: string[];
}

export interface LeaderboardOptions {
  /** Only average a model's most recent runs of an example; every run counts when unset. */
  latestRunsPerExample?: number;
  minCoverage: number;
  bootstrapSamples: number;
  seed?: number;
}

export interface LeaderboardResult {
  models: LeaderboardModel[];
  slices: LeaderboardSlice[];
  evaluators: LeaderboardEvaluator[];
  headToHead: LeaderboardHeadToHead[];
}

export const DEFAULT_LEADERBOARD_BOOTSTRAP_SAMPLES = 500;

/**
 * Estimated cost in USD per example, a measurement rather than a score. Its values often stay
 * between 0 and 1, so it is marked unbounded by name rather than by its range.
 */
export const LEADERBOARD_COST_EVALUATOR = 'Estimated Cost (USD)';
const DEFAULT_SEED = 0x5eed;
/** How often a tier's top model must beat another model for that model to drop a tier. */
const TIER_SEPARATION_PROBABILITY = 0.95;
const INTERVAL_LOWER = 0.025;
const INTERVAL_UPPER = 0.975;

interface Slice {
  sliceId: string;
  suiteId: string;
  datasetId: string;
  evaluatorName: string;
  /** exampleId -> modelId -> per-example score */
  values: Map<string, Map<string, number>>;
  /** exampleId -> modelId -> how many runs the per-example score averages */
  runCounts: Map<string, Map<string, number>>;
  /**
   * How much repeated runs of one example disagree (pooled variance of runs around their
   * example's mean, over every model and example with two or more runs); null when no example
   * ran twice.
   */
  runVariance: number | null;
  bounded: boolean;
}

/** A ranked slice reduced to the examples every ranked model ran. */
interface RankedSlice {
  sliceId: string;
  suiteId: string;
  evaluatorName: string;
  poolKey: string;
  direction: Direction;
  exampleIds: string[];
  /** Per shared example, one score per ranked model, in ranked-model order. */
  rows: number[][];
  /**
   * Per shared example, the run-to-run noise variance of each ranked model's score: the slice's
   * pooled run variance over the score's run count (0 where the model has no score).
   */
  noiseVariances: number[][];
}

/** Which sources of noise a bootstrap resamples. */
interface NoiseSources {
  /** Which examples are in the dataset. */
  examples: boolean;
  /** Run-to-run randomness of a model on one example. */
  runs: boolean;
}

/** sliceId -> one mean per ranked model, in ranked-model order. */
type SliceMeans = Map<string, number[]>;

export const buildLeaderboardSliceId = (
  suiteId: string,
  datasetId: string,
  evaluatorName: string
): string => [suiteId, datasetId, evaluatorName].join('|');

const getOrCreate = <K, V>(map: Map<K, V>, key: K, create: () => V): V => {
  const existing = map.get(key);
  if (existing !== undefined) {
    return existing;
  }
  const created = create();
  map.set(key, created);
  return created;
};

const PARK_MILLER_MODULUS = 2147483647;
const PARK_MILLER_MULTIPLIER = 48271;

/** Seeded PRNG (Park–Miller) so the same scores always give the same intervals. */
const createRandom = (seed: number) => {
  let state = (Math.abs(Math.floor(seed)) % (PARK_MILLER_MODULUS - 1)) + 1;
  return () => {
    state = (state * PARK_MILLER_MULTIPLIER) % PARK_MILLER_MODULUS;
    return (state - 1) / (PARK_MILLER_MODULUS - 1);
  };
};

const interval = (values: number[]): [number, number] | undefined => {
  if (values.length === 0) {
    return undefined;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const quantile = (probability: number) => {
    const position = (sorted.length - 1) * probability;
    const lower = Math.floor(position);
    const upper = Math.ceil(position);
    return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
  };
  return [quantile(INTERVAL_LOWER), quantile(INTERVAL_UPPER)];
};

/**
 * Slices whose evaluator measures something rather than scoring from 0 to 1. Every run counts
 * here, so limiting the ranking to the latest runs never turns a measurement into a score.
 */
const findUnboundedSlices = (observations: readonly LeaderboardObservation[]): Set<string> => {
  const unbounded = new Set<string>();
  for (const { suiteId, datasetId, evaluatorName, meanScore } of observations) {
    if (
      evaluatorName === LEADERBOARD_COST_EVALUATOR ||
      (meanScore !== null && (meanScore < 0 || meanScore > 1))
    ) {
      unbounded.add(buildLeaderboardSliceId(suiteId, datasetId, evaluatorName));
    }
  }
  return unbounded;
};

/**
 * Collapses runs into one score per (slice, example, model): the mean of the model's runs
 * of that example, each run weighted equally whatever its repetition count. How often an
 * example ran never changes its weight.
 */
const reducePerExample = (
  observations: ScoredObservation[],
  unboundedSlices: ReadonlySet<string>
): Slice[] => {
  const runsByCell = new Map<string, ScoredObservation[]>();
  for (const observation of observations) {
    const { suiteId, datasetId, evaluatorName, exampleId, modelId } = observation;
    const key = [suiteId, datasetId, evaluatorName, exampleId, modelId].join('\0');
    getOrCreate(runsByCell, key, () => []).push(observation);
  }

  const slices = new Map<string, Slice>();
  const spread = new Map<string, { squares: number; degrees: number }>();
  for (const runs of runsByCell.values()) {
    const [{ suiteId, datasetId, evaluatorName, exampleId, modelId }] = runs;
    const sliceId = buildLeaderboardSliceId(suiteId, datasetId, evaluatorName);
    const slice = getOrCreate(slices, sliceId, () => ({
      sliceId,
      suiteId,
      datasetId,
      evaluatorName,
      values: new Map(),
      runCounts: new Map(),
      runVariance: null,
      bounded: !unboundedSlices.has(sliceId),
    }));
    const scores = runs.map(({ meanScore }) => meanScore);
    const cellMean = mean(scores);
    getOrCreate(slice.values, exampleId, () => new Map()).set(modelId, cellMean);
    getOrCreate(slice.runCounts, exampleId, () => new Map()).set(modelId, scores.length);
    if (scores.length > 1) {
      const sliceSpread = getOrCreate(spread, sliceId, () => ({ squares: 0, degrees: 0 }));
      sliceSpread.squares += scores.reduce((total, value) => total + (value - cellMean) ** 2, 0);
      sliceSpread.degrees += scores.length - 1;
    }
  }
  for (const [sliceId, { squares, degrees }] of spread) {
    const slice = slices.get(sliceId);
    if (slice && degrees > 0) {
      slice.runVariance = squares / degrees;
    }
  }
  return [...slices.values()].sort((a, b) => a.sliceId.localeCompare(b.sliceId));
};

const getUnrankedReason = (
  direction: Direction,
  bounded: boolean
): LeaderboardUnrankedReason | undefined => {
  if (direction === 'neutral') {
    return 'neutral';
  }
  return bounded ? undefined : 'unbounded';
};

/** Per `suiteId|datasetId`, which models attempted each example, from the completion slices. */
type Attempts = Map<string, Map<string, Set<string>>>;

const datasetKey = (suiteId: string, datasetId: string) => `${suiteId}|${datasetId}`;

const collectAttempts = (slices: Slice[]): Attempts =>
  new Map(
    slices
      .filter(({ evaluatorName }) => evaluatorName === LEADERBOARD_COMPLETION_EVALUATOR)
      .map(({ suiteId, datasetId, values }) => [
        datasetKey(suiteId, datasetId),
        new Map([...values].map(([exampleId, byModel]) => [exampleId, new Set(byModel.keys())])),
      ])
  );

const hasAttempted = (
  attempts: Attempts,
  { suiteId, datasetId }: Slice,
  exampleId: string,
  modelId: string
): boolean => attempts.get(datasetKey(suiteId, datasetId))?.get(exampleId)?.has(modelId) ?? false;

/**
 * Share of the ranked cells each model has. A model has a cell when it scored the example,
 * or attempted it and failed, so failed runs do not count as missing coverage.
 */
const computeCoverage = (
  slices: Slice[],
  modelIds: string[],
  attempts: Attempts
): Map<string, number> => {
  let totalCells = 0;
  const counts = new Map<string, number>();
  for (const slice of slices) {
    for (const [exampleId, byModel] of slice.values) {
      totalCells += 1;
      for (const modelId of modelIds) {
        if (byModel.has(modelId) || hasAttempted(attempts, slice, exampleId, modelId)) {
          counts.set(modelId, (counts.get(modelId) ?? 0) + 1);
        }
      }
    }
  }
  return new Map(
    modelIds.map((modelId) => [
      modelId,
      totalCells === 0 ? 0 : (counts.get(modelId) ?? 0) / totalCells,
    ])
  );
};

/**
 * The examples every ranked model ran, one row of per-model scores each. Where failures are
 * recorded, "ran" means attempted: a model that failed an example still shares it, with
 * `NaN` in its place, so one model's failures do not shrink everyone's examples.
 */
const sharedRows = (
  slice: Slice,
  modelIds: string[],
  attempts: Attempts
): { exampleIds: string[]; rows: number[][]; runCounts: number[][] } => {
  const exampleIds: string[] = [];
  const rows: number[][] = [];
  const runCounts: number[][] = [];
  const attemptedInDataset = attempts.get(datasetKey(slice.suiteId, slice.datasetId));
  for (const exampleId of [...slice.values.keys()].sort()) {
    const byModel = slice.values.get(exampleId) ?? new Map<string, number>();
    const countsByModel = slice.runCounts.get(exampleId) ?? new Map<string, number>();
    const isShared = modelIds.every((modelId) =>
      attemptedInDataset ? hasAttempted(attempts, slice, exampleId, modelId) : byModel.has(modelId)
    );
    if (modelIds.length > 0 && isShared) {
      exampleIds.push(exampleId);
      rows.push(modelIds.map((modelId) => byModel.get(modelId) ?? NaN));
      runCounts.push(modelIds.map((modelId) => countsByModel.get(modelId) ?? 0));
    }
  }
  return { exampleIds, rows, runCounts };
};

/** A standard normal draw (Box-Muller) from the seeded uniform generator. */
const normal = (random: () => number): number =>
  Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());

/**
 * The run-to-run noise variance of each shared per-example score: the slice's pooled run
 * variance over the score's run count, so a score averaging many runs barely moves and a single
 * run moves the most. Without repeated runs to pool, it falls back to p × (1 − p), the most a 0-1
 * score averaging p can vary, so a single run is never taken as exact.
 */
const toNoiseVariances = (
  rows: number[][],
  runCounts: number[][],
  runVariance: number | null
): number[][] =>
  rows.map((row, example) =>
    row.map((value, model) => {
      const count = runCounts[example][model];
      if (!Number.isFinite(value) || count === 0) {
        return 0;
      }
      return (runVariance ?? value * (1 - value)) / count;
    })
  );

/** Mean of the finite values, or `NaN` when there are none. */
const finiteMean = (values: number[]): number => {
  const finite = values.filter(Number.isFinite);
  return finite.length > 0 ? mean(finite) : NaN;
};

/** Points one model earns against another on a slice: 1 for a win, 0.5 for a tie. */
const winPoints = (own: number, other: number, direction: Direction): number => {
  if (own === other) {
    return 0.5;
  }
  return (direction === 'minimize' ? own < other : own > other) ? 1 : 0;
};

/**
 * Each model's weighted mean of its per-example scores on every slice. With `random`, run-to-run
 * noise is added: independent normal noise on each example averages to normal noise on the mean
 * with variance Σ w²σ² / (Σ w)², so one draw per model and slice stands in for one per example.
 */
const weightedSliceMeans = (
  slices: RankedSlice[],
  modelCount: number,
  weightsByPool?: Map<string, Map<string, number>>,
  random?: () => number
): SliceMeans => {
  const result: SliceMeans = new Map();
  for (const { sliceId, poolKey, exampleIds, rows, noiseVariances } of slices) {
    const weights = weightsByPool?.get(poolKey);
    const sums = new Array<number>(modelCount).fill(0);
    const totals = new Array<number>(modelCount).fill(0);
    const noise = new Array<number>(modelCount).fill(0);
    exampleIds.forEach((exampleId, index) => {
      const weight = weights ? (weights.get(exampleId) ?? 0) : 1;
      if (weight === 0) {
        return;
      }
      rows[index].forEach((value, model) => {
        if (Number.isFinite(value)) {
          sums[model] += weight * value;
          totals[model] += weight;
          noise[model] += weight * weight * noiseVariances[index][model];
        }
      });
    });
    if (totals.some((total) => total > 0)) {
      result.set(
        sliceId,
        sums.map((sum, model) => {
          if (totals[model] === 0) {
            return NaN;
          }
          const sliceMean = sum / totals[model];
          if (!random) {
            return sliceMean;
          }
          const noisy = sliceMean + (Math.sqrt(noise[model]) / totals[model]) * normal(random);
          return Math.min(1, Math.max(0, noisy));
        })
      );
    }
  }
  return result;
};

interface EvaluatorMeans {
  suiteId: string;
  direction: Direction;
  /** One mean per ranked model, in ranked-model order. */
  means: number[];
}

/**
 * Per (suite, evaluator), each model's mean of the evaluator's dataset means, so every
 * dataset weighs the same. These are the values the scorecard shows.
 */
const computeEvaluatorMeans = (
  slices: RankedSlice[],
  sliceMeans: SliceMeans,
  modelCount: number
): EvaluatorMeans[] => {
  const groups = new Map<string, { suiteId: string; direction: Direction; slices: number[][] }>();
  for (const { sliceId, suiteId, evaluatorName, direction } of slices) {
    const means = sliceMeans.get(sliceId);
    if (means) {
      getOrCreate(groups, [suiteId, evaluatorName].join('|'), () => ({
        suiteId,
        direction,
        slices: [],
      })).slices.push(means);
    }
  }
  return [...groups.values()].map(({ suiteId, direction, slices: datasetMeans }) => ({
    suiteId,
    direction,
    means: Array.from({ length: modelCount }, (_, model) =>
      finiteMean(datasetMeans.map((means) => means[model]))
    ),
  }));
};

/**
 * Share of the other models each model beats on one evaluator, ties counting half. Models
 * without a score (every attempt failed) get `NaN` and are left out of the others' shares.
 */
const winRates = (means: number[], direction: Direction): number[] =>
  means.map((own, model) => {
    if (!Number.isFinite(own)) {
      return NaN;
    }
    const opponents = means.filter(
      (other, opponent) => opponent !== model && Number.isFinite(other)
    );
    return opponents.length > 0
      ? opponents.reduce((total, other) => total + winPoints(own, other, direction), 0) /
          opponents.length
      : NaN;
  });

/**
 * Mean win rate per model: per evaluator, the share of the other models it beats; then the
 * mean over each suite's evaluators; then the mean over suites, so every suite and every
 * evaluator within it weighs the same however many examples it has.
 */
const computeScores = (
  slices: RankedSlice[],
  sliceMeans: SliceMeans,
  modelCount: number
): { overall: number[] | undefined; bySuite: Map<string, number[]> } => {
  const winRatesBySuite = new Map<string, number[][]>();
  for (const { suiteId, direction, means } of computeEvaluatorMeans(
    slices,
    sliceMeans,
    modelCount
  )) {
    getOrCreate(winRatesBySuite, suiteId, () => []).push(winRates(means, direction));
  }

  const bySuite = new Map(
    [...winRatesBySuite].map(([suiteId, sliceRates]): [string, number[]] => [
      suiteId,
      Array.from({ length: modelCount }, (_, model) =>
        finiteMean(sliceRates.map((rates) => rates[model]))
      ),
    ])
  );
  const suiteScores = [...bySuite.values()];
  const overall =
    suiteScores.length > 0
      ? Array.from({ length: modelCount }, (_, model) => {
          const score = finiteMean(suiteScores.map((scores) => scores[model]));
          return Number.isFinite(score) ? score : 0;
        })
      : undefined;
  return { overall, bySuite };
};

const computeRanks = (scores: number[]): number[] =>
  scores.map((score) => 1 + scores.filter((other) => other > score).length);

/**
 * Paired bootstrap. With `examples`, each resample draws examples with replacement within
 * every (suite, dataset), and every model and evaluator reuses the same draw, so models are
 * compared on identical example sets in each resample. With `runs`, each model's slice means
 * also get run-to-run noise (see `weightedSliceMeans`), so models with few runs get wider
 * intervals.
 */
const bootstrap = (
  slices: RankedSlice[],
  modelCount: number,
  samples: number,
  seed: number,
  sources: NoiseSources = { examples: true, runs: true }
): { scores: number[][]; ranks: number[][] } => {
  const pools = new Map<string, Set<string>>();
  for (const { poolKey, exampleIds } of slices) {
    const pool = getOrCreate(pools, poolKey, () => new Set());
    exampleIds.forEach((exampleId) => pool.add(exampleId));
  }
  const poolExamples = [...pools].map(([poolKey, pool]): [string, string[]] => [
    poolKey,
    [...pool],
  ]);

  const random = createRandom(seed);
  const scores: number[][] = Array.from({ length: modelCount }, () => []);
  const ranks: number[][] = Array.from({ length: modelCount }, () => []);
  for (let sample = 0; sample < samples; sample++) {
    let weightsByPool: Map<string, Map<string, number>> | undefined;
    if (sources.examples) {
      weightsByPool = new Map();
      for (const [poolKey, examples] of poolExamples) {
        const weights = new Map<string, number>();
        for (let draw = 0; draw < examples.length; draw++) {
          const exampleId = examples[Math.floor(random() * examples.length)];
          weights.set(exampleId, (weights.get(exampleId) ?? 0) + 1);
        }
        weightsByPool.set(poolKey, weights);
      }
    }
    const { overall } = computeScores(
      slices,
      weightedSliceMeans(slices, modelCount, weightsByPool, sources.runs ? random : undefined),
      modelCount
    );
    if (overall) {
      const sampleRanks = computeRanks(overall);
      overall.forEach((score, model) => {
        scores[model].push(score);
        ranks[model].push(sampleRanks[model]);
      });
    }
  }
  return { scores, ranks };
};

const variance = (values: number[]): number => {
  if (values.length < 2) {
    return 0;
  }
  const average = mean(values);
  return values.reduce((total, value) => total + (value - average) ** 2, 0) / (values.length - 1);
};

/**
 * Per model, the share of its score's uncertainty that comes from run-to-run noise rather than
 * from which examples are in the dataset: high means more runs would narrow its interval, low
 * means only more examples would. Null when the score does not move under either source.
 */
const computeRunNoiseShares = (
  slices: RankedSlice[],
  modelCount: number,
  samples: number,
  seed: number
): Array<number | null> => {
  // Half the samples each: this only steers a hint, and keeps the extra cost down.
  const componentSamples = Math.max(1, Math.round(samples / 2));
  const fromExamples = bootstrap(slices, modelCount, componentSamples, seed + 1, {
    examples: true,
    runs: false,
  });
  const fromRuns = bootstrap(slices, modelCount, componentSamples, seed + 2, {
    examples: false,
    runs: true,
  });
  return Array.from({ length: modelCount }, (_, model) => {
    const runVariance = variance(fromRuns.scores[model]);
    const total = runVariance + variance(fromExamples.scores[model]);
    return total > 0 ? runVariance / total : null;
  });
};

const sliceMean = (values: number[]): Pick<LeaderboardSliceMean, 'mean' | 'examples'> => ({
  mean: values.length > 0 ? mean(values) : null,
  examples: values.length,
});

const summarizeRuns = (
  observations: LeaderboardObservation[]
): Map<string, { runs: number; partialRuns: number; scoreCount: number }> => {
  const executions = new Map<string, { suiteId: string; modelId: string; examples: Set<string> }>();
  const scoreCounts = new Map<string, number>();
  for (const { executionId, suiteId, modelId, datasetId, exampleId, scoreCount } of observations) {
    getOrCreate(executions, executionId, () => ({
      suiteId,
      modelId,
      examples: new Set(),
    })).examples.add([datasetId, exampleId].join('|'));
    scoreCounts.set(modelId, (scoreCounts.get(modelId) ?? 0) + scoreCount);
  }

  const largestRunBySuite = new Map<string, number>();
  for (const { suiteId, examples } of executions.values()) {
    largestRunBySuite.set(suiteId, Math.max(largestRunBySuite.get(suiteId) ?? 0, examples.size));
  }

  const summaries = new Map<string, { runs: number; partialRuns: number; scoreCount: number }>();
  for (const { suiteId, modelId, examples } of executions.values()) {
    const summary = getOrCreate(summaries, modelId, () => ({
      runs: 0,
      partialRuns: 0,
      scoreCount: scoreCounts.get(modelId) ?? 0,
    }));
    summary.runs += 1;
    if (examples.size < (largestRunBySuite.get(suiteId) ?? 0)) {
      summary.partialRuns += 1;
    }
  }
  return summaries;
};

const buildHeadToHead = (
  slices: RankedSlice[],
  sliceMeans: SliceMeans,
  modelIds: string[]
): LeaderboardHeadToHead[] => {
  const evaluatorMeans = computeEvaluatorMeans(slices, sliceMeans, modelIds.length);
  return modelIds.flatMap((modelId, model) =>
    modelIds.flatMap((opponentId, opponent) => {
      if (opponent === model) {
        return [];
      }
      const points = evaluatorMeans.flatMap(({ direction, means }) =>
        Number.isFinite(means[model]) && Number.isFinite(means[opponent])
          ? [winPoints(means[model], means[opponent], direction)]
          : []
      );
      return [
        {
          modelId,
          opponentId,
          winRate: points.length > 0 ? mean(points) : 0,
          evaluators: points.length,
        },
      ];
    })
  );
};

/** Share of resamples in which model `a` scores higher than model `b`, ties counting half. */
const beatProbability = (overall: number[], samples: number[][], a: number, b: number): number => {
  if (samples[a].length === 0) {
    return winPoints(overall[a], overall[b], 'maximize');
  }
  return mean(samples[a].map((score, sample) => winPoints(score, samples[b][sample], 'maximize')));
};

/**
 * Groups models into tiers, best first. A model joins the current tier unless the tier's top
 * model beats it in at least `TIER_SEPARATION_PROBABILITY` of the resamples, in which case
 * it starts the next tier.
 */
const assignTiers = (overall: number[], samples: number[][]): number[] => {
  const order = overall.map((_, model) => model).sort((a, b) => overall[b] - overall[a]);
  const tiers = new Array<number>(overall.length).fill(1);
  let tier = 1;
  let top = order[0];
  for (const model of order) {
    if (
      model !== top &&
      beatProbability(overall, samples, top, model) >= TIER_SEPARATION_PROBABILITY
    ) {
      tier += 1;
      top = model;
    }
    tiers[model] = tier;
  }
  return tiers;
};

interface EvaluatorGroup {
  evaluator: LeaderboardEvaluator;
  sliceIndexes: number[];
}

/**
 * Slices without shared examples that are still worth showing: those of suites where nothing can
 * be ranked, for example because every model is provisional. Models report their own examples
 * there, for display only.
 */
const findDisplayOnlySlices = (slices: LeaderboardSlice[]): Set<string> => {
  const rankedSuites = new Set(slices.filter(({ ranked }) => ranked).map(({ suiteId }) => suiteId));
  return new Set(
    slices
      .filter(({ suiteId, sharedExamples }) => sharedExamples === 0 && !rankedSuites.has(suiteId))
      .map(({ sliceId }) => sliceId)
  );
};

/**
 * Groups slices with shared examples, and display-only ones, by (suite, evaluator name), so an
 * evaluator spans its datasets. Unranked measurements such as tokens or latency are kept so
 * they can be shown.
 */
const groupEvaluators = (
  slices: LeaderboardSlice[],
  displayOnlySlices: ReadonlySet<string>
): EvaluatorGroup[] => {
  const groups = new Map<string, EvaluatorGroup>();
  slices.forEach((slice, index) => {
    const { sliceId, suiteId, evaluatorName, direction, ranked, unrankedReason } = slice;
    if (slice.sharedExamples === 0 && !displayOnlySlices.has(sliceId)) {
      return;
    }
    const isQuality = ranked || unrankedReason === 'no_shared_examples';
    const key = [suiteId, evaluatorName, isQuality].join('|');
    const group = getOrCreate(groups, key, () => ({
      evaluator: {
        suiteId,
        evaluatorName,
        direction,
        datasets: 0,
        ranked,
        ...(unrankedReason && { unrankedReason }),
      },
      sliceIndexes: [],
    }));
    group.evaluator.datasets += 1;
    group.sliceIndexes.push(index);
  });
  return [...groups.values()].sort(
    (a, b) =>
      a.evaluator.suiteId.localeCompare(b.evaluator.suiteId) ||
      a.evaluator.evaluatorName.localeCompare(b.evaluator.evaluatorName)
  );
};

const evaluatorScores = (
  groups: EvaluatorGroup[],
  sliceMeans: LeaderboardSliceMean[]
): LeaderboardEvaluatorScore[] =>
  groups.map(({ evaluator: { suiteId, evaluatorName }, sliceIndexes }) => {
    const means = sliceIndexes.map((index) => sliceMeans[index]);
    const values = means.flatMap(({ mean: value }) => (value === null ? [] : [value]));
    return {
      suiteId,
      evaluatorName,
      mean: values.length > 0 ? mean(values) : null,
      examples: means.reduce((total, { examples }) => total + examples, 0),
    };
  });

const completionFields = (
  { byModel, byDataset }: PreparedObservations,
  modelId: string
): Pick<LeaderboardModel, 'completion' | 'datasetCompletion'> => ({
  completion: byModel.get(modelId) ?? null,
  datasetCompletion: [...(byDataset.get(modelId)?.values() ?? [])],
});

const compareModels = (a: LeaderboardModel, b: LeaderboardModel): number => {
  if (a.status !== b.status) {
    return a.status === 'ranked' ? -1 : 1;
  }
  if ((a.score ?? -1) !== (b.score ?? -1)) {
    return (b.score ?? -1) - (a.score ?? -1);
  }
  if (a.coverage !== b.coverage) {
    return b.coverage - a.coverage;
  }
  return a.modelId.localeCompare(b.modelId);
};

/**
 * Builds a model leaderboard from per-run observations. Models with at least
 * `minCoverage` of the ranked cells are compared on the examples they all ran; the
 * rest are listed as provisional with only their own slice means.
 */
export const buildLeaderboard = (
  rawObservations: LeaderboardObservation[],
  metadata: Map<string, LeaderboardSliceMetadata>,
  options: LeaderboardOptions
): LeaderboardResult => {
  const completion = prepareObservations(
    selectLatestRuns(rawObservations, options.latestRunsPerExample)
  );
  const { observations } = completion;
  const datasetNames = new Map<string, string>();
  for (const [sliceId, { datasetName }] of metadata) {
    const [suiteId, datasetId] = sliceId.split('|');
    if (datasetName) {
      datasetNames.set(`${suiteId}|${datasetId}`, datasetName);
    }
  }

  const slices = reducePerExample(observations, findUnboundedSlices(rawObservations));
  const sliceInfos = slices.map(({ sliceId, suiteId, datasetId, evaluatorName, bounded }) => {
    const sliceMetadata = metadata.get(sliceId);
    const direction = resolveDirection(sliceMetadata?.direction, undefined, evaluatorName);
    return {
      sliceId,
      suiteId,
      datasetId,
      datasetName:
        sliceMetadata?.datasetName ?? datasetNames.get(`${suiteId}|${datasetId}`) ?? datasetId,
      evaluatorName,
      direction,
      unrankedReason: getUnrankedReason(direction, bounded),
      judgeModels: sliceMetadata?.judgeModels ?? [],
    };
  });

  const modelIds = [...new Set(observations.map(({ modelId }) => modelId))].sort();
  const attempts = collectAttempts(slices);
  const coverage = computeCoverage(
    slices.filter((_, index) => sliceInfos[index].unrankedReason === undefined),
    modelIds,
    attempts
  );
  const rankedModelIds = modelIds.filter((modelId) => {
    const modelCoverage = coverage.get(modelId) ?? 0;
    return modelCoverage > 0 && modelCoverage >= options.minCoverage;
  });

  const shared = slices.map((slice) => sharedRows(slice, rankedModelIds, attempts));
  const slicesOut: LeaderboardSlice[] = sliceInfos.map(({ unrankedReason, ...info }, index) => {
    const reason =
      unrankedReason ?? (shared[index].rows.length === 0 ? 'no_shared_examples' : undefined);
    return {
      ...info,
      ranked: reason === undefined,
      ...(reason && { unrankedReason: reason }),
      sharedExamples: shared[index].rows.length,
    };
  });

  const rankedSlices: RankedSlice[] = slicesOut.flatMap(
    ({ sliceId, suiteId, datasetId, evaluatorName, direction, ranked }, index) =>
      ranked
        ? [
            {
              sliceId,
              suiteId,
              evaluatorName,
              poolKey: [suiteId, datasetId].join('|'),
              direction,
              exampleIds: shared[index].exampleIds,
              rows: shared[index].rows,
              noiseVariances: toNoiseVariances(
                shared[index].rows,
                shared[index].runCounts,
                slices[index].runVariance
              ),
            },
          ]
        : []
  );

  const modelCount = rankedModelIds.length;
  const canRank = modelCount >= 2 && rankedSlices.length > 0;
  const sliceMeans = canRank ? weightedSliceMeans(rankedSlices, modelCount) : new Map();
  const { overall, bySuite } = canRank
    ? computeScores(rankedSlices, sliceMeans, modelCount)
    : { overall: undefined, bySuite: new Map<string, number[]>() };
  const ranks = overall ? computeRanks(overall) : undefined;
  const seed = options.seed ?? DEFAULT_SEED;
  const resampled = canRank
    ? bootstrap(rankedSlices, modelCount, options.bootstrapSamples, seed)
    : undefined;
  const runNoiseShares = canRank
    ? computeRunNoiseShares(rankedSlices, modelCount, options.bootstrapSamples, seed)
    : undefined;
  const tiers = overall && resampled ? assignTiers(overall, resampled.scores) : undefined;
  const runSummaries = summarizeRuns(rawObservations);
  const suiteIds = [...new Set(slices.map(({ suiteId }) => suiteId))].sort();
  const displayOnlySlices = findDisplayOnlySlices(slicesOut);
  const evaluatorGroups = groupEvaluators(slicesOut, displayOnlySlices);

  const models = modelIds.map((modelId): LeaderboardModel => {
    const model = rankedModelIds.indexOf(modelId);
    const isRanked = model !== -1;
    const scoreInterval = isRanked && resampled ? interval(resampled.scores[model]) : undefined;
    const rankInterval = isRanked && resampled ? interval(resampled.ranks[model]) : undefined;
    const { runs, partialRuns, scoreCount } = runSummaries.get(modelId) ?? {
      runs: 0,
      partialRuns: 0,
      scoreCount: 0,
    };
    const modelSliceMeans: LeaderboardSliceMean[] = slices.map(({ sliceId, values }, index) => ({
      sliceId,
      ...sliceMean(
        isRanked && !displayOnlySlices.has(sliceId)
          ? shared[index].rows.map((row) => row[model]).filter(Number.isFinite)
          : [...values.values()].flatMap((byModel) => {
              const value = byModel.get(modelId);
              return value === undefined ? [] : [value];
            })
      ),
    }));
    return {
      modelId,
      status: isRanked ? 'ranked' : 'provisional',
      tier: isRanked && tiers ? tiers[model] : null,
      score: isRanked && overall ? overall[model] : null,
      // Win rates are discrete, so resampled scores can all fall to one side of the exact one
      // (ties in the exact calculation rarely survive noise); the interval always contains it.
      scoreLower: scoreInterval && overall ? Math.min(scoreInterval[0], overall[model]) : null,
      scoreUpper: scoreInterval && overall ? Math.max(scoreInterval[1], overall[model]) : null,
      rank: isRanked && ranks ? ranks[model] : null,
      rankLower: rankInterval ? Math.round(rankInterval[0]) : null,
      rankUpper: rankInterval ? Math.round(rankInterval[1]) : null,
      runNoiseShare: isRanked && runNoiseShares ? runNoiseShares[model] : null,
      coverage: coverage.get(modelId) ?? 0,
      runs,
      partialRuns,
      scoreCount,
      suiteScores: suiteIds.map((suiteId) => {
        const suiteScores = bySuite.get(suiteId);
        const score = isRanked && suiteScores ? suiteScores[model] : NaN;
        return { suiteId, score: Number.isFinite(score) ? score : null };
      }),
      sliceMeans: modelSliceMeans,
      evaluatorScores: evaluatorScores(evaluatorGroups, modelSliceMeans),
      ...completionFields(completion, modelId),
    };
  });

  return {
    models: models.sort(compareModels),
    slices: slicesOut,
    evaluators: evaluatorGroups.map(({ evaluator }) => evaluator),
    headToHead: canRank ? buildHeadToHead(rankedSlices, sliceMeans, rankedModelIds) : [],
  };
};
