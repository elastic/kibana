/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  LEADERBOARD_COST_EVALUATOR,
  type LeaderboardEvaluator,
  type LeaderboardModel,
  type LeaderboardSlice,
} from '@kbn/evals-common';
import {
  BY_SUITE,
  buildScorecardSections,
  formatInterval,
  getRunsHint,
  formatScorecardValue,
  getCostFrontier,
  getCostQualityPoints,
  getCellIntensity,
  getColumnWinRates,
  getCompletion,
  groupByTier,
  hasMissingExamples,
  joinList,
  type ScorecardView,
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
  runNoiseShare: null,
  coverage: 1,
  runs: 1,
  partialRuns: 0,
  scoreCount: 1,
  suiteScores: [],
  sliceMeans: [],
  evaluatorScores: [],
  completion: null,
  datasetCompletion: [],
  ...overrides,
});

const evaluators: LeaderboardEvaluator[] = [
  {
    suiteId: 'suite-a',
    evaluatorName: 'goal_pass',
    direction: 'maximize',
    datasets: 2,
    ranked: true,
  },
  {
    suiteId: 'suite-a',
    evaluatorName: 'hallucination',
    direction: 'minimize',
    datasets: 1,
    ranked: true,
  },
  {
    suiteId: 'suite-a',
    evaluatorName: 'latency',
    direction: 'minimize',
    datasets: 1,
    ranked: false,
  },
  {
    suiteId: 'suite-b',
    evaluatorName: 'goal_pass',
    direction: 'maximize',
    datasets: 1,
    ranked: true,
  },
];

