/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  AggregationsAggregationContainer,
  QueryDslQueryContainer,
} from '@elastic/elasticsearch/lib/api/types';
import type { Direction } from './schemas/common_attributes.gen';
import type { LeaderboardObservation, LeaderboardSliceMetadata } from './statistics/leaderboard';
import { buildLeaderboardSliceId } from './statistics/leaderboard';
import { buildSpaceFilter } from './query_builders';

export const LEADERBOARD_PAGE_SIZE = 10_000;
export const MAX_LEADERBOARD_SUITES = 50;
/** Upper bound on per-run buckets read for one leaderboard. */
export const MAX_LEADERBOARD_BUCKETS = 500_000;
export const MAX_LEADERBOARD_PIPELINES = 20;
const MAX_AVAILABLE_SUITES = 500;
const MAX_AVAILABLE_PIPELINES = 50;
const MAX_JUDGE_MODELS_PER_SLICE = 10;

export interface LeaderboardFilterOptions {
  suiteIds?: string[];
  /** Datasets to keep; every dataset when empty. */
  datasetIds?: string[];
  from: string;
  to: string;
  branch?: string;
  /** CI pipeline slugs to keep; every CI pipeline when empty. */
  pipelines?: string[];
  /** Also keep runs that recorded no CI build. */
  includeLocalRuns: boolean;
  judgeModelId?: string;
  spaceId: string;
}

const LOCAL_RUN_FILTER: QueryDslQueryContainer = {
  bool: { must_not: { exists: { field: 'metadata.ci.build_id' } } },
};

const buildRunSourceFilter = (
  pipelines: string[],
  includeLocalRuns: boolean
): QueryDslQueryContainer | undefined => {
  if (pipelines.length === 0) {
    return includeLocalRuns ? undefined : { exists: { field: 'metadata.ci.build_id' } };
  }
  const pipelineFilter = { terms: { 'metadata.ci.pipeline_slug': pipelines } };
  return includeLocalRuns
    ? { bool: { should: [pipelineFilter, LOCAL_RUN_FILTER], minimum_should_match: 1 } }
    : pipelineFilter;
};

export type CompositeAfterKey = Record<string, string | number | null>;

type CompositeBucket<TAggs> = { key: CompositeAfterKey } & TAggs;

interface CompositeResponse<TAggs> {
  buckets: Array<CompositeBucket<TAggs>>;
  afterKey?: CompositeAfterKey;
}

interface ObservationBucketAggs {
  avg_score?: { value: number | null };
  score_count?: { value: number };
  latest?: { value: number | null };
}

interface TermsBuckets {
  buckets?: Array<{ key: string }>;
}

interface SliceBucketAggs {
  dataset_name?: TermsBuckets;
  direction?: TermsBuckets;
  judge_models?: TermsBuckets;
}

/**
 * Builds the filter shared by every leaderboard query. Without `suiteIds` it matches
 * every suite, which feeds the suite picker.
 */
export const buildLeaderboardFilterQuery = ({
  suiteIds,
  datasetIds = [],
  from,
  to,
  branch,
  pipelines = [],
  includeLocalRuns,
  judgeModelId,
  spaceId,
}: LeaderboardFilterOptions): QueryDslQueryContainer => {
  const filter: QueryDslQueryContainer[] = [
    { range: { '@timestamp': { gte: from, lte: to } } },
    { exists: { field: 'metadata.execution_id' } },
    buildSpaceFilter(spaceId),
  ];
  if (suiteIds && suiteIds.length > 0) {
    filter.push({ terms: { 'metadata.suite_id': suiteIds } });
  }
  if (datasetIds.length > 0) {
    filter.push({ terms: { 'example.dataset.id': datasetIds } });
  }
  if (branch) {
    filter.push({ term: { 'metadata.git.branch': branch } });
  }
  const runSourceFilter = buildRunSourceFilter(pipelines, includeLocalRuns);
  if (runSourceFilter) {
    filter.push(runSourceFilter);
  }
  if (judgeModelId) {
    filter.push({
      bool: {
        should: [
          { term: { 'evaluator.model.id': judgeModelId } },
          { bool: { must_not: { exists: { field: 'evaluator.model.id' } } } },
        ],
        minimum_should_match: 1,
      },
    });
  }
  return { bool: { filter } };
};

