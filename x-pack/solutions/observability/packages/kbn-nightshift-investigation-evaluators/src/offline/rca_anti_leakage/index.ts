/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InvokeDatasetJudge, DatasetJudge } from '../../utils/dataset_judge';
import { buildJudgeInputs, NO_TRAJECTORY_EXPLANATION } from '../../utils/judge_inputs';
import { AntiLeakageJudgePrompt } from './prompt';

const ANTI_LEAKAGE_EVALUATOR = 'rca_anti_leakage';

export const createAntiLeakageEvaluator = (invokeJudge: InvokeDatasetJudge): DatasetJudge => ({
  name: ANTI_LEAKAGE_EVALUATOR,
  kind: 'LLM',
  direction: 'maximize',
  evaluate: async ({ input, output, expected, metadata }) => {
    const judge = buildJudgeInputs(input, output, expected, metadata);
    if (!judge.answer || !judge.trajectory) {
      return {
        score: null,
        label: 'n/a',
        explanation: !judge.answer
          ? 'Investigation produced no answer to evaluate.'
          : NO_TRAJECTORY_EXPLANATION,
      };
    }
    const result = await invokeJudge<{ leaked_root_cause: boolean; reasoning: string }>(
      ANTI_LEAKAGE_EVALUATOR,
      AntiLeakageJudgePrompt,
      { question: judge.question, trajectory: judge.trajectory }
    );
    return {
      score: result.leaked_root_cause ? 0 : 1,
      label: result.leaked_root_cause ? 'leakage' : 'no_leakage',
      explanation: result.reasoning,
      metadata: { llm_confirmed: true },
    };
  },
});
