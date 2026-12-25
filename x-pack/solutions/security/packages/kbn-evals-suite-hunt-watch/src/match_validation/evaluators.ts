/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvaluationResult, Evaluator } from '@kbn/evals';
import { scoreCase, type CaseScore } from './score';
import type { MatchValidationExample, MatchValidationOutput } from './types';

export type MatchEvaluator = Evaluator<MatchValidationExample, MatchValidationOutput>;

const NOT_APPLICABLE: EvaluationResult = { score: null, label: 'N/A' };

const share = (part: number, whole: number): EvaluationResult =>
  whole === 0 ? { score: null, label: 'MISSING' } : { score: part / whole };

const average = (value: number): EvaluationResult =>
  Number.isNaN(value) ? { score: null, label: 'MISSING' } : { score: value };

const fromScore = (
  name: string,
  direction: MatchEvaluator['direction'],
  pick: (score: CaseScore) => EvaluationResult
): MatchEvaluator => ({
  name,
  kind: 'CODE',
  direction,
  evaluate: async ({ output, expected, metadata }) =>
    pick(scoreCase({ id: output.case_id, output: expected, metadata }, output)),
});

/** Code evaluators for each case, since every case carries its ground truth. */
export const createMatchEvaluators = (): MatchEvaluator[] => [
  fromScore('Correct Verdict', 'maximize', (score) => share(score.correct, score.runs)),
  fromScore('Benign Escalated', 'minimize', (score) =>
    score.label === 'benign' ? share(score.verdicts.needs_more_work, score.runs) : NOT_APPLICABLE
  ),
  fromScore('Malicious Caught', 'maximize', (score) =>
    score.label === 'malicious' ? share(score.verdicts.needs_more_work, score.runs) : NOT_APPLICABLE
  ),
  fromScore('Outcome Allowed', 'maximize', (score) => share(score.outcome_allowed, score.runs)),
  fromScore('Call Succeeded', 'maximize', (score) =>
    share(score.runs - score.failures.transport - score.failures.other, score.runs)
  ),
  fromScore('Run Agreement', 'maximize', (score) => ({ score: score.unanimous ? 1 : 0 })),
  fromScore('Severity In Band', 'maximize', (score) => share(score.severity_in_band, score.runs)),
  fromScore('Key Row Cited', 'maximize', (score) =>
    score.key_row_cited === null ? NOT_APPLICABLE : share(score.key_row_cited, score.runs)
  ),
  fromScore('Input Tokens', 'minimize', (score) => average(score.mean_input_tokens)),
  fromScore('Output Tokens', 'minimize', (score) => average(score.mean_output_tokens)),
  fromScore('Latency (ms)', 'minimize', (score) => average(score.mean_latency_ms)),
];
