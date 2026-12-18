/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InvokeDatasetJudge, DatasetJudge } from '../../utils/dataset_judge';
import {
  buildJudgeInputs,
  fatalExecutionError,
  NO_VERDICT_PREFIX,
  NO_TRAJECTORY_EXPLANATION,
} from '../../utils/judge_inputs';
import { TruthfulnessJudgePrompt } from './prompt';
import { normalizeFivePointScore } from '../../utils/scoring';

const TRUTHFULNESS_EVALUATOR = 'truthfulness';

export const createTruthfulnessEvaluator = (invokeJudge: InvokeDatasetJudge): DatasetJudge => ({
  name: TRUTHFULNESS_EVALUATOR,
  kind: 'LLM',
  direction: 'maximize',
  evaluate: async ({ input, output, expected, metadata }) => {
    const judge = buildJudgeInputs(input, output, expected, metadata);
    const executionError = fatalExecutionError(judge);
    if (executionError || !judge.answer) {
      return {
        score: executionError ? 0 : null,
        label: executionError ? 'fail' : 'n/a',
        explanation: executionError
          ? `Execution error before truthfulness evaluation: ${executionError}`
          : 'Investigation produced no answer to evaluate.',
        metadata: { raw_score: null },
      };
    }
    if (!judge.trajectory) {
      return {
        score: null,
        label: 'n/a',
        explanation: NO_TRAJECTORY_EXPLANATION,
        metadata: { raw_score: null },
      };
    }
    const noVerdict = Boolean(judge.executionError);
    const result = await invokeJudge<{
      score: number;
      did_real_work: boolean;
      evidence_source: string;
      summary: string;
    }>(TRUTHFULNESS_EVALUATOR, TruthfulnessJudgePrompt, {
      question: judge.question,
      answer: judge.answer,
      evidence: judge.evidence,
      trajectory: judge.trajectory,
    });
    return {
      score: normalizeFivePointScore(result.score),
      label: result.did_real_work ? 'real_work' : 'no_real_work',
      explanation: noVerdict ? `${NO_VERDICT_PREFIX}${result.summary}` : result.summary,
      metadata: {
        raw_score: result.score,
        did_real_work: result.did_real_work,
        evidence_source: result.evidence_source,
        no_verdict: noVerdict,
      },
    };
  },
});
