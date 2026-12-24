/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Direction } from '../schemas/common_attributes.gen';
import type { LeaderboardModel } from '../schemas/leaderboard/get_leaderboard_route.gen';
import type {
  LeaderboardObservation,
  LeaderboardOptions,
  LeaderboardSliceMetadata,
} from './leaderboard';
import {
  buildLeaderboard,
  buildLeaderboardSliceId,
  LEADERBOARD_COST_EVALUATOR,
} from './leaderboard';

const OPTIONS: LeaderboardOptions = {
  latestRunsPerExample: 3,
  minCoverage: 0.8,
  bootstrapSamples: 200,
};

interface RunSpec {
  modelId: string;
  suiteId?: string;
  datasetId?: string;
  evaluatorName?: string;
  exampleIds: string[];
  score: number | ((exampleId: string) => number);
  runs?: number;
  /** Timestamp of the first run; later runs are one second apart. */
  startedAt?: number;
}

const observe = ({
  modelId,
  suiteId = 'suite-a',
  datasetId = 'dataset-1',
  evaluatorName = 'correctness',
  exampleIds,
  score,
  runs = 1,
  startedAt = 0,
}: RunSpec): LeaderboardObservation[] =>
  Array.from({ length: runs }, (_, run) =>
    exampleIds.map((exampleId) => ({
      suiteId,
      datasetId,
      exampleId,
      evaluatorName,
      modelId,
      executionId: `${suiteId}-${modelId}-${startedAt}-${run}`,
      timestamp: startedAt + run * 1000,
      meanScore: typeof score === 'number' ? score : score(exampleId),
      scoreCount: 1,
    }))
  ).flat();

const examples = (count: number, prefix = 'ex') =>
  Array.from({ length: count }, (_, index) => `${prefix}-${index}`);

const metadataFor = (
  entries: Array<[string, string, string, Direction?]>
): Map<string, LeaderboardSliceMetadata> =>
  new Map(
    entries.map(([suiteId, datasetId, evaluatorName, direction]) => [
      buildLeaderboardSliceId(suiteId, datasetId, evaluatorName),
      { direction, judgeModels: [] },
    ])
  );

const byId = (models: LeaderboardModel[], modelId: string): LeaderboardModel => {
  const model = models.find((candidate) => candidate.modelId === modelId);
  if (!model) {
    throw new Error(`No model ${modelId}`);
  }
  return model;
};

