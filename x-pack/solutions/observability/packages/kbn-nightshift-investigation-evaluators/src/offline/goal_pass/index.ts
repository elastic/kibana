/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InvokeDatasetJudge, DatasetJudge } from '../../utils/dataset_judge';
import { buildJudgeInputs, fatalExecutionError, NO_VERDICT_PREFIX } from '../../utils/judge_inputs';
import { GoalPassJudgePrompt } from './prompt';
import { normalizeFivePointScore } from '../../utils/scoring';
import { goalScorePassed } from '../../utils/goal_score_passed';

const GOAL_PASS_EVALUATOR = 'goal_pass';

export const createGoalPassEvaluator = (invokeJudge: InvokeDatasetJudge): DatasetJudge => ({
  name: GOAL_PASS_EVALUATOR,
  kind: 'LLM',
  direction: 'maximize',
  evaluate: async ({ input, output, expected, metadata }) => {
    const judge = buildJudgeInputs(input, output, expected, metadata);
    const executionError = fatalExecutionError(judge);
    if (executionError || !judge.answer) {
      return {
        score: 0,
        label: 'fail',
        explanation: executionError
          ? `Execution error before goal evaluation: ${executionError}`
          : 'Investigation produced no answer to evaluate.',
        metadata: { raw_score: null, passed: false },
      };
    }
    const noVerdict = Boolean(judge.executionError);
    if (!judge.reference) {
      return {
        score: null,
        label: 'n/a',
        explanation: 'Example is missing a reference answer; goal_pass cannot be scored.',
      };
    }
    const { score: rawScore, summary } = await invokeJudge<{ score: number; summary: string }>(
      GOAL_PASS_EVALUATOR,
      GoalPassJudgePrompt,
      {
        question: judge.question,
        reference: judge.reference,
        answer: judge.answer,
      }
    );
    const passed = goalScorePassed(rawScore);
    return {
      score: normalizeFivePointScore(rawScore),
      label: passed ? 'pass' : 'fail',
      explanation: noVerdict ? `${NO_VERDICT_PREFIX}${summary}` : summary,
      metadata: { raw_score: rawScore, passed, no_verdict: noVerdict },
    };
  },
});