/** One bucket per (suite, model, dataset, evaluator, example, run, repetition). */
export const buildLeaderboardObservationsAggregation = (
  afterKey?: CompositeAfterKey
): Record<string, AggregationsAggregationContainer> => ({
  observations: {
    composite: {
      size: LEADERBOARD_PAGE_SIZE,
      sources: [
        { suite_id: { terms: { field: 'metadata.suite_id' } } },
        { model_id: { terms: { field: 'task.model.id' } } },
        { dataset_id: { terms: { field: 'example.dataset.id' } } },
        { evaluator_name: { terms: { field: 'evaluator.name' } } },
        { example_id: { terms: { field: 'example.id' } } },
        { execution_id: { terms: { field: 'metadata.execution_id' } } },
        { repetition_index: { terms: { field: 'task.repetition_index', missing_bucket: true } } },
      ],
      ...(afterKey && { after: afterKey }),
    },
    aggs: {
      avg_score: { avg: { field: 'evaluator.score' } },
      score_count: { value_count: { field: 'evaluator.score' } },
      latest: { max: { field: '@timestamp' } },
    },
  },
});

/** One bucket per (suite, dataset, evaluator) with its name, direction and judges. */
export const buildLeaderboardSlicesAggregation = (
  afterKey?: CompositeAfterKey
): Record<string, AggregationsAggregationContainer> => ({
  slices: {
    composite: {
      size: LEADERBOARD_PAGE_SIZE,
      sources: [
        { suite_id: { terms: { field: 'metadata.suite_id' } } },
        { dataset_id: { terms: { field: 'example.dataset.id' } } },
        { evaluator_name: { terms: { field: 'evaluator.name' } } },
      ],
      ...(afterKey && { after: afterKey }),
    },
    aggs: {
      dataset_name: { terms: { field: 'example.dataset.name', size: 1 } },
      direction: { terms: { field: 'evaluator.direction', size: 1 } },
      judge_models: {
        terms: { field: 'evaluator.model.id', size: MAX_JUDGE_MODELS_PER_SLICE },
      },
    },
  },
});

/** The suites and CI pipelines that have scores, for the leaderboard pickers. */
export const buildFilterOptionsAggregation = (): Record<
  string,
  AggregationsAggregationContainer
> => ({
  suites: {
    terms: { field: 'metadata.suite_id', size: MAX_AVAILABLE_SUITES, order: { _key: 'asc' } },
  },
  pipelines: {
    terms: {
      field: 'metadata.ci.pipeline_slug',
      size: MAX_AVAILABLE_PIPELINES,
      order: { _key: 'asc' },
    },
  },
});

/** Upper bound on the runs and datasets the leaderboard examples link to. */
export const MAX_LEADERBOARD_EXAMPLE_EXECUTIONS = 1000;
const MAX_LEADERBOARD_EXAMPLE_DATASETS = 100;

/** The experiment of each execution and the name of each dataset, for the leaderboard examples. */
export const buildLeaderboardExampleLinksAggregation = (): Record<
  string,
  AggregationsAggregationContainer
> => ({
  executions: {
    terms: { field: 'metadata.execution_id', size: MAX_LEADERBOARD_EXAMPLE_EXECUTIONS },
    aggs: { experiment: { terms: { field: 'experiment_id', size: 1 } } },
  },
  datasets: {
    terms: { field: 'example.dataset.id', size: MAX_LEADERBOARD_EXAMPLE_DATASETS },
    aggs: { name: { terms: { field: 'example.dataset.name', size: 1 } } },
  },
});

interface NamedTermsBuckets {
  buckets?: Array<{ key: string } & Record<string, TermsBuckets | undefined>>;
}

