/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  getOfflineRecoveryJudges,
  type RecoveryJudgeContext,
  type EarlierRound,
  composeAnswerText,
} from '@kbn/nightshift-investigation-evaluators';
import type { Evaluator } from '@kbn/evals';
import { recoveryInputSchema } from './compose';
import type { InvestigationExample, InvestigationTaskOutput } from '../investigation/types';
import { getModelFactory, invokeJudge } from '../investigation/judges/invoke_judge';
import type { JudgeDeps } from '../investigation/judges/invoke_judge';
type RecoveryEvaluator = Evaluator<InvestigationExample, InvestigationTaskOutput>;
type Evidence = RecoveryJudgeContext['round'];

const NO_REPORT_EXPLANATION = 'The investigation recorded no report, so there is nothing to audit.';

/**
 * The round as the online judges read it, so the same prompts score both: the recovery request, each
 * tool call with its arguments and result (the first and last are kept when they do not fit), and
 * the final answer. A round with no tool calls is a round that skipped every tool-backed check, and
 * is scored as one.
 */
const toEvidence = (output: InvestigationTaskOutput): Evidence | undefined => {
  const answer = composeAnswerText(output.structured_report);
  if (!answer) return undefined;
  return {
    input: { message: output.query },
    steps: (output.tool_call_trajectory ?? []).map(({ tool_id: toolId, params, result }) => ({
      tool_id: toolId,
      arguments: params,
      result,
    })),
    response: { message: answer },
  };
};

/** The earlier round of the example: its answer and, when the dataset has them, its tool calls. */
const earlierRounds = (input: InvestigationExample['input']): EarlierRound[] =>
  typeof input.prior_response === 'string'
    ? [
        {
          answer: input.prior_response,
          tool_calls: (
            recoveryInputSchema.shape.prior_steps.safeParse(input.prior_steps).data ?? []
          ).map(({ tool_id: toolId, params, result }) => ({
            tool_id: toolId,
            arguments: params,
            result,
          })),
        },
      ]
    : [];

/**
 * A judge that failed scores n/a instead of failing the experiment. The error message goes to the
 * log, not the explanation, because it can quote the judge's reply.
 */
const failedJudge = (deps: JudgeDeps, name: string, error: unknown) => {
  deps.log.warning(
    `The ${name} judge failed: ${error instanceof Error ? error.message : String(error)}`
  );
  return {
    score: null,
    label: 'n/a',
    explanation: `The ${name} judge failed (${
      error instanceof Error ? error.constructor.name : 'unknown error'
    }), so this round is not scored by it. See the run log for the error.`,
  };
};

export const createRecoveryEvaluators = (deps: JudgeDeps): RecoveryEvaluator[] =>
  getOfflineRecoveryJudges().map(({ name, evaluate }) => ({
    name,
    kind: 'LLM',
    direction: 'maximize',
    getModel: getModelFactory(deps.evaluationConnector),
    evaluate: async ({ input, output }) => {
      const round = toEvidence(output);
      if (!round) return { score: null, label: 'n/a', explanation: NO_REPORT_EXPLANATION };
      try {
        return await evaluate({
          round,
          earlierRounds: earlierRounds(input),
          runPrompt: async ({ prompt, input: promptInput, toolName, outputSchema }) =>
            outputSchema.parse(
              await invokeJudge(deps, name, prompt, promptInput, { tool: toolName })
            ),
        });
      } catch (error) {
        return failedJudge(deps, name, error);
      }
    },
  }));
