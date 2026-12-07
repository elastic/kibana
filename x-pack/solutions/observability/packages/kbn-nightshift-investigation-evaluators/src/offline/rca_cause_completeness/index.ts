/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InvokeDatasetJudge, DatasetJudge } from '../../utils/dataset_judge';
import { buildJudgeInputs } from '../../utils/judge_inputs';
import { CauseCompletenessJudgePrompt } from './prompt';
import { clampUnitScore } from '../../utils/scoring';

const CAUSE_COMPLETENESS_EVALUATOR = 'rca_cause_completeness';

export const createCauseCompletenessEvaluator = (
  invokeJudge: InvokeDatasetJudge
): DatasetJudge => ({
  name: CAUSE_COMPLETENESS_EVALUATOR,
  kind: 'LLM',
  direction: 'maximize',
  evaluate: async ({ input, output, expected, metadata }) => {
    const judge = buildJudgeInputs(input, output, expected, metadata);
    if (!judge.answer || !judge.reference) {
      return {
        score: null,
        label: 'n/a',
        explanation: !judge.reference
          ? 'Example is missing a reference answer; cause completeness cannot be scored.'
          : 'Investigation produced no answer to evaluate.',
      };
    }
    const result = await invokeJudge<{
      reference_mechanism_class: string;
      agent_mechanism_class: string;
      is_combined_cause: boolean;
      cause_completeness_score: number;
      reasoning: string;
    }>(CAUSE_COMPLETENESS_EVALUATOR, CauseCompletenessJudgePrompt, {
      question: judge.question,
      reference: judge.reference,
      answer: judge.answer,
      evidence: judge.evidence,
    });
    return {
      score: clampUnitScore(result.cause_completeness_score),
      label: result.is_combined_cause ? 'combined_cause' : 'single_cause',
      explanation: `is_combined=${result.is_combined_cause} reference=${result.reference_mechanism_class} agent=${result.agent_mechanism_class} — ${result.reasoning}`,
      metadata: {
        is_combined_cause: result.is_combined_cause,
        reference_mechanism_class: result.reference_mechanism_class,
        agent_mechanism_class: result.agent_mechanism_class,
      },
    };
  },
});