describe('buildLeaderboard', () => {
  it('does not reward a model for being run more often', () => {
    const ids = examples(20);
    const observations = [
      ...observe({ modelId: 'sonnet', exampleIds: ids, score: 0.6, runs: 100 }),
      ...observe({ modelId: 'neon', exampleIds: ids, score: 0.7, runs: 20 }),
    ];

    const { models } = buildLeaderboard(observations, new Map(), OPTIONS);

    expect(models.map(({ modelId }) => modelId)).toEqual(['neon', 'sonnet']);
    expect(byId(models, 'neon')).toMatchObject({ rank: 1, score: 1, runs: 20 });
    expect(byId(models, 'sonnet')).toMatchObject({ rank: 2, score: 0, runs: 100 });
  });

  it('gives a frequently rerun dataset no more weight than a rarely run one', () => {
    const easy = examples(10, 'easy');
    const hard = examples(10, 'hard');
    const fullRuns = [
      ...observe({ modelId: 'a', datasetId: 'easy', exampleIds: easy, score: 0.9 }),
      ...observe({ modelId: 'a', datasetId: 'hard', exampleIds: hard, score: 0.2 }),
      ...observe({ modelId: 'b', datasetId: 'easy', exampleIds: easy, score: 0.8 }),
      ...observe({ modelId: 'b', datasetId: 'hard', exampleIds: hard, score: 0.4 }),
    ];
    // Engineers rerun only the easy dataset for model a, many times.
    const reruns = observe({
      modelId: 'a',
      datasetId: 'easy',
      exampleIds: easy,
      score: 0.9,
      runs: 30,
      startedAt: 10_000,
    });
    const options = { minCoverage: 0.8, bootstrapSamples: 50 };

    const without = buildLeaderboard(fullRuns, new Map(), options);
    const withReruns = buildLeaderboard([...fullRuns, ...reruns], new Map(), options);

    // b is better on average over the two datasets, however often `easy` ran for a.
    expect(byId(withReruns.models, 'a').evaluatorScores[0].mean).toBeCloseTo(0.55);
    expect(byId(withReruns.models, 'b').rank).toBe(1);
    expect(withReruns.models.map(({ modelId, score }) => [modelId, score])).toEqual(
      without.models.map(({ modelId, score }) => [modelId, score])
    );
    expect(byId(withReruns.models, 'a')).toMatchObject({ runs: 31, partialRuns: 30 });
  });

  it('averages only the latest runs of each example', () => {
    const ids = examples(10);
    const observations = [
      // Old runs from before a regression was fixed.
      ...observe({ modelId: 'a', exampleIds: ids, score: 0.1, runs: 10, startedAt: 0 }),
      ...observe({ modelId: 'a', exampleIds: ids, score: 0.9, runs: 3, startedAt: 100_000 }),
      ...observe({ modelId: 'b', exampleIds: ids, score: 0.5, runs: 3 }),
    ];

    const { models } = buildLeaderboard(observations, new Map(), OPTIONS);

    expect(byId(models, 'a').sliceMeans[0].mean).toBeCloseTo(0.9);
    expect(byId(models, 'a').rank).toBe(1);
  });

  it('counts a failed latest run instead of falling back to an older one that succeeded', () => {
    const ids = examples(4);
    const run = (modelId: string, startedAt: number, succeeded: boolean, score: number) => [
      ...observe({
        modelId,
        evaluatorName: 'execution_success',
        exampleIds: ids,
        score: succeeded ? 1 : 0,
        startedAt,
      }),
      ...observe({ modelId, exampleIds: ids, score, startedAt }),
    ];
    const observations = [
      ...run('a', 0, true, 0.9),
      ...run('a', 100_000, false, 0),
      ...run('b', 0, true, 0.2),
      ...run('b', 100_000, true, 0.5),
    ];

    const { models } = buildLeaderboard(observations, new Map(), {
      ...OPTIONS,
      latestRunsPerExample: 1,
    });
    const correctness = (modelId: string) =>
      byId(models, modelId).evaluatorScores.find(
        ({ evaluatorName }) => evaluatorName === 'correctness'
      )?.mean;

    expect(byId(models, 'a').completion).toEqual({ completed: 0, total: 4 });
    expect(correctness('a')).toBeNull();
    expect(byId(models, 'b').completion).toEqual({ completed: 4, total: 4 });
    expect(correctness('b')).toBe(0.5);
    expect(models[0].modelId).toBe('b');
  });

  it('keeps a measurement unranked when only older runs show it is not a 0-1 score', () => {
    const ids = examples(3);
    const toolCalls = { evaluatorName: 'tool_calls', exampleIds: ids };
    const { slices } = buildLeaderboard(
      [
        ...observe({ ...toolCalls, modelId: 'a', score: 7 }),
        ...observe({ ...toolCalls, modelId: 'a', score: 1, startedAt: 100_000 }),
        ...observe({ ...toolCalls, modelId: 'b', score: 1 }),
      ],
      new Map(),
      { ...OPTIONS, latestRunsPerExample: 1 }
    );

    expect(slices[0]).toMatchObject({ ranked: false, unrankedReason: 'unbounded' });
  });

  it('averages every run in the window when no latest-run limit is set', () => {
    const ids = examples(10);
    const observations = [
      ...observe({ modelId: 'a', exampleIds: ids, score: 0.1, runs: 1, startedAt: 0 }),
      ...observe({ modelId: 'a', exampleIds: ids, score: 0.9, runs: 3, startedAt: 100_000 }),
      ...observe({ modelId: 'b', exampleIds: ids, score: 0.5 }),
    ];

    const { models } = buildLeaderboard(observations, new Map(), {
      minCoverage: 0.8,
      bootstrapSamples: 50,
    });

    expect(byId(models, 'a').sliceMeans[0].mean).toBeCloseTo(0.7);
  });

  it('reports one score per evaluator, weighting each dataset equally', () => {
    const small = examples(2, 'small');
    const large = examples(20, 'large');
    const observations = [
      ...observe({ modelId: 'a', datasetId: 'small', exampleIds: small, score: 1 }),
      ...observe({ modelId: 'a', datasetId: 'large', exampleIds: large, score: 0 }),
      ...observe({ modelId: 'b', datasetId: 'small', exampleIds: small, score: 0.5 }),
      ...observe({ modelId: 'b', datasetId: 'large', exampleIds: large, score: 0.5 }),
    ];

    const { models, evaluators } = buildLeaderboard(observations, new Map(), OPTIONS);

    expect(evaluators).toEqual([
      {
        suiteId: 'suite-a',
        evaluatorName: 'correctness',
        direction: 'maximize',
        datasets: 2,
        ranked: true,
      },
    ]);
    expect(byId(models, 'a').evaluatorScores).toEqual([
      { suiteId: 'suite-a', evaluatorName: 'correctness', mean: 0.5, examples: 22 },
    ]);
  });

  describe('failed runs', () => {
    const ids = examples(3);
    const executionSuccess = (modelId: string, failed: string[]) =>
      observe({
        modelId,
        evaluatorName: 'execution_success',
        exampleIds: ids,
        score: (id) => (failed.includes(id) ? 0 : 1),
      });

    it('leaves failed runs out of quality scores and counts completion once', () => {
      const observations = [
        ...executionSuccess('a', ['ex-2']),
        ...observe({
          modelId: 'a',
          evaluatorName: 'goal_pass',
          exampleIds: ids,
          score: (id) => (id === 'ex-2' ? 0 : 0.8),
        }),
        ...executionSuccess('b', []),
        ...observe({ modelId: 'b', evaluatorName: 'goal_pass', exampleIds: ids, score: 0.6 }),
      ];

      const { models, evaluators, slices } = buildLeaderboard(observations, new Map(), OPTIONS);

      // a failed ex-2, but every model attempted all three, so all three stay shared.
      expect(
        slices.find(({ evaluatorName }) => evaluatorName === 'goal_pass')?.sharedExamples
      ).toBe(3);
      expect(evaluators.map(({ evaluatorName, ranked }) => [evaluatorName, ranked])).toEqual([
        ['Completed runs', true],
        ['goal_pass', true],
      ]);
      expect(byId(models, 'a')).toMatchObject({
        completion: { completed: 2, total: 3 },
        datasetCompletion: [{ suiteId: 'suite-a', datasetId: 'dataset-1', completed: 2, total: 3 }],
      });
      // The failed run's 0 is not averaged into goal_pass.
      const goalPass = byId(models, 'a').evaluatorScores.find(
        ({ evaluatorName }) => evaluatorName === 'goal_pass'
      );
      expect(goalPass).toMatchObject({ examples: 2 });
      expect(goalPass?.mean).toBeCloseTo(0.8);
      expect(byId(models, 'a').status).toBe('ranked');
      expect(byId(models, 'b').completion).toEqual({ completed: 3, total: 3 });
    });

    it('treats a run no evaluator could score as failed when the suite has no execution_success', () => {
      const observations = [
        ...observe({ modelId: 'a', exampleIds: ids, score: 0.7 }),
        ...observe({ modelId: 'b', exampleIds: ids.slice(0, 2), score: 0.9 }),
        {
          ...observe({ modelId: 'b', exampleIds: ['ex-2'], score: 0 })[0],
          meanScore: null,
          scoreCount: 0,
        },
      ];

      const { models } = buildLeaderboard(observations, new Map(), OPTIONS);

      expect(byId(models, 'b').completion).toEqual({ completed: 2, total: 3 });
      expect(byId(models, 'a').completion).toEqual({ completed: 3, total: 3 });
    });

    it('reports no completion for suites that record no failures', () => {
      const { models, evaluators } = buildLeaderboard(
        [
          ...observe({ modelId: 'a', exampleIds: ids, score: 0.7 }),
          ...observe({ modelId: 'b', exampleIds: ids, score: 0.5 }),
        ],
        new Map(),
        OPTIONS
      );

      expect(models[0].completion).toBeNull();
      expect(evaluators.map(({ evaluatorName }) => evaluatorName)).toEqual(['correctness']);
    });
  });

  it('ranks on the examples every ranked model ran and lists low coverage as provisional', () => {
    const ids = examples(10);
    const observations = [
      ...observe({ modelId: 'a', exampleIds: ids, score: (id) => (id === 'ex-9' ? 0 : 0.5) }),
      ...observe({ modelId: 'b', exampleIds: ids.slice(0, 9), score: 0.4 }),
      ...observe({ modelId: 'c', exampleIds: ids.slice(0, 3), score: 1 }),
    ];

    const { models, slices } = buildLeaderboard(observations, new Map(), OPTIONS);

    expect(slices[0].sharedExamples).toBe(9);
    // a scores 0.5 on the shared examples, so its 0 on ex-9 (which b skipped) does not count.
    expect(byId(models, 'a')).toMatchObject({ status: 'ranked', rank: 1 });
    expect(byId(models, 'a').sliceMeans[0]).toEqual({
      sliceId: slices[0].sliceId,
      mean: 0.5,
      examples: 9,
    });
    expect(byId(models, 'c')).toMatchObject({ status: 'provisional', score: null, rank: null });
    expect(byId(models, 'c').coverage).toBeCloseTo(0.3);
    expect(byId(models, 'c').sliceMeans[0]).toMatchObject({ mean: 1, examples: 3 });
    expect(models.map(({ modelId }) => modelId)).toEqual(['a', 'b', 'c']);
  });

  it('still reports every evaluator, on own examples, when all models are provisional', () => {
    const ids = examples(10);
    const { models, evaluators, slices } = buildLeaderboard(
      [
        ...observe({ modelId: 'a', exampleIds: ids.slice(0, 5), score: 0.9 }),
        ...observe({ modelId: 'b', exampleIds: ids.slice(5), score: 0.4 }),
      ],
      new Map(),
      OPTIONS
    );

    expect(models.map(({ status, score }) => [status, score])).toEqual([
      ['provisional', null],
      ['provisional', null],
    ]);
    expect(slices[0]).toMatchObject({ ranked: false, sharedExamples: 0 });
    expect(evaluators).toEqual([
      expect.objectContaining({
        evaluatorName: 'correctness',
        ranked: false,
        unrankedReason: 'no_shared_examples',
      }),
    ]);
    expect(byId(models, 'a').evaluatorScores[0]).toMatchObject({ examples: 5 });
    expect(byId(models, 'a').evaluatorScores[0].mean).toBeCloseTo(0.9);
    expect(byId(models, 'b').evaluatorScores[0].mean).toBeCloseTo(0.4);
  });

  it('shows own examples for ranked models that share none', () => {
    const ids = examples(10);
    const { models, evaluators, headToHead } = buildLeaderboard(
      [
        ...observe({ modelId: 'a', exampleIds: ids.slice(0, 5), score: 0.9 }),
        ...observe({ modelId: 'b', exampleIds: ids.slice(5), score: 0.4 }),
      ],
      new Map(),
      { ...OPTIONS, minCoverage: 0.5 }
    );

    expect(byId(models, 'a')).toMatchObject({ status: 'ranked', score: null });
    expect(evaluators).toHaveLength(1);
    expect(byId(models, 'a').evaluatorScores[0]).toMatchObject({ examples: 5 });
    expect(headToHead).toEqual([]);
  });

  it('respects minimize evaluators and leaves neutral and unbounded ones out of the score', () => {
    const ids = examples(5);
    const observations = [
      ...observe({ modelId: 'a', evaluatorName: 'hallucination', exampleIds: ids, score: 0.1 }),
      ...observe({ modelId: 'b', evaluatorName: 'hallucination', exampleIds: ids, score: 0.3 }),
      ...observe({ modelId: 'a', evaluatorName: 'latency', exampleIds: ids, score: 900 }),
      ...observe({ modelId: 'b', evaluatorName: 'latency', exampleIds: ids, score: 100 }),
      ...observe({ modelId: 'a', evaluatorName: 'tool_calls', exampleIds: ids, score: 0.2 }),
      ...observe({ modelId: 'b', evaluatorName: 'tool_calls', exampleIds: ids, score: 0.9 }),
    ];
    const metadata = metadataFor([
      ['suite-a', 'dataset-1', 'hallucination', 'minimize'],
      ['suite-a', 'dataset-1', 'latency', 'minimize'],
      ['suite-a', 'dataset-1', 'tool_calls', 'neutral'],
    ]);

    const { models, slices } = buildLeaderboard(observations, metadata, OPTIONS);

    expect(byId(models, 'a').score).toBe(1);
    expect(
      slices.map(({ evaluatorName, ranked, unrankedReason }) => [
        evaluatorName,
        ranked,
        unrankedReason,
      ])
    ).toEqual([
      ['hallucination', true, undefined],
      ['latency', false, 'unbounded'],
      ['tool_calls', false, 'neutral'],
    ]);
    // Unranked slices still report their means.
    expect(byId(models, 'b').sliceMeans[1]).toMatchObject({ mean: 100, examples: 5 });
    // ...and are reported per evaluator, flagged as not ranked.
    expect(models[0].evaluatorScores.map(({ evaluatorName }) => evaluatorName)).toEqual([
      'hallucination',
      'latency',
      'tool_calls',
    ]);
    expect(byId(models, 'b').evaluatorScores[1]).toMatchObject({
      evaluatorName: 'latency',
      mean: 100,
    });
  });

  describe('run-to-run noise', () => {
    const allRuns = { ...OPTIONS, latestRunsPerExample: undefined };
    const ids = examples(20);
    const width = (model: LeaderboardModel) => (model.scoreUpper ?? 0) - (model.scoreLower ?? 0);

    it('gives a model with one run a wider rank range than models with many runs', () => {
      // Every example scores alike, so only run noise can move the ranks. The ten-run models'
      // runs disagree (half high, half low), which sets how noisy one run is.
      const tenRuns = (modelId: string, high: number, low: number) => [
        ...observe({ modelId, exampleIds: ids, score: high, runs: 5 }),
        ...observe({ modelId, exampleIds: ids, score: low, runs: 5, startedAt: 100_000 }),
      ];
      const observations = [
        ...tenRuns('best', 1, 0.2),
        ...tenRuns('worst', 0.8, 0),
        ...observe({ modelId: 'single', exampleIds: ids, score: 0.5 }),
      ];

      const { models } = buildLeaderboard(observations, metadataFor([]), allRuns);
      const rankRange = (model: LeaderboardModel) =>
        (model.rankUpper ?? 0) - (model.rankLower ?? 0);

      expect(byId(models, 'single')).toMatchObject({ rankLower: 1, rankUpper: 3 });
      expect(rankRange(byId(models, 'single'))).toBeGreaterThan(rankRange(byId(models, 'best')));
      expect(width(byId(models, 'single'))).toBeGreaterThan(0);
    });

    it('never takes a single run as exact, even when no example ran twice', () => {
      // Every example scores the same, so resampling examples alone could not move the score.
      const observations = [
        ...observe({ modelId: 'a', exampleIds: ids, score: 0.7 }),
        ...observe({ modelId: 'b', exampleIds: ids, score: 0.6 }),
      ];

      const { models } = buildLeaderboard(observations, metadataFor([]), allRuns);

      expect(width(byId(models, 'a'))).toBeGreaterThan(0);
      expect(byId(models, 'a').runNoiseShare).toBe(1);
    });

    it('attributes the uncertainty to the examples when every run agrees', () => {
      const varied = (exampleId: string) => (Number(exampleId.split('-')[1]) % 2 === 0 ? 1 : 0);
      const observations = [
        ...observe({ modelId: 'a', exampleIds: ids, score: varied, runs: 5 }),
        ...observe({ modelId: 'b', exampleIds: ids, score: 0.5, runs: 5 }),
      ];

      const { models } = buildLeaderboard(observations, metadataFor([]), allRuns);

      expect(byId(models, 'a').runNoiseShare ?? 1).toBeLessThan(0.5);
    });
  });

  it('treats estimated cost as a measurement even when every value is below one dollar', () => {
    const ids = examples(5);
    const observations = [
      ...observe({ modelId: 'a', exampleIds: ids, score: 0.5 }),
      ...observe({ modelId: 'b', exampleIds: ids, score: 0.9 }),
      ...observe({
        modelId: 'a',
        evaluatorName: LEADERBOARD_COST_EVALUATOR,
        exampleIds: ids,
        score: 0.1,
      }),
      ...observe({
        modelId: 'b',
        evaluatorName: LEADERBOARD_COST_EVALUATOR,
        exampleIds: ids,
        score: 0.4,
      }),
    ];
    const metadata = metadataFor([
      ['suite-a', 'dataset-1', 'correctness', 'maximize'],
      ['suite-a', 'dataset-1', LEADERBOARD_COST_EVALUATOR, 'minimize'],
    ]);

    const { models, slices } = buildLeaderboard(observations, metadata, OPTIONS);

    expect(byId(models, 'b').score).toBe(1);
    expect(
      slices.find(({ evaluatorName }) => evaluatorName === LEADERBOARD_COST_EVALUATOR)
    ).toMatchObject({
      ranked: false,
      unrankedReason: 'unbounded',
    });
  });

  it('weights every suite equally in a combined leaderboard', () => {
    const ids = examples(5);
    const observations = [
      // suite-a has one evaluator, won by a.
      ...observe({ modelId: 'a', suiteId: 'suite-a', exampleIds: ids, score: 0.9 }),
      ...observe({ modelId: 'b', suiteId: 'suite-a', exampleIds: ids, score: 0.1 }),
      // suite-b has three evaluators, all won by b.
      ...['e1', 'e2', 'e3'].flatMap((evaluatorName) => [
        ...observe({
          modelId: 'a',
          suiteId: 'suite-b',
          evaluatorName,
          exampleIds: ids,
          score: 0.4,
        }),
        ...observe({
          modelId: 'b',
          suiteId: 'suite-b',
          evaluatorName,
          exampleIds: ids,
          score: 0.6,
        }),
      ]),
    ];

    const { models } = buildLeaderboard(observations, new Map(), OPTIONS);

    expect(byId(models, 'a').score).toBe(0.5);
    expect(byId(models, 'a').suiteScores).toEqual([
      { suiteId: 'suite-a', score: 1 },
      { suiteId: 'suite-b', score: 0 },
    ]);
  });

  it('reports overlapping rank intervals when models are statistically close', () => {
    const ids = examples(30);
    const noisy = (offset: number) => (id: string) => {
      const index = Number(id.split('-')[1]);
      return ((index * 7 + offset) % 10) / 10;
    };
    const observations = [
      ...observe({ modelId: 'a', exampleIds: ids, score: noisy(0) }),
      ...observe({ modelId: 'b', exampleIds: ids, score: noisy(1) }),
      ...observe({ modelId: 'clear-winner', exampleIds: ids, score: 1 }),
    ];

    const first = buildLeaderboard(observations, new Map(), OPTIONS);
    const second = buildLeaderboard(observations, new Map(), OPTIONS);

    expect(first).toEqual(second);
    expect(byId(first.models, 'clear-winner')).toMatchObject({
      rank: 1,
      rankLower: 1,
      rankUpper: 1,
      tier: 1,
    });
    // a and b cannot be told apart, so they share the tier below the winner.
    expect(byId(first.models, 'a').tier).toBe(2);
    expect(byId(first.models, 'b').tier).toBe(2);
    const a = byId(first.models, 'a');
    const b = byId(first.models, 'b');
    expect(a.rankLower).toBe(2);
    expect(a.rankUpper).toBe(3);
    expect(b.rankLower).toBe(2);
    expect(b.rankUpper).toBe(3);
    for (const model of first.models) {
      expect(model.scoreLower).toBeLessThanOrEqual(model.score ?? 0);
      expect(model.scoreUpper).toBeGreaterThanOrEqual(model.score ?? 0);
    }
  });

  it('reports head-to-head win rates over ranked slices', () => {
    const ids = examples(5);
    const observations = [
      ...observe({ modelId: 'a', evaluatorName: 'e1', exampleIds: ids, score: 0.9 }),
      ...observe({ modelId: 'b', evaluatorName: 'e1', exampleIds: ids, score: 0.1 }),
      ...observe({ modelId: 'a', evaluatorName: 'e2', exampleIds: ids, score: 0.5 }),
      ...observe({ modelId: 'b', evaluatorName: 'e2', exampleIds: ids, score: 0.5 }),
    ];

    const { headToHead } = buildLeaderboard(observations, new Map(), OPTIONS);

    expect(headToHead).toEqual([
      { modelId: 'a', opponentId: 'b', winRate: 0.75, evaluators: 2 },
      { modelId: 'b', opponentId: 'a', winRate: 0.25, evaluators: 2 },
    ]);
  });

  it('does not score a single ranked model', () => {
    const { models, headToHead } = buildLeaderboard(
      observe({ modelId: 'a', exampleIds: examples(5), score: 0.5 }),
      new Map(),
      OPTIONS
    );

    expect(models[0]).toMatchObject({
      status: 'ranked',
      tier: null,
      score: null,
      rank: null,
      coverage: 1,
    });
    expect(headToHead).toEqual([]);
  });
});
