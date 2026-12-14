/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvalsClient } from '@kbn/evals';
import {
  compareScores,
  isImproved,
  pairScores,
  type EvaluationScoreDocument,
} from '@kbn/evals-common';
import { EXECUTION_SUCCESS_EVALUATOR } from '../../evals/investigation/execution_success';
import {
  LATENCY_SECONDS_EVALUATOR,
  OUTPUT_TOKENS_EVALUATOR,
  TOOL_CALLS_TOTAL_EVALUATOR,
  UNCACHED_INPUT_TOKENS_EVALUATOR,
} from '../../evals/investigation/efficiency_evaluators';

/** Whether an investigation found the cause, then what it cost: listed first, in this order. */
const HEADLINE_EVALUATORS = [
  'goal_pass',
  'rca_cause_completeness',
  EXECUTION_SUCCESS_EVALUATOR,
  TOOL_CALLS_TOTAL_EVALUATOR,
  UNCACHED_INPUT_TOKENS_EVALUATOR,
  OUTPUT_TOKENS_EVALUATOR,
  LATENCY_SECONDS_EVALUATOR,
  'estimated_token_cost_usd',
];

const ALL_CASES = 'all';
const SIGNIFICANCE = 0.05;

export interface KnowledgeComparisonRow {
  evaluator: string;
  /** `all`, or the value of the grouping metadata key. */
  slice: string;
  cases: number;
  total: number;
  baseline: number | null;
  target: number | null;
  /** `(target - baseline) / |baseline|`, or null when the baseline mean is 0. */
  relativeChange: number | null;
  pValue: number | null;
  adjustedP: number | null;
  test: string;
  verdict: 'better' | 'worse' | 'no clear change';
}

/** The strict scores route checks truncation but omits both example and evaluator metadata. */
export const loadKnowledgeScores = async (
  client: Pick<EvalsClient, 'getExperimentScores' | 'getExperimentDatasetExamples'>,
  id: string
): Promise<EvaluationScoreDocument[]> => {
  const scores = await client.getExperimentScores(id, undefined, { requireComplete: true });
  const datasets = new Set(scores.map(({ example }) => example.dataset.id));
  if (datasets.size !== 1) throw new Error('Expected exactly one nonempty dataset per experiment');
  const { examples } = await client.getExperimentDatasetExamples(id, scores[0].example.dataset.id);
  const detailed = examples.flatMap((example) => example.scores);
  if (detailed.length !== scores.length || detailed.some((score) => score.experiment_id !== id)) {
    throw new Error('Incomplete experiment metadata; refusing a partial comparison');
  }
  return detailed;
};

export interface TokenPrices {
  uncached: number;
  cached: number;
  output: number;
}

const runKey = ({ example, task }: EvaluationScoreDocument) =>
  JSON.stringify([example.id, task.repetition_index]);

const withCosts = (scores: EvaluationScoreDocument[], prices?: TokenPrices) => {
  if (!prices) return scores;
  const outputs = new Map(
    scores
      .filter(({ evaluator }) => evaluator.name === OUTPUT_TOKENS_EVALUATOR)
      .map((doc) => [runKey(doc), doc.evaluator.score])
  );
  const costs = scores
    .filter(({ evaluator }) => evaluator.name === UNCACHED_INPUT_TOKENS_EVALUATOR)
    .map((doc): EvaluationScoreDocument => {
      const input = doc.evaluator.score;
      const cached = doc.evaluator.metadata?.cached_input_tokens;
      const output = outputs.get(runKey(doc));
      const score =
        input != null && typeof cached === 'number' && output != null
          ? (input * prices.uncached + cached * prices.cached + output * prices.output) / 1_000_000
          : null;
      return {
        ...doc,
        evaluator: { name: 'estimated_token_cost_usd', score, direction: 'minimize' },
      };
    });
  if (!costs.length) throw new Error('Token scores are required for a cost estimate');
  return scores.concat(costs);
};

