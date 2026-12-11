/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  buildExperimentFilterQuery,
  buildSpaceFilter,
  buildStatsAggregation,
  parseStatsAggregationResponse,
} from '@kbn/evals-common';
import type { CiRunBaseline } from '../../common/ci_runs/explain';
import type { EvaluationScoreService } from '../storage/scores/evaluation_score_service';

export interface EvaluatorScore {
  evaluator: string;
  mean: number;
  count: number;
}

export interface ExecutionScores {
  executionId: string;
  scores: EvaluatorScore[];
}

type ScoreSearch = Pick<EvaluationScoreService, 'search'>;

/** Mean per evaluator across datasets, weighted by each dataset's score count. */
export const toEvaluatorScores = (
  stats: Array<{ evaluator_name: string; stats: { mean: number; count: number } }>
): EvaluatorScore[] => {
  const totals = new Map<string, { sum: number; count: number }>();
  for (const {
    evaluator_name: evaluator,
    stats: { mean, count },
  } of stats) {
    const total = totals.get(evaluator) ?? { sum: 0, count: 0 };
    totals.set(evaluator, { sum: total.sum + mean * count, count: total.count + count });
  }
  return Array.from(totals.entries())
    .filter(([, { count }]) => count > 0)
    .map(([evaluator, { sum, count }]) => ({ evaluator, mean: sum / count, count }))
    .sort((a, b) => a.evaluator.localeCompare(b.evaluator));
};

/** Per-evaluator scores of one execution (a suite run against one model). */
export const getExecutionScores = async (
  scoreService: ScoreSearch,
  { executionId, spaceId }: { executionId: string; spaceId: string }
): Promise<EvaluatorScore[]> => {
  const response = await scoreService.search({
    size: 0,
    query: buildExperimentFilterQuery(executionId, {
      filterField: 'metadata.execution_id',
      spaceId,
    }),
    aggs: buildStatsAggregation(),
  });
  return toEvaluatorScores(
    parseStatsAggregationResponse(response.aggregations as Record<string, unknown> | undefined)
  );
};

const DAILY_PIPELINE_SLUG = 'kibana-evals-daily-llm-evals';
const WEEKLY_PIPELINE_SLUG = 'kibana-evals-weekly-llm-evals';

/**
 * Scheduled pipelines that run suites on `main`. Only their runs are used as a baseline: on-demand
 * and PR runs may use other settings (grep, repetitions, a branch) and would add noise.
 */
export const BASELINE_PIPELINE_SLUGS = [DAILY_PIPELINE_SLUG, WEEKLY_PIPELINE_SLUG] as const;

const BUILD_NUMBER_PATTERN = /\/builds\/(\d+)/;

interface BaselineSource {
  '@timestamp'?: string;
  metadata?: {
    execution_id?: string;
    ci?: { pipeline_slug?: string; build_url?: string };
  };
}

/**
 * The latest daily or weekly run on `main` for the same suite and model, other than
 * `excludeBuildId` (so a scheduled run isn't compared with itself).
 */
export const findBaseline = async (
  scoreService: ScoreSearch,
  {
    suiteId,
    modelId,
    spaceId,
    excludeBuildId,
  }: { suiteId: string; modelId: string; spaceId: string; excludeBuildId?: string }
): Promise<CiRunBaseline | undefined> => {
  const response = await scoreService.search({
    size: 1,
    sort: [{ '@timestamp': { order: 'desc' } }],
    _source: [
      '@timestamp',
      'metadata.execution_id',
      'metadata.ci.pipeline_slug',
      'metadata.ci.build_url',
    ],
    query: {
      bool: {
        filter: [
          { term: { 'metadata.suite_id': suiteId } },
          { term: { 'task.model.id': modelId } },
          { term: { 'metadata.git.branch': 'main' } },
          { terms: { 'metadata.ci.pipeline_slug': [...BASELINE_PIPELINE_SLUGS] } },
          buildSpaceFilter(spaceId),
        ],
        ...(excludeBuildId
          ? { must_not: [{ term: { 'metadata.ci.build_id': excludeBuildId } }] }
          : {}),
      },
    },
  });
  const source = response.hits?.hits[0]?._source as BaselineSource | undefined;
  const executionId = source?.metadata?.execution_id;
  if (!executionId) {
    return undefined;
  }
  const buildUrl = source?.metadata?.ci?.build_url;
  const buildNumber = buildUrl?.match(BUILD_NUMBER_PATTERN)?.[1];
  return {
    execution_id: executionId,
    schedule: source?.metadata?.ci?.pipeline_slug === WEEKLY_PIPELINE_SLUG ? 'weekly' : 'daily',
    ...(buildNumber ? { build_number: Number(buildNumber) } : {}),
    ...(buildUrl ? { build_url: buildUrl } : {}),
    ...(source?.['@timestamp'] ? { created_at: source['@timestamp'] } : {}),
  };
};
