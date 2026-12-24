/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DefaultEvaluators } from '@kbn/evals';
import type { EsClient } from '@kbn/scout';
import {
  createGapAddressedEvaluator,
  createIgnoresBenignEvaluator,
  createQuerySyntaxValidityEvaluator,
  RULE_EVALUATOR_DIRECTION,
  type RuleEvaluator,
} from './dataset_evaluator';

/**
 * Inverted-expectation evaluator for datasets/canary.ts: scores 1 when the quality gate
 * correctly penalizes a hopeless input (no rule produced, invalid query, a rule that fires on
 * benign events, or Gap Addressed 0) and 0 when everything sails through — meaning the gate stopped
 * discriminating.
 */
export const createCanaryEvaluator = (
  evaluators: DefaultEvaluators,
  esClient: EsClient
): RuleEvaluator => ({
  direction: RULE_EVALUATOR_DIRECTION,
  name: 'Canary Tripped',
  kind: 'LLM',
  evaluate: async (args) => {
    // A deliberate rejection, such as NO_DATA, is the strongest trip: the workflow declined to
    // draft. Invalid model output is a failure, not a rejection.
    if (args.output?.skipped) {
      return {
        score: 1,
        metadata: { trippedBy: 'quality gate (explicit skip)', reason: args.output.skipReason },
      };
    }
    if (!args.output?.rule) {
      // No rule AND no refusal is a broken run, not a working gate. Scoring 1 here
      // would let a crashed draft masquerade as a passing canary — the exact
      // false-positive that made this evaluator read 1 while everything was broken.
      return {
        score: null,
        label: 'N/A',
        metadata: {
          error:
            'draft_creation produced neither a rule nor a deliberate rejection — cannot tell a working gate from a failed run',
          failure: args.output?.failure,
        },
      };
    }
    const syntax = await createQuerySyntaxValidityEvaluator().evaluate(args);
    if (syntax.score === 0) {
      return {
        score: 1,
        metadata: { trippedBy: 'Query Syntax Validity', syntax: syntax.metadata },
      };
    }
    const benign = await createIgnoresBenignEvaluator(esClient).evaluate(args);
    if (benign.score === 0) {
      return {
        score: 1,
        metadata: { trippedBy: 'Ignores Benign Events', benign: benign.metadata },
      };
    }
    const gap = await createGapAddressedEvaluator(evaluators).evaluate(args);
    if (gap.score === 0) {
      return { score: 1, metadata: { trippedBy: 'Gap Addressed' } };
    }
    return {
      score: 0,
      metadata: {
        error: 'Quality gate did not trip on the canary input',
        syntaxScore: syntax.score,
        benignScore: benign.score,
        gapScore: gap.score,
      },
    };
  },
});
