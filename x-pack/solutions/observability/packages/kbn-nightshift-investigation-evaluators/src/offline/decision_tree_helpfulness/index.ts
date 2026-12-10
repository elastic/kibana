/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InvokeDatasetJudge, DatasetJudge } from '../../utils/dataset_judge';
import { buildJudgeInputs, fatalExecutionError } from '../../utils/judge_inputs';
import { DecisionTreeHelpfulnessJudgePrompt } from './prompt';
import { normalizeFivePointScore } from '../../utils/scoring';

const DECISION_TREE_HELPFULNESS_EVALUATOR = 'decision_tree_helpfulness';

export const createDecisionTreeHelpfulnessEvaluator = (
  invokeJudge: InvokeDatasetJudge
): DatasetJudge => ({
  name: DECISION_TREE_HELPFULNESS_EVALUATOR,
  kind: 'LLM',
  direction: 'maximize',
  evaluate: async ({ input, output, expected, metadata }) => {
    const judge = buildJudgeInputs(input, output, expected, metadata);
    if (!judge.hasDecisionTrees) {
      return {
        score: null,
        label: 'n/a',
        explanation: 'Investigation did not open any decision tree.',
        metadata: { contribution_type: 'not_used' },
      };
    }
    const executionError = fatalExecutionError(judge);
    if (executionError || !judge.answer) {
      return {
        score: executionError ? 0 : null,
        label: executionError ? 'fail' : 'n/a',
        explanation: executionError
          ? `Execution error before decision tree helpfulness evaluation: ${executionError}`
          : 'Investigation produced no answer to evaluate.',
      };
    }
    const result = await invokeJudge<{
      was_helpful: boolean;
      helpfulness_score: number;
      contribution_type: string;
      reasoning: string;
    }>(DECISION_TREE_HELPFULNESS_EVALUATOR, DecisionTreeHelpfulnessJudgePrompt, {
      question: judge.question,
      decisionTrees: judge.decisionTrees,
      answer: judge.answer,
      trajectory: judge.trajectory,
    });
    return {
      score: normalizeFivePointScore(result.helpfulness_score),
      label: result.was_helpful ? 'helpful' : 'not_helpful',
      explanation: result.reasoning,
      metadata: {
        raw_score: result.helpfulness_score,
        contribution_type: result.contribution_type,
      },
    };
  },
});
