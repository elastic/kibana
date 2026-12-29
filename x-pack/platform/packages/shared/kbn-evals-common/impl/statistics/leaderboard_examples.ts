/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mean } from '@elastic/statistics';
import type { LeaderboardExample } from '../schemas/leaderboard/get_leaderboard_examples_route.gen';
import { isRunCompleted, selectLatestRuns, type LeaderboardObservation } from './completion';

/** Where a run's scores can be opened: the experiment an execution belongs to. */
export type ExperimentByExecution = ReadonlyMap<string, string>;

interface ExampleRuns {
  datasetId: string;
  exampleId: string;
  runs: Map<string, LeaderboardObservation[]>;
}

const runKey = ({ executionId, repetitionIndex = 0 }: LeaderboardObservation) =>
  `${executionId}\0${repetitionIndex}`;

const latestOf = (observations: LeaderboardObservation[]) =>
  observations.reduce((latest, observation) =>
    observation.timestamp > latest.timestamp ? observation : latest
  );

/**
 * One model's examples on one suite: per example, its completed and failed runs, each
 * evaluator's average over the completed runs (repetitions of a run averaged first, as in the
 * leaderboard), and its latest run. Failed examples come first, then by dataset and example.
 * `latestRunsPerExample` keeps the same runs as the leaderboard does with that limit.
 */
export const buildLeaderboardExamples = (
  observations: readonly LeaderboardObservation[],
  {
    experiments,
    datasetNames,
    latestRunsPerExample,
  }: {
    experiments: ExperimentByExecution;
    datasetNames: ReadonlyMap<string, string>;
    latestRunsPerExample?: number;
  }
): LeaderboardExample[] => {
  const examples = new Map<string, ExampleRuns>();
  for (const observation of selectLatestRuns(observations, latestRunsPerExample)) {
    const { datasetId, exampleId } = observation;
    const key = `${datasetId}\0${exampleId}`;
    const example = examples.get(key) ?? { datasetId, exampleId, runs: new Map() };
    examples.set(key, example);
    const runObservations = example.runs.get(runKey(observation)) ?? [];
    example.runs.set(runKey(observation), [...runObservations, observation]);
  }

  return [...examples.values()]
    .map(({ datasetId, exampleId, runs }): LeaderboardExample => {
      const completedRuns = [...runs.values()].filter(isRunCompleted);
      const byEvaluatorAndExecution = new Map<string, Map<string, number[]>>();
      for (const run of completedRuns) {
        for (const { evaluatorName, executionId, meanScore } of run) {
          if (meanScore === null) {
            continue;
          }
          const byExecution = byEvaluatorAndExecution.get(evaluatorName) ?? new Map();
          byEvaluatorAndExecution.set(evaluatorName, byExecution);
          byExecution.set(executionId, [...(byExecution.get(executionId) ?? []), meanScore]);
        }
      }
      const latest = latestOf([...runs.values()].flat());
      return {
        datasetId,
        datasetName: datasetNames.get(datasetId) ?? datasetId,
        exampleId,
        runs: runs.size,
        failedRuns: runs.size - completedRuns.length,
        scores: [...byEvaluatorAndExecution]
          .map(([evaluatorName, byExecution]) => ({
            evaluatorName,
            mean: mean([...byExecution.values()].map((repetitions) => mean(repetitions))),
          }))
          .sort((a, b) => a.evaluatorName.localeCompare(b.evaluatorName)),
        latestExperimentId: experiments.get(latest.executionId) ?? latest.executionId,
        latestExecutionId: latest.executionId,
      };
    })
    .sort(
      (a, b) =>
        b.failedRuns / b.runs - a.failedRuns / a.runs ||
        a.datasetName.localeCompare(b.datasetName) ||
        a.exampleId.localeCompare(b.exampleId)
    );
};
