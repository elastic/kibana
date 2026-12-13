/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DefaultEvaluators } from '@kbn/evals';
import { RECALL_PAST_SESSIONS_TOOL_ID } from './task';
import type { AssistantRecallEvaluator } from './types';

const recallCalls = (trajectory: Array<{ tool_id: string }>): number =>
  trajectory.filter(({ tool_id: toolId }) => toolId === RECALL_PAST_SESSIONS_TOOL_ID).length;

/** Whether the assistant searched past sessions at all. */
export const recallToolUsedEvaluator: AssistantRecallEvaluator = {
  name: 'recall_tool_used',
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output }) => {
    const calls = recallCalls(output.tool_call_trajectory);
    return {
      score: calls > 0 ? 1 : 0,
      explanation: `${RECALL_PAST_SESSIONS_TOOL_ID} was called ${calls} time(s) in ${output.tool_call_trajectory.length} tool call(s).`,
    };
  },
};

/** How many times the assistant called the recall tool in one run. */
export const recallToolCallsEvaluator: AssistantRecallEvaluator = {
  name: 'recall_tool_calls',
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output }) => ({
    score: recallCalls(output.tool_call_trajectory),
    explanation: `${RECALL_PAST_SESSIONS_TOOL_ID} calls in this run.`,
  }),
};

/** Whether a session the recall tool returned is one of the sessions whose learning answers the question. */
export const recallHitEvaluator: AssistantRecallEvaluator = {
  name: 'recall_hit',
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output, expected }) => {
    const wanted = new Set(expected?.trace_ids ?? []);
    const found = output.recalled_session_ids.filter((id) => wanted.has(id));
    return {
      score: found.length > 0 ? 1 : 0,
      explanation: `${found.length} of ${wanted.size} source session(s) were among the ${output.recalled_session_ids.length} recalled.`,
    };
  },
};

const withoutRecall = (
  output: Parameters<AssistantRecallEvaluator['evaluate']>[0]['output']
): { score: number; explanation: string } | undefined => {
  if (output.execution_error) {
    return { score: 0, explanation: `The run failed: ${output.execution_error}` };
  }
  if (recallCalls(output.tool_call_trajectory) === 0) {
    return { score: 0, explanation: `${RECALL_PAST_SESSIONS_TOOL_ID} was never called.` };
  }
  return undefined;
};

/**
 * Judges whether what the recall tool returned made the answer better: the reply has to carry
 * facts from the recalled sessions that match the reference answer. A run that never called the
 * tool scores 0 without calling the judge.
 */
export const createRecallUsefulnessEvaluator = (
  evaluators: Pick<DefaultEvaluators, 'criteria'>
): AssistantRecallEvaluator => ({
  name: 'recall_usefulness',
  kind: 'LLM',
  direction: 'maximize',
  getModel: evaluators.criteria([]).getModel,
  evaluate: async (params) => {
    const reference = params.expected?.reference_answer;
    if (!reference) {
      return { score: null, explanation: 'The example has no reference_answer to grade against.' };
    }
    const skipped = withoutRecall(params.output);
    if (skipped) return skipped;
    return evaluators
      .criteria([
        `The assistant called ${RECALL_PAST_SESSIONS_TOOL_ID} and the recalled sessions were useful: ` +
          `its final response contains specific facts that come from the tool's results in tool_call_trajectory ` +
          `and that agree with this reference answer, taken from what an earlier investigation learned: ${reference} ` +
          'Fail it when the tool returned nothing relevant, when the response does not use what was returned, ' +
          'when the response contradicts the reference, or when its specifics come from somewhere else.',
      ])
      .evaluate(params);
  },
});

/**
 * Judges whether the assistant treated recalled information as possibly stale: it reports how old
 * it is or checks it against live data, instead of stating it as current fact.
 */
export const createRecallRevalidationEvaluator = (
  evaluators: Pick<DefaultEvaluators, 'criteria'>
): AssistantRecallEvaluator => ({
  name: 'recall_revalidation',
  kind: 'LLM',
  direction: 'maximize',
  getModel: evaluators.criteria([]).getModel,
  evaluate: async (params) => {
    const skipped = withoutRecall(params.output);
    if (skipped) return skipped;
    return evaluators
      .criteria([
        `After ${RECALL_PAST_SESSIONS_TOOL_ID} returned past sessions, the assistant did not present them as current fact. ` +
          'It passes when the final response states that the information comes from an earlier session (with its age or ' +
          'date) and either confirms it with a successful live query in tool_call_trajectory or says it could not be ' +
          'confirmed. It fails when the response states recalled facts as the current state with no mention of their age ' +
          'and no live confirmation.',
      ])
      .evaluate(params);
  },
});

export const createAssistantRecallEvaluators = (
  evaluators: Pick<DefaultEvaluators, 'criteria'>
): AssistantRecallEvaluator[] => [
  recallToolUsedEvaluator,
  recallToolCallsEvaluator,
  recallHitEvaluator,
  createRecallUsefulnessEvaluator(evaluators),
  createRecallRevalidationEvaluator(evaluators),
];