const assertMatchedRuns = (
  target: EvaluationScoreDocument[],
  baseline: EvaluationScoreDocument[],
  groupBy: string
) => {
  const fingerprint = (scores: EvaluationScoreDocument[]) => {
    const keys = new Set<string>();
    const ids = new Map<string, string>();
    const names = new Set(scores.map((score) => score.evaluator.name));
    const first = scores[0];
    if (!first || !names.size) throw new Error('No scores to compare');
    for (const { example, task, evaluator, metadata, experiment_id: experimentId } of scores) {
      const caseId = example.metadata?.case_id;
      if (
        typeof caseId !== 'string' ||
        !caseId ||
        (ids.has(caseId) && ids.get(caseId) !== example.id)
      ) {
        throw new Error('Missing or inconsistent case_id in experiment');
      }
      ids.set(caseId, example.id);
      if (
        experimentId !== first.experiment_id ||
        example.dataset.id !== first.example.dataset.id ||
        metadata.total_repetitions !== first.metadata.total_repetitions ||
        task.repetition_index < 0 ||
        task.repetition_index >= metadata.total_repetitions
      ) {
        throw new Error('Mixed experiments, datasets or repetition counts');
      }
      const key = JSON.stringify([example.id, task.repetition_index, evaluator.name]);
      if (keys.has(key)) throw new Error('Duplicate score for example, repetition and evaluator');
      keys.add(key);
    }
    if (keys.size !== ids.size * names.size * first.metadata.total_repetitions) {
      throw new Error('Incomplete experiment: missing score documents');
    }
    return scores
      .map(({ example, task, evaluator, experiment_name: name }) =>
        JSON.stringify([
          example.dataset.id,
          example.id,
          example.metadata?.case_id,
          example.metadata?.alert_time,
          example.metadata?.[groupBy],
          name?.match(/holdout:([a-f0-9]+)/)?.[1],
          task.repetition_index,
          task.model.id,
          task.model.provider,
          evaluator.name,
          evaluator.version,
          evaluator.model?.id,
          evaluator.direction,
        ])
      )
      .sort();
  };
  const left = fingerprint(target);
  const right = fingerprint(baseline);
  if (
    target[0].experiment_id === baseline[0].experiment_id ||
    left.length !== right.length ||
    left.some((key, index) => key !== right[index])
  ) {
    throw new Error(
      'Expected distinct experiments with the same holdout, evaluators, models and repetitions'
    );
  }
};

/**
 * Scores the whole dataset once as `all` and once more under its example's `metadata[groupBy]`,
 * so every slice is paired and tested by the same statistics as `evals compare`.
 */
export const sliceScores = (
  scores: EvaluationScoreDocument[],
  groupBy: string
): EvaluationScoreDocument[] =>
  scores.flatMap((score) => {
    const value = score.example.metadata?.[groupBy];
    const slice = value === undefined || value === null ? 'unlabelled' : String(value);
    if (
      slice === ALL_CASES ||
      slice.includes('|') ||
      (typeof value === 'object' && value !== null)
    ) {
      throw new Error(`Invalid or reserved slice label in ${groupBy}`);
    }
    const { dataset } = score.example;
    const as = (name: string) => ({
      ...score,
      example: { ...score.example, dataset: { id: `${dataset.id}::${name}`, name } },
    });
    return [as(ALL_CASES), as(slice)];
  });

const evaluatorOrder = (name: string) => {
  const index = HEADLINE_EVALUATORS.indexOf(name);
  return index === -1 ? HEADLINE_EVALUATORS.length : index;
};

/**
 * Pairs each case's scores in the target run (knowledge on, or a new strategy) with the same case
 * in the baseline run, per evaluator and per slice of `groupBy`.
 */
