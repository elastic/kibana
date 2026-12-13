/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { timeoutSignal } from '@kbn/std';
import type { HttpHandler } from '@kbn/core/public';
import type { ConversationRound } from '@kbn/agent-builder-common';
import type { EvalConnector } from '@kbn/evals';
import { NIGHTSHIFT_TRACE_SEARCH_AGENT_ID } from '@kbn/nightshift-investigations-plugin/common';
import type { TraceRecallExample, TraceRecallTaskOutput } from './types';

interface ConverseResponse {
  conversation_id: string;
  trace_id?: string;
  steps: ConversationRound['steps'];
  response: { message: string };
}

const TRACE_ID = /\b[0-9a-f]{32}\b/g;

/** The most traces the agent may return; extra ids in its answer are ignored. */
export const MAX_RETURNED_TRACES = 5;

/** Trace ids in the agent's answer, deduplicated, in order of appearance, at most five. */
export const parseTraceIds = (message: string): string[] =>
  [...new Set(message.toLowerCase().match(TRACE_ID) ?? [])].slice(0, MAX_RETURNED_TRACES);

/** Asks the trace search agent where one learning came from, in a fresh conversation. */
export const runTraceSearch = async (
  fetch: HttpHandler,
  example: TraceRecallExample,
  connector: Pick<EvalConnector, 'id'>,
  timeoutMs: number
): Promise<TraceRecallTaskOutput> => {
  const caseId = example.metadata?.case_id ?? 'unknown';
  const started = Date.now();
  try {
    const deadline = timeoutSignal(timeoutMs);
    try {
      const {
        conversation_id: conversationId,
        trace_id: traceId,
        steps,
        response,
      } = await fetch<ConverseResponse>('/api/agent_builder/converse', {
        method: 'POST',
        version: '2023-10-31',
        signal: deadline,
        body: JSON.stringify({
          agent_id: NIGHTSHIFT_TRACE_SEARCH_AGENT_ID,
          connector_id: connector.id,
          input: example.input?.question ?? '',
        }),
      });
      return {
        case_id: caseId,
        trace_ids: parseTraceIds(response.message),
        response: response.message,
        conversation_id: conversationId,
        traceId,
        duration_ms: Date.now() - started,
        tool_calls: steps.filter(({ type }) => type === 'tool_call').length,
      };
    } finally {
      deadline.dispose();
    }
  } catch (error) {
    return {
      case_id: caseId,
      trace_ids: [],
      duration_ms: Date.now() - started,
      tool_calls: 0,
      execution_error: error instanceof Error ? error.message : String(error),
    };
  }
};