export const parseLeaderboardExampleLinks = (
  aggregations: Record<string, unknown> | undefined
): { experiments: Map<string, string>; datasetNames: Map<string, string> } => {
  const firstSubKey = (name: string, subAggregation: string) =>
    new Map(
      ((aggregations?.[name] as NamedTermsBuckets | undefined)?.buckets ?? []).flatMap((bucket) => {
        const value = bucket[subAggregation]?.buckets?.[0]?.key;
        return value === undefined ? [] : [[bucket.key, value] as const];
      })
    );
  return {
    experiments: firstSubKey('executions', 'experiment'),
    datasetNames: firstSubKey('datasets', 'name'),
  };
};

const readComposite = <TAggs>(
  aggregations: Record<string, unknown> | undefined,
  name: string
): CompositeResponse<TAggs> => {
  const composite = aggregations?.[name] as
    | { buckets?: Array<CompositeBucket<TAggs>>; after_key?: CompositeAfterKey }
    | undefined;
  return { buckets: composite?.buckets ?? [], afterKey: composite?.after_key };
};

const keyString = (key: CompositeAfterKey, field: string): string => String(key[field] ?? '');

export const parseLeaderboardObservations = (
  aggregations: Record<string, unknown> | undefined
): {
  observations: LeaderboardObservation[];
  afterKey?: CompositeAfterKey;
  bucketCount: number;
} => {
  const { buckets, afterKey } = readComposite<ObservationBucketAggs>(aggregations, 'observations');
  // Buckets without a score are kept: a run whose evaluators could score nothing has failed.
  const observations = buckets.map((bucket): LeaderboardObservation => {
    const { key } = bucket;
    const scoreCount = bucket.score_count?.value ?? 0;
    return {
      suiteId: keyString(key, 'suite_id'),
      modelId: keyString(key, 'model_id'),
      datasetId: keyString(key, 'dataset_id'),
      evaluatorName: keyString(key, 'evaluator_name'),
      exampleId: keyString(key, 'example_id'),
      executionId: keyString(key, 'execution_id'),
      repetitionIndex: Number(key.repetition_index ?? 0),
      timestamp: bucket.latest?.value ?? 0,
      meanScore: scoreCount > 0 ? (bucket.avg_score?.value ?? null) : null,
      scoreCount,
    };
  });
  return { observations, afterKey, bucketCount: buckets.length };
};

const DIRECTIONS: readonly Direction[] = ['maximize', 'minimize', 'neutral'];

const toDirection = (value: string | undefined): Direction | undefined =>
  DIRECTIONS.find((direction) => direction === value);

export const parseLeaderboardSlices = (
  aggregations: Record<string, unknown> | undefined
): { slices: Map<string, LeaderboardSliceMetadata>; afterKey?: CompositeAfterKey } => {
  const { buckets, afterKey } = readComposite<SliceBucketAggs>(aggregations, 'slices');
  const slices = new Map(
    buckets.map(
      ({
        key,
        dataset_name: datasetName,
        direction,
        judge_models: judgeModels,
      }): [string, LeaderboardSliceMetadata] => [
        buildLeaderboardSliceId(
          keyString(key, 'suite_id'),
          keyString(key, 'dataset_id'),
          keyString(key, 'evaluator_name')
        ),
        {
          datasetName: datasetName?.buckets?.[0]?.key,
          direction: toDirection(direction?.buckets?.[0]?.key),
          judgeModels: (judgeModels?.buckets ?? []).map((bucket) => bucket.key),
        },
      ]
    )
  );
  return { slices, afterKey };
};

export const parseFilterOptions = (
  aggregations: Record<string, unknown> | undefined
): { suites: string[]; pipelines: string[] } => {
  const keys = (name: string) =>
    ((aggregations?.[name] as TermsBuckets | undefined)?.buckets ?? []).map(({ key }) => key);
  return { suites: keys('suites'), pipelines: keys('pipelines') };
};