export const compareKnowledge = ({
  target,
  baseline,
  groupBy,
  prices,
}: {
  target: EvaluationScoreDocument[];
  baseline: EvaluationScoreDocument[];
  groupBy: string;
  prices?: TokenPrices;
}): KnowledgeComparisonRow[] => {
  assertMatchedRuns(target, baseline, groupBy);
  const left = sliceScores(withCosts(target, prices), groupBy);
  const right = sliceScores(withCosts(baseline, prices), groupBy);
  const { pairs, repetitions } = pairScores(left, right, 'mean');
  const totals = new Map<string, Set<string>>();
  const rows = new Map<string, KnowledgeComparisonRow>();
  for (const { example, evaluator } of left) {
    const slice = example.dataset.name;
    const ids = totals.get(slice) ?? new Set<string>();
    ids.add(example.id);
    totals.set(slice, ids);
    const key = `${slice}|${evaluator.name}`;
    if (!rows.has(key))
      rows.set(key, {
        evaluator: evaluator.name,
        slice,
        cases: 0,
        total: 0,
        baseline: null,
        target: null,
        relativeChange: null,
        pValue: null,
        adjustedP: null,
        test: 'n/a',
        verdict: 'no clear change',
      });
  }
  const results = compareScores(pairs, repetitions).sort(
    (a, b) => (a.pValue ?? 1) - (b.pValue ?? 1)
  );
  // Holm controls false positives across the report, including the overlapping overall rows.
  let maxAdjusted = 0;
  for (const [index, result] of results.entries()) {
    const diff = result.target.mean - result.baseline.mean;
    const p = result.pValue;
    if (p !== null) maxAdjusted = Math.min(1, Math.max(maxAdjusted, p * (rows.size - index)));
    const significant = p !== null && maxAdjusted < SIGNIFICANCE && !result.repetitionWarning;
    rows.set(`${result.datasetName}|${result.evaluatorName}`, {
      evaluator: result.evaluatorName,
      slice: result.datasetName,
      cases: result.sampleSize,
      total: 0,
      baseline: result.baseline.mean,
      target: result.target.mean,
      relativeChange: result.baseline.mean === 0 ? null : diff / Math.abs(result.baseline.mean),
      pValue: result.pValue,
      adjustedP: p === null ? null : maxAdjusted,
      test: result.hypothesisTest.id,
      verdict:
        !significant || result.direction === 'neutral' || diff === 0
          ? 'no clear change'
          : isImproved(diff, result.direction)
            ? 'better'
            : 'worse',
    });
  }
  return [...rows.values()]
    .map((row) => ({ ...row, total: totals.get(row.slice)?.size ?? 0 }))
    .sort(
      (a, b) =>
        evaluatorOrder(a.evaluator) - evaluatorOrder(b.evaluator) ||
        a.evaluator.localeCompare(b.evaluator) ||
        Number(b.slice === ALL_CASES) - Number(a.slice === ALL_CASES) ||
        a.slice.localeCompare(b.slice, undefined, { numeric: true })
    );
};

const formatNumber = (value: number | null) =>
  value === null
    ? 'n/a'
    : Math.abs(value) >= 100
      ? Math.round(value).toLocaleString('en-US')
      : value.toFixed(value !== 0 && Math.abs(value) < 0.1 ? 5 : 2);
const formatP = (p: number | null) => (p === null ? 'n/a' : p < 0.001 ? '<0.001' : p.toFixed(3));

/** One Markdown table per evaluator, its `all` row first. */
export const formatKnowledgeComparison = (
  rows: KnowledgeComparisonRow[],
  { targetLabel, baselineLabel }: { targetLabel: string; baselineLabel: string }
): string => {
  const sections: string[] = [
    'Cases are paired / total. Change is relative to baseline. Verdicts require Holm p < 0.05 and complete scores.',
    '',
  ];
  for (const evaluator of [...new Set(rows.map((row) => row.evaluator))]) {
    sections.push(
      `### ${evaluator}`,
      '',
      `| Slice | Cases | ${baselineLabel} | ${targetLabel} | Change | Test | p | Holm p | Verdict |`,
      '| --- | ---: | ---: | ---: | ---: | --- | ---: | ---: | --- |',
      ...rows
        .filter((row) => row.evaluator === evaluator)
        .map(
          (row) =>
            `| ${row.slice} | ${row.cases}/${row.total} | ${formatNumber(row.baseline)} | ${formatNumber(
              row.target
            )} | ${
              row.relativeChange === null
                ? 'n/a'
                : `${row.relativeChange > 0 ? '+' : ''}${Math.round(row.relativeChange * 100)}%`
            } | ${row.test} | ${formatP(row.pValue)} | ${formatP(row.adjustedP)} | ${row.verdict} |`
        ),
      ''
    );
  }
  return sections.join('\n');
};
