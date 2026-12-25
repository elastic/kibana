/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mean } from '@elastic/statistics';

/** Synthetic evaluator scoring each run 1 when it completed and 0 when it failed. */
export const LEADERBOARD_COMPLETION_EVALUATOR = 'Completed runs';

/** Evaluator suites such as Nightshift use to record whether a run completed. */
const EXECUTION_SUCCESS_EVALUATOR = 'execution_success';

/** Scores of one model for one example and evaluator in one repetition of one run. */
export interface LeaderboardObservation {
  suiteId: string;
  datasetId: string;
  exampleId: string;
  evaluatorName: string;
  modelId: string;
  executionId: string;
  repetitionIndex?: number;
  timestamp: number;
  /** Null when the evaluator could not score the run, for example because the task failed. */
  meanScore: number | null;
  scoreCount: number;
}

/** An observation with a score, collapsed over the repetitions of its run. */
export type ScoredObservation = Omit<LeaderboardObservation, 'meanScore' | 'repetitionIndex'> & {
  meanScore: number;
};

export interface CompletionCount {
  completed: number;
  total: number;
}

export interface PreparedObservations {
  observations: ScoredObservation[];
  /** Per model, over the suites that record failures; absent for models with none. */
  byModel: Map<string, CompletionCount>;
  /** Per model, then per `suiteId|datasetId`. */
  byDataset: Map<string, Map<string, CompletionCount & { suiteId: string; datasetId: string }>>;
}

interface Run {
  suiteId: string;
  datasetId: string;
  modelId: string;
  observations: LeaderboardObservation[];
}

const getOrCreate = <K, V>(map: Map<K, V>, key: K, create: () => V): V => {
  const existing = map.get(key);
  if (existing !== undefined) {
    return existing;
  }
  const created = create();
  map.set(key, created);
  return created;
};

const runKey = ({
  suiteId,
  datasetId,
  exampleId,
  modelId,
  executionId,
  repetitionIndex = 0,
}: LeaderboardObservation) =>
  [suiteId, datasetId, exampleId, modelId, executionId, repetitionIndex].join('\0');

const hasScore = ({ meanScore }: LeaderboardObservation) => meanScore !== null;

/**
 * Keeps only each model's `latestRuns` most recent executions of every example, or everything
 * when unset. Executions are picked before failed runs are removed and for all evaluators at
 * once, so a failed latest run is not replaced by an older one that succeeded.
 */
export const selectLatestRuns = (
  observations: readonly LeaderboardObservation[],
  latestRuns: number | undefined
): readonly LeaderboardObservation[] => {
  if (latestRuns === undefined) {
    return observations;
  }
  const exampleKey = ({ suiteId, datasetId, exampleId, modelId }: LeaderboardObservation) =>
    [suiteId, datasetId, exampleId, modelId].join('\0');

  const executionsByExample = new Map<string, Map<string, number>>();
  for (const observation of observations) {
    const { executionId, timestamp } = observation;
    const executions = getOrCreate(executionsByExample, exampleKey(observation), () => new Map());
    executions.set(executionId, Math.max(executions.get(executionId) ?? -Infinity, timestamp));
  }

  const latestByExample = new Map(
    [...executionsByExample].map(([key, executions]) => [
      key,
      new Set(
        [...executions]
          .sort(([idA, a], [idB, b]) => b - a || idA.localeCompare(idB))
          .slice(0, latestRuns)
          .map(([executionId]) => executionId)
      ),
    ])
  );
  return observations.filter((observation) =>
    latestByExample.get(exampleKey(observation))?.has(observation.executionId)
  );
};

/**
 * Whether a run completed, from the observations of one example in one repetition of one run.
 * Suites recording `execution_success` say so explicitly; otherwise a run in which no evaluator
 * could score anything is taken to have failed.
 */
