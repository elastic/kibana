/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpHandler } from '@kbn/core/public';
import { isToolCallStep } from '@kbn/agent-builder-common';
import type { ConversationRound } from '@kbn/agent-builder-common';
import type { EvalConnector } from '@kbn/evals';
import { MAX_TEXT_LENGTH } from '@kbn/significant-events-schema';
import { NIGHTSHIFT_ASSISTANT_AGENT_ID } from '@kbn/nightshift-investigations-plugin/common';
import { extractToolCallTrajectory } from '../investigation/tool_call_trajectory';
import type { AssistantRecallExample, AssistantRecallTaskOutput } from './types';

export const RECALL_PAST_SESSIONS_TOOL_ID = 'nightshift_recall_past_sessions';

interface ConverseResponse {
  conversation_id: string;
  trace_id?: string;
  steps: ConversationRound['steps'];
  response: { message: string };
}

const SESSION_ID = /"session_id":\s*"([0-9a-f]{32})"/g;

/** Session ids in the results of the recall tool, read before the results are cut for scoring. */
export const extractRecalledSessionIds = (steps: ConversationRound['steps']): string[] => [
  ...new Set(
    steps
      .filter(isToolCallStep)
      .filter(({ tool_id: toolId }) => toolId === RECALL_PAST_SESSIONS_TOOL_ID)
      .flatMap(({ results }) =>
        [...JSON.stringify(results).matchAll(SESSION_ID)].map(([, id]) => id)
      )
  ),
];

/** Asks the Nightshift assistant one question in a fresh conversation. */
export const runAssistantQuestion = async (
  fetch: HttpHandler,
  example: AssistantRecallExample,
  connector: Pick<EvalConnector, 'id'>,
  agentId: string = NIGHTSHIFT_ASSISTANT_AGENT_ID
): Promise<AssistantRecallTaskOutput> => {
  const question = example.input?.question ?? '';
  const caseId = example.metadata?.case_id ?? 'unknown';
  const started = Date.now();
  try {
    const {
      conversation_id: conversationId,
      trace_id: traceId,
      steps,
      response,
    } = await fetch<ConverseResponse>('/api/agent_builder/converse', {
      method: 'POST',
      version: '2023-10-31',
      body: JSON.stringify({
        agent_id: agentId,
        connector_id: connector.id,
        input: question,
      }),
    });
    return {
      case_id: caseId,
      query: question,
      response: response.message,
      conversation_id: conversationId,
      traceId,
      duration_ms: Date.now() - started,
      tool_call_trajectory: extractToolCallTrajectory([{ steps }]).map((step) => ({
        ...step,
        result: step.result.slice(0, MAX_TEXT_LENGTH),
      })),
      recalled_session_ids: extractRecalledSessionIds(steps),
    };
  } catch (error) {
    return {
      case_id: caseId,
      query: question,
      duration_ms: Date.now() - started,
      tool_call_trajectory: [],
      recalled_session_ids: [],
      execution_error: error instanceof Error ? error.message : String(error),
    };
  }
};
