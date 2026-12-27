/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ToolingLog } from '@kbn/tooling-log';
import type { Evaluator } from '@kbn/evals';
import { computeScoreStats, type ScoreStats } from '../score_stats';

/**
 * Matches `kbn-evals-suite-detection-watch-rule-creation`, with one
 * difference: that suite aliases its per-suite evaluator type as `RuleEvaluator`
 * in `./dataset_evaluator`. This suite's evaluators are plain `@kbn/evals`
 * evaluators, so the alias is declared here.
 */
type RuleEvaluator = Evaluator;

export interface ObservedScore {
  fixtureId?: string;
  score: number | null;
}

export type ScoreSink = Map<string, ObservedScore[]>;

/**
 * Repetitions of one fixture are not independent samples: each fixture contributes the mean of
 * its scored repetitions, or null when none was scored.
 */
const scorePerFixture = (observed: ObservedScore[]): Array<number | null> => {
  const byFixture = new Map<string | number, number[]>();
  observed.forEach(({ fixtureId, score }, index) => {
    const key = fixtureId ?? index;
    const scores = byFixture.get(key) ?? [];
    if (score != null) scores.push(score);
    byFixture.set(key, scores);
  });
  return [...byFixture.values()].map((scores) =>
    scores.length > 0 ? scores.reduce((a, b) => a + b, 0) / scores.length : null
  );
};

/**
 * Wraps each evaluator so every observed score is recorded, keyed by evaluator
 * name. The wrapper is transparent: same inputs, same outputs, same N/A
 * semantics — it only observes.
 */
export const withScoreCollection = (
  evaluators: RuleEvaluator[],
  sink: ScoreSink
): RuleEvaluator[] =>
  evaluators.map((evaluator) => ({
    ...evaluator,
    evaluate: async (args: Parameters<RuleEvaluator['evaluate']>[0]) => {
      const result = await evaluator.evaluate(args);
      const bucket = sink.get(evaluator.name) ?? [];
      const { fixtureId } = (args?.metadata ?? {}) as { fixtureId?: string };
      bucket.push({ fixtureId, score: result.score ?? null });
      sink.set(evaluator.name, bucket);
      return result;
    },
  })) as RuleEvaluator[];

export interface EvaluatorSummaryRow {
  name: string;
  stats: ScoreStats;
}

/**
 * Post-run reliability report. Logged at the end of every dataset so the run
 * itself states which numbers carry signal:
 *   - CI95: the resolution limit of each mean. Deltas smaller than this are
 *     noise, whatever the means table looks like.
 *   - SATURATED: every score identical and at an extreme — the evaluator
 *     discriminated nothing this run (fine for a smoke check, useless for
 *     model comparison, and it should not be averaged into an overall score).
 *   - N/A > 0: measurement gaps, each one a place the run measured nothing.
 */
export const logRunSummary = ({
  sink,
  datasetName,
  log,
}: {
  sink: ScoreSink;
  datasetName: string;
  log: ToolingLog;
}): EvaluatorSummaryRow[] => {
  const rows: EvaluatorSummaryRow[] = [];
  for (const [name, observed] of sink) {
    const stats = computeScoreStats(scorePerFixture(observed));
    const rawScores = observed.filter(({ score }) => score != null).length;
    rows.push({ name, stats });
    const ci = stats.n > 1 ? `±${stats.ci95.toFixed(3)}` : stats.n === 1 ? '±n/a(n=1)' : 'n/a';
    const flags = [
      stats.saturated ? 'SATURATED(no signal)' : '',
      stats.naCount > 0 ? `N/A×${stats.naCount}` : '',
      stats.n === 0 ? 'UNMEASURED' : '',
    ]
      .filter(Boolean)
      .join(' ');
    log.info(
      `📊 ${datasetName} | ${name}: mean ${
        Number.isNaN(stats.mean) ? 'n/a' : stats.mean.toFixed(3)
      } ${ci} (n=${stats.n}, ${rawScores} scores)${flags ? ` [${flags}]` : ''}`
    );
  }
  return rows;
};