export const isRunCompleted = (observations: readonly LeaderboardObservation[]): boolean => {
  const executionSuccess = observations.find(
    ({ evaluatorName, meanScore }) =>
      evaluatorName === EXECUTION_SUCCESS_EVALUATOR && meanScore !== null
  )?.meanScore;
  if (executionSuccess !== undefined && executionSuccess !== null) {
    return executionSuccess > 0;
  }
  return observations.some(hasScore);
};

const count = (map: Map<string, CompletionCount>, key: string, completed: boolean) => {
  const entry = getOrCreate(map, key, () => ({ completed: 0, total: 0 }));
  entry.total += 1;
  entry.completed += completed ? 1 : 0;
};

/**
 * Splits runs into completed and failed. Failed runs are left out of every quality evaluator,
 * and for suites that record failures each run adds one `LEADERBOARD_COMPLETION_EVALUATOR`
 * score instead, so completion counts once in the ranking. Repetitions of a run are then
 * averaged into one observation per (run, example, evaluator).
 */
export const prepareObservations = (
  raw: readonly LeaderboardObservation[]
): PreparedObservations => {
  const runs = new Map<string, Run>();
  for (const observation of raw) {
    getOrCreate(runs, runKey(observation), () => ({
      suiteId: observation.suiteId,
      datasetId: observation.datasetId,
      modelId: observation.modelId,
      observations: [],
    })).observations.push(observation);
  }

  const completedRuns = new Map<Run, boolean>();
  const suitesWithFailures = new Set<string>();
  for (const run of runs.values()) {
    const completed = isRunCompleted(run.observations);
    completedRuns.set(run, completed);
    if (
      !completed ||
      run.observations.some(({ evaluatorName }) => evaluatorName === EXECUTION_SUCCESS_EVALUATOR)
    ) {
      suitesWithFailures.add(run.suiteId);
    }
  }

  const kept: Array<LeaderboardObservation & { meanScore: number }> = [];
  const byModel = new Map<string, CompletionCount>();
  const byDataset: PreparedObservations['byDataset'] = new Map();
  for (const [run, completed] of completedRuns) {
    if (completed) {
      for (const observation of run.observations) {
        if (
          observation.meanScore !== null &&
          observation.evaluatorName !== EXECUTION_SUCCESS_EVALUATOR
        ) {
          kept.push({ ...observation, meanScore: observation.meanScore });
        }
      }
    }
    if (!suitesWithFailures.has(run.suiteId)) {
      continue;
    }
    const [first] = run.observations;
    kept.push({
      ...first,
      evaluatorName: LEADERBOARD_COMPLETION_EVALUATOR,
      timestamp: Math.max(...run.observations.map(({ timestamp }) => timestamp)),
      meanScore: completed ? 1 : 0,
      scoreCount: 1,
    });
    count(byModel, run.modelId, completed);
    const datasets = getOrCreate(byDataset, run.modelId, () => new Map());
    const entry = getOrCreate(datasets, [run.suiteId, run.datasetId].join('|'), () => ({
      suiteId: run.suiteId,
      datasetId: run.datasetId,
      completed: 0,
      total: 0,
    }));
    entry.total += 1;
    entry.completed += completed ? 1 : 0;
  }

  const collapsed = new Map<string, Array<LeaderboardObservation & { meanScore: number }>>();
  for (const observation of kept) {
    const { suiteId, datasetId, exampleId, evaluatorName, modelId, executionId } = observation;
    const key = [suiteId, datasetId, exampleId, evaluatorName, modelId, executionId].join('\0');
    getOrCreate(collapsed, key, () => []).push(observation);
  }
  const observations = [...collapsed.values()].map((repetitions): ScoredObservation => {
    const { repetitionIndex, ...first } = repetitions[0];
    return {
      ...first,
      timestamp: Math.max(...repetitions.map(({ timestamp }) => timestamp)),
      meanScore: mean(repetitions.map(({ meanScore }) => meanScore)),
      scoreCount: repetitions.reduce((total, { scoreCount }) => total + scoreCount, 0),
    };
  });

  return { observations, byModel, byDataset };
};
