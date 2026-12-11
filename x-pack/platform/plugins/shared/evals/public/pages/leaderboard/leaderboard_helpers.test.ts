/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LeaderboardEvaluator, LeaderboardModel, LeaderboardSlice } from '@kbn/evals-common';
import {
  BY_SUITE,
  buildScorecardColumns,
  getCellIntensity,
  groupByTier,
  joinList,
} from './leaderboard_helpers';

const makeModel = (overrides: Partial<LeaderboardModel>): LeaderboardModel => ({
  modelId: 'model',
  status: 'ranked',
  tier: 1,
  score: 0.5,
  scoreLower: null,
  scoreUpper: null,
  rank: 1,
  rankLower: null,
  rankUpper: null,
  coverage: 1,
  runs: 1,
  partialRuns: 0,
  scoreCount: 1,
  suiteScores: [],
  sliceMeans: [],
  evaluatorScores: [],
  ...overrides,
});

const evaluators: LeaderboardEvaluator[] = [
  { suiteId: 'suite-a', evaluatorName: 'goal_pass', direction: 'maximize', datasets: 2 },
  { suiteId: 'suite-a', evaluatorName: 'hallucination', direction: 'minimize', datasets: 1 },
  { suiteId: 'suite-b', evaluatorName: 'goal_pass', direction: 'maximize', datasets: 1 },
];

const withScores = (modelId: string, goalPass: number, hallucination: number, status = 'ranked') =>
  makeModel({
    modelId,
    status: status as LeaderboardModel['status'],
    evaluatorScores: [
      { suiteId: 'suite-a', evaluatorName: 'goal_pass', mean: goalPass, examples: 10 },
      { suiteId: 'suite-a', evaluatorName: 'hallucination', mean: hallucination, examples: 10 },
    ],
  });

describe('joinList', () => {
  it('joins names with a final separator', () => {
    expect(joinList(['a'], ', ', ' and ')).toBe('a');
    expect(joinList(['a', 'b', 'c'], ', ', ' and ')).toBe('a, b and c');
  });
});

describe('groupByTier', () => {
  it('groups ranked models by tier and skips provisional ones', () => {
    const models = [
      makeModel({ modelId: 'a', tier: 1 }),
      makeModel({ modelId: 'b', tier: 2 }),
      makeModel({ modelId: 'c', tier: 1 }),
      makeModel({ modelId: 'd', status: 'provisional', tier: null }),
    ];
    expect(groupByTier(models)).toEqual([['a', 'c'], ['b']]);
  });
});

describe('buildScorecardColumns', () => {
  it('builds one column per suite', () => {
    const columns = buildScorecardColumns(BY_SUITE, evaluators);
    expect(columns.map(({ label }) => label)).toEqual(['suite-a', 'suite-b']);
  });

  it('builds one column per evaluator of the chosen suite', () => {
    const columns = buildScorecardColumns('suite-a', evaluators);
    expect(columns.map(({ label }) => label)).toEqual(['goal_pass', 'hallucination']);
    expect(columns[0].value(withScores('a', 0.8, 0.1))).toEqual({ value: 0.8, examples: 10 });
  });
});

describe('buildScorecardColumns with dataset grouping', () => {
  const slice = (datasetId: string, evaluatorName: string, ranked = true): LeaderboardSlice => ({
    sliceId: `suite-a|${datasetId}|${evaluatorName}`,
    suiteId: 'suite-a',
    datasetId,
    datasetName: datasetId,
    evaluatorName,
    direction: 'maximize',
    ranked,
    sharedExamples: 5,
    judgeModels: [],
  });
  const slices = [
    slice('orca', 'goal_pass'),
    slice('golden', 'goal_pass'),
    slice('golden', 'truthfulness'),
    slice('golden', 'latency', false),
  ];

  it('builds one column per ranked dataset and evaluator, headed once per dataset', () => {
    const columns = buildScorecardColumns('suite-a', evaluators, slices, true);

    expect(columns.map(({ label, group }) => [group, label])).toEqual([
      ['golden', 'goal_pass'],
      [undefined, 'truthfulness'],
      ['orca', 'goal_pass'],
    ]);
    const model = makeModel({
      sliceMeans: [{ sliceId: 'suite-a|orca|goal_pass', mean: 0.4, examples: 7 }],
    });
    expect(columns[2].value(model)).toEqual({ value: 0.4, examples: 7 });
  });

  it('puts the picked datasets first, in the order they were picked', () => {
    const columns = buildScorecardColumns('suite-a', evaluators, slices, true, ['orca']);

    expect(columns.map(({ label, group }) => [group, label])).toEqual([
      ['orca', 'goal_pass'],
      ['golden', 'goal_pass'],
      [undefined, 'truthfulness'],
    ]);
  });
});

describe('getCellIntensity', () => {
  const models = [
    withScores('a', 0.9, 0.3),
    withScores('b', 0.5, 0.1),
    withScores('c', 1, 0, 'provisional'),
  ];
  const [goalPass, hallucination] = buildScorecardColumns('suite-a', evaluators);

  it('shades the best ranked model darkest, ignoring provisional models', () => {
    expect(getCellIntensity(goalPass, models, models[0])).toBe(1);
    expect(getCellIntensity(goalPass, models, models[1])).toBe(0);
    expect(getCellIntensity(goalPass, models, models[2])).toBeUndefined();
  });

  it('treats the lowest value as best when lower is better', () => {
    expect(getCellIntensity(hallucination, models, models[1])).toBe(1);
    expect(getCellIntensity(hallucination, models, models[0])).toBe(0);
  });
});
