/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LeaderboardObservation } from './completion';
import { buildLeaderboardExamples } from './leaderboard_examples';

const observation = (
  overrides: Partial<LeaderboardObservation> & Pick<LeaderboardObservation, 'exampleId'>
): LeaderboardObservation => ({
  suiteId: 'suite-a',
  datasetId: 'golden',
  evaluatorName: 'goal_pass',
  modelId: 'model-a',
  executionId: 'run-1',
  repetitionIndex: 0,
  timestamp: 1,
  meanScore: 1,
  scoreCount: 1,
  ...overrides,
});

const links = {
  experiments: new Map([
    ['run-1', 'experiment-1'],
    ['run-2', 'experiment-2'],
  ]),
  datasetNames: new Map([['golden', 'Golden set']]),
};

describe('buildLeaderboardExamples', () => {
  it('averages repetitions of a run first, then runs, over completed runs only', () => {
    const examples = buildLeaderboardExamples(
      [
        observation({ exampleId: 'ex-1', repetitionIndex: 0, meanScore: 1 }),
        observation({ exampleId: 'ex-1', repetitionIndex: 1, meanScore: 0 }),
        observation({ exampleId: 'ex-1', executionId: 'run-2', timestamp: 2, meanScore: 1 }),
      ],
      links
    );

    expect(examples).toEqual([
      {
        datasetId: 'golden',
        datasetName: 'Golden set',
        exampleId: 'ex-1',
        runs: 3,
        failedRuns: 0,
        scores: [{ evaluatorName: 'goal_pass', mean: 0.75 }],
        latestExperimentId: 'experiment-2',
        latestExecutionId: 'run-2',
      },
    ]);
  });

  it('uses only the latest runs when limited, as the leaderboard does', () => {
    const observations = [
      observation({ exampleId: 'ex-1', meanScore: 0.1 }),
      observation({ exampleId: 'ex-1', executionId: 'run-2', timestamp: 2, meanScore: 0.9 }),
      observation({ exampleId: 'ex-2', meanScore: 0.8 }),
      observation({ exampleId: 'ex-2', executionId: 'run-2', timestamp: 2, meanScore: null }),
    ];

    const examples = buildLeaderboardExamples(observations, { ...links, latestRunsPerExample: 1 });

    expect(examples).toEqual([
      expect.objectContaining({ exampleId: 'ex-2', runs: 1, failedRuns: 1, scores: [] }),
      expect.objectContaining({
        exampleId: 'ex-1',
        runs: 1,
        failedRuns: 0,
        scores: [{ evaluatorName: 'goal_pass', mean: 0.9 }],
      }),
    ]);
  });

  it('counts failed runs, leaves them out of the scores and lists those examples first', () => {
    const examples = buildLeaderboardExamples(
      [
        observation({ exampleId: 'ex-ok', meanScore: 0.5 }),
        observation({ exampleId: 'ex-failing', evaluatorName: 'execution_success', meanScore: 0 }),
        observation({ exampleId: 'ex-failing', meanScore: 0.2 }),
        observation({ exampleId: 'ex-failing', executionId: 'run-2', meanScore: 0.9 }),
      ],
      links
    );

    expect(
      examples.map(({ exampleId, runs, failedRuns }) => [exampleId, runs, failedRuns])
    ).toEqual([
      ['ex-failing', 2, 1],
      ['ex-ok', 1, 0],
    ]);
    expect(examples[0].scores).toEqual([{ evaluatorName: 'goal_pass', mean: 0.9 }]);
  });

  it('treats a run no evaluator could score as failed, and falls back to ids without links', () => {
    const [example] = buildLeaderboardExamples(
      [
        observation({
          exampleId: 'ex-1',
          datasetId: 'other',
          executionId: 'run-9',
          meanScore: null,
        }),
      ],
      links
    );

    expect(example).toMatchObject({
      datasetName: 'other',
      failedRuns: 1,
      scores: [],
      latestExperimentId: 'run-9',
    });
  });
});
