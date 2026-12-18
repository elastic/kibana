/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DatasetRunResult, EvaluationResult } from '@kbn/evals';
import { COVERAGE_EVALUATOR_NAMES } from './evaluators';
import { findScoreGateProblems } from './score_gate';

const dataset = (
  scores: Array<[string, EvaluationResult, DatasetRunResult['evaluationRuns'][number]['kind']?]>
): DatasetRunResult => ({
  id: 'experiment',
  experimentName: 'coverage',
  datasetId: 'dataset',
  datasetName: 'Coverage',
  runs: {},
  evaluationRuns: scores.map(([name, result, kind = 'CODE'], index) => ({
    name,
    result,
    kind,
    direction: 'maximize',
    experimentRunId: `run-${index}`,
    exampleId: 'gap',
  })),
});

const { verdict, ruleMatch, installable } = COVERAGE_EVALUATOR_NAMES;

describe('findScoreGateProblems', () => {
  it('excludes not-applicable scores and accepts exactly the minimum mean', () => {
    expect(
      findScoreGateProblems([
        dataset([
          [verdict, { score: 1 }],
          [ruleMatch, { score: 1 }],
          [ruleMatch, { score: 1 }],
          [ruleMatch, { score: 1 }],
          [ruleMatch, { score: 1 }],
          [ruleMatch, { score: 0 }],
          [ruleMatch, { score: null, label: 'N/A' }],
          ['Rationale', { score: 0, label: 'lookup_error' }, 'LLM'],
          ['reported_cached_tokens', { score: 0 }],
        ]),
      ])
    ).toEqual([]);
  });

  it('counts a returned check without a verdict as a scored failure', () => {
    expect(
      findScoreGateProblems([
        dataset([
          [verdict, { score: 1 }],
          [verdict, { score: 0, label: 'check_failed' }],
        ]),
      ])
    ).toEqual(['Coverage: Verdict mean is 0.50 (n=2), the minimum is 0.8']);
  });

  it('fails validation on run and lookup errors even with passing means', () => {
    expect(
      findScoreGateProblems([
        dataset([
          [verdict, { score: 1 }],
          [ruleMatch, { score: 1 }],
          [verdict, { score: null, label: 'run_error', explanation: 'poll failed' }],
          [
            ruleMatch,
            {
              score: null,
              label: 'lookup_error',
              explanation: 'lookup timed out',
            },
          ],
          [
            installable,
            {
              score: null,
              label: 'lookup_error',
              explanation: 'lookup timed out',
            },
          ],
        ]),
      ])
    ).toEqual([
      'Coverage: incomplete validation for gap (run_error): poll failed',
      'Coverage: incomplete validation for gap (lookup_error): lookup timed out',
    ]);
  });

  it('enforces identity and installability independently of the mean', () => {
    expect(
      findScoreGateProblems([
        dataset([
          [ruleMatch, { score: null, label: 'unknown_id', explanation: 'invented rule' }],
          [
            ruleMatch,
            {
              score: null,
              metadata: { nameMatchesId: false },
              explanation: 'different rule',
            },
          ],
          [ruleMatch, { score: null, label: 'missing_id', explanation: 'missing ID' }],
          [installable, { score: 0, label: 'wrong_version', explanation: 'wrong version' }],
        ]),
      ])
    ).toEqual([
      'gap: invented rule',
      'gap: the rule_name does not match the rule_id. different rule',
      'gap: missing ID',
      'gap: the proposal cannot install its rule (wrong_version). wrong version',
    ]);
  });
});