const slice = (datasetId: string, evaluatorName: string, ranked = true): LeaderboardSlice => ({
  sliceId: `suite-a|${datasetId}|${evaluatorName}`,
  suiteId: 'suite-a',
  datasetId,
  datasetName: datasetId,
  evaluatorName,
  direction: ranked ? 'maximize' : 'minimize',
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

const sections = (
  breakdown: string,
  options: Partial<{ view: ScorecardView; groupByDataset: boolean; datasetOrder: string[] }> = {}
) =>
  buildScorecardSections({
    breakdown,
    evaluators,
    slices,
    view: 'quality',
    groupByDataset: false,
    datasetOrder: [],
    ...options,
  });

const withScores = (modelId: string, goalPass: number, hallucination: number, status = 'ranked') =>
  makeModel({
    modelId,
    status: status as LeaderboardModel['status'],
    evaluatorScores: [
      { suiteId: 'suite-a', evaluatorName: 'goal_pass', mean: goalPass, examples: 10 },
      { suiteId: 'suite-a', evaluatorName: 'hallucination', mean: hallucination, examples: 10 },
    ],
  });

describe('score intervals', () => {
  it('formats the 95% interval, and nothing for models without one', () => {
    expect(formatInterval(makeModel({ scoreLower: 0.654, scoreUpper: 0.791 }))).toBe('65–79%');
    expect(formatInterval(makeModel({}))).toBeNull();
  });

  it('suggests more runs only when run noise is most of the uncertainty', () => {
    expect(getRunsHint(makeModel({ runNoiseShare: 0.7 }))).toBe('more_runs');
    expect(getRunsHint(makeModel({ runNoiseShare: 0.2 }))).toBe('more_examples');
    expect(getRunsHint(makeModel({}))).toBeNull();
  });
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

describe('buildScorecardSections', () => {
  const labels = (built: ReturnType<typeof sections>) =>
    built.map(({ title, columns }) => [title, columns.map(({ label }) => label)]);

  it('builds one column per suite', () => {
    expect(labels(sections(BY_SUITE))).toEqual([[undefined, ['suite-a', 'suite-b']]]);
  });

  it('splits a suite’s evaluators into quality and efficiency views', () => {
    expect(labels(sections('suite-a'))).toEqual([[undefined, ['goal_pass', 'hallucination']]]);
    expect(labels(sections('suite-a', { view: 'efficiency' }))).toEqual([[undefined, ['latency']]]);
    const [goalPass] = sections('suite-a')[0].columns;
    expect(goalPass.value(withScores('a', 0.8, 0.1))).toEqual({ value: 0.8, examples: 10 });
  });

  it('gives one section per dataset, picked datasets first', () => {
    expect(labels(sections('suite-a', { groupByDataset: true }))).toEqual([
      ['golden', ['goal_pass', 'truthfulness']],
      ['orca', ['goal_pass']],
    ]);
    expect(labels(sections('suite-a', { groupByDataset: true, datasetOrder: ['orca'] }))).toEqual([
      ['orca', ['goal_pass']],
      ['golden', ['goal_pass', 'truthfulness']],
    ]);
    const model = makeModel({
      sliceMeans: [{ sliceId: 'suite-a|orca|goal_pass', mean: 0.4, examples: 7 }],
    });
    const [orca] = sections('suite-a', { groupByDataset: true, datasetOrder: ['orca'] });
    expect(orca.columns[0].value(model)).toEqual({ value: 0.4, examples: 7 });
  });
});

describe('evaluators no ranked model shares examples on', () => {
  const unshared = { ranked: false, unrankedReason: 'no_shared_examples' } as const;
  const build = (breakdown: string, groupByDataset = false) =>
    buildScorecardSections({
      breakdown,
      evaluators: evaluators.map((evaluator) =>
        evaluator.ranked ? { ...evaluator, ...unshared } : evaluator
      ),
      slices: slices.map((original) => ({
        ...original,
        ...(original.ranked && unshared),
        sharedExamples: 0,
      })),
      view: 'quality',
      groupByDataset,
      datasetOrder: [],
    });

  it('keeps them in the quality view as percentages, by suite, evaluator and dataset', () => {
    expect(build(BY_SUITE)[0].columns.map(({ label }) => label)).toEqual(['suite-a', 'suite-b']);
    const [{ columns }] = build('suite-a');
    expect(columns.map(({ label, format }) => [label, format])).toEqual([
      ['goal_pass', 'percent'],
      ['hallucination', 'percent'],
    ]);
    expect(build('suite-a', true).map(({ title }) => title)).toEqual(['golden', 'orca']);
  });

  it('does not compare models on them, since each has its own examples', () => {
    const [{ columns }] = build('suite-a');
    const models = [withScores('a', 0.9, 0.3), withScores('b', 0.5, 0.1)];
    expect(getCellIntensity(columns[0], models, models[0])).toBeUndefined();
    expect(getColumnWinRates(columns, models).get('a')).toBeNull();
  });
});

describe('getCompletion', () => {
  const model = makeModel({
    completion: { completed: 14, total: 20 },
    datasetCompletion: [
      { suiteId: 'suite-a', datasetId: 'golden', completed: 5, total: 5 },
      { suiteId: 'suite-a', datasetId: 'orca', completed: 3, total: 5 },
      { suiteId: 'suite-b', datasetId: 'golden', completed: 6, total: 10 },
    ],
  });

  it('counts only the runs of the suite and dataset shown', () => {
    const [bySuite] = sections(BY_SUITE);
    const [suiteA] = sections('suite-a');
    const [golden] = sections('suite-a', { groupByDataset: true });
    expect(getCompletion(model, bySuite)).toEqual({ completed: 14, total: 20 });
    expect(getCompletion(model, suiteA)).toEqual({ completed: 8, total: 10 });
    expect(getCompletion(model, golden)).toEqual({ completed: 5, total: 5 });
    expect(getCompletion(model, { suiteId: 'suite-c' })).toBeNull();
  });
});

describe('formatScorecardValue', () => {
  it('shows quality scores as percentages and measurements as compact numbers', () => {
    const [quality] = sections('suite-a')[0].columns;
    const [efficiency] = sections('suite-a', { view: 'efficiency' })[0].columns;
    expect(formatScorecardValue(quality, 0.634)).toBe('63%');
    expect(formatScorecardValue(efficiency, 15353.4)).toBe('15.4K');
    expect(formatScorecardValue(efficiency, null)).toBe('—');
  });
});

describe('getColumnWinRates', () => {
  it('scores how often each ranked model beats the others, lower being better where it should', () => {
    const latencyModel = (modelId: string, latency: number, status = 'ranked') =>
      makeModel({
        modelId,
        status: status as LeaderboardModel['status'],
        evaluatorScores: [
          { suiteId: 'suite-a', evaluatorName: 'latency', mean: latency, examples: 10 },
        ],
      });
    const models = [
      latencyModel('fast', 100),
      latencyModel('slow', 900),
      latencyModel('middle', 400),
      latencyModel('unranked', 1, 'provisional'),
    ];
    const columns = sections('suite-a', { view: 'efficiency' })[0].columns;

    const rates = getColumnWinRates(columns, models);

    expect(rates.get('fast')).toBe(1);
    expect(rates.get('middle')).toBe(0.5);
    expect(rates.get('slow')).toBe(0);
    expect(rates.get('unranked')).toBeNull();
  });
});

describe('cost', () => {
  const costEvaluator: LeaderboardEvaluator = {
    suiteId: 'suite-a',
    evaluatorName: LEADERBOARD_COST_EVALUATOR,
    direction: 'minimize',
    datasets: 1,
    ranked: false,
  };
  const costSections = () =>
    buildScorecardSections({
      breakdown: 'suite-a',
      evaluators: [...evaluators, costEvaluator],
      slices,
      view: 'efficiency',
      groupByDataset: false,
      datasetOrder: [],
    });
  const withCost = (
    modelId: string,
    cost: number | null,
    quality: number,
    status: LeaderboardModel['status'] = 'ranked'
  ) =>
    makeModel({
      modelId,
      status,
      suiteScores: [{ suiteId: 'suite-a', score: quality }],
      evaluatorScores: [
        { suiteId: 'suite-a', evaluatorName: LEADERBOARD_COST_EVALUATOR, mean: cost, examples: 5 },
      ],
    });

  it('shows the cost column in dollars', () => {
    const costColumn = costSections()[0].columns.find(
      ({ label }) => label === LEADERBOARD_COST_EVALUATOR
    );
    expect(costColumn?.format).toBe('usd');
    expect(costColumn && formatScorecardValue(costColumn, 0.0423)).toBe('$0.0423');
    expect(costColumn && formatScorecardValue(costColumn, 1.5)).toBe('$1.50');
  });

  it('plots ranked models with a cost against their suite quality', () => {
    const models = [
      withCost('cheap', 0.1, 0.6),
      withCost('unpriced', null, 0.9),
      withCost('provisional', 0.05, 0.99, 'provisional'),
    ];
    expect(getCostQualityPoints(models, costSections()[0].columns, 'suite-a')).toEqual([
      { modelId: 'cheap', cost: 0.1, quality: 0.6 },
    ]);
    expect(getCostQualityPoints(models, sections('suite-a')[0].columns, 'suite-a')).toEqual([]);
  });

  it('keeps on the frontier only the models nothing beats on both quality and cost', () => {
    const points = [
      { modelId: 'premium', cost: 1, quality: 0.9 },
      { modelId: 'budget', cost: 0.1, quality: 0.5 },
      { modelId: 'dominated', cost: 0.8, quality: 0.4 },
      { modelId: 'balanced', cost: 0.3, quality: 0.8 },
    ];
    expect(getCostFrontier(points).map(({ modelId }) => modelId)).toEqual([
      'budget',
      'balanced',
      'premium',
    ]);
  });
});

describe('hasMissingExamples', () => {
  const model = (goldenExamples: number, status: LeaderboardModel['status'] = 'ranked') =>
    makeModel({
      status,
      sliceMeans: [
        { sliceId: 'suite-a|golden|goal_pass', mean: 0.8, examples: goldenExamples },
        { sliceId: 'suite-a|orca|goal_pass', mean: 0.6, examples: 5 },
      ],
      evaluatorScores: [
        { suiteId: 'suite-a', evaluatorName: 'goal_pass', mean: 0.7, examples: goldenExamples + 5 },
      ],
    });
  const [golden, orca] = sections('suite-a', { groupByDataset: true });
  const [goalPass] = sections('suite-a')[0].columns;

  it('flags only the dataset with examples that failed in every run', () => {
    expect(hasMissingExamples(model(2), golden.columns[0])).toBe(true);
    expect(hasMissingExamples(model(2), orca.columns[0])).toBe(false);
  });

  it('flags an evaluator column when it covers fewer examples than its datasets share', () => {
    expect(goalPass.sharedExamples).toBe(10);
    expect(hasMissingExamples(model(2), goalPass)).toBe(true);
  });

  it('does not flag a model whose failed runs still left a score for every example', () => {
    expect(hasMissingExamples(model(5), golden.columns[0])).toBe(false);
    expect(hasMissingExamples(model(5), goalPass)).toBe(false);
  });

  it('does not flag provisional models or suite columns', () => {
    expect(hasMissingExamples(model(2, 'provisional'), golden.columns[0])).toBe(false);
    expect(hasMissingExamples(model(2), sections(BY_SUITE)[0].columns[0])).toBe(false);
  });
});

describe('getCellIntensity', () => {
  const models = [
    withScores('a', 0.9, 0.3),
    withScores('b', 0.5, 0.1),
    withScores('c', 1, 0, 'provisional'),
  ];
  const [goalPass, hallucination] = buildScorecardSections({
    breakdown: 'suite-a',
    evaluators,
    slices: [...slices, slice('golden', 'hallucination')],
    view: 'quality',
    groupByDataset: false,
    datasetOrder: [],
  })[0].columns;

  it('shades the best ranked model darkest, ignoring provisional models', () => {
    expect(getCellIntensity(goalPass, models, models[0])).toBe(1);
    expect(getCellIntensity(goalPass, models, models[1])).toBe(0);
    expect(getCellIntensity(goalPass, models, models[2])).toBeUndefined();
  });

  it('treats the lowest value as best when lower is better', () => {
    expect(getCellIntensity(hallucination, models, models[1])).toBe(1);
    expect(getCellIntensity(hallucination, models, models[0])).toBe(0);
  });

  it('does not shade neutral evaluators', () => {
    expect(
      getCellIntensity({ ...goalPass, direction: 'neutral' }, models, models[0])
    ).toBeUndefined();
  });
});
