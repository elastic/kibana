/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { defer, lastValueFrom, tap, toArray } from 'rxjs';
import type { HttpHandler } from '@kbn/core/public';
import type { ConversationRound } from '@kbn/agent-builder-common';
import { ChatEventType } from '@kbn/agent-builder-common';
import type { EvalConnector } from '@kbn/evals';
import { MAX_TEXT_LENGTH } from '@kbn/significant-events-schema';
import { NIGHTSHIFT_ASSISTANT_AGENT_ID } from '@kbn/nightshift-investigations-plugin/common';
import { httpResponseIntoObservable } from '@kbn/sse-utils-client';
import { releaseEvalSandbox } from '../investigation/release_sandbox';
import { extractToolCallTrajectory } from '../investigation/tool_call_trajectory';
import type { ConnectorProbeExample, ConnectorProbeTaskOutput } from './types';

/** The parts of the converse stream's events a probe reads. */
interface ConverseStreamEvent {
  [key: string]: unknown;
  type: string;
  data?: {
    round?: Pick<ConversationRound, 'steps' | 'response' | 'trace_id'>;
    conversation_id?: string;
  };
}

/**
 * Runs one `converse` round and collects its events. The streaming route sends keep-alives, so a
 * slow model is not cut off by the client's 300 second wait for the synchronous route's headers.
 */
const converse = (
  fetch: HttpHandler,
  body: string,
  onConversationId?: (conversationId: string) => void
): Promise<ConverseStreamEvent[]> =>
  lastValueFrom(
    defer(() =>
      fetch('/api/agent_builder/converse/async', {
        method: 'POST',
        version: '2023-10-31',
        body,
        asResponse: true,
        rawResponse: true,
      })
    ).pipe(
      httpResponseIntoObservable<ConverseStreamEvent>(),
      tap((event) => {
        if (
          (event.type === ChatEventType.conversationCreated ||
            event.type === ChatEventType.conversationUpdated) &&
          event.data?.conversation_id
        ) {
          onConversationId?.(event.data.conversation_id);
        }
      }),
      toArray()
    )
  );

/** Asks the Nightshift assistant one probe question in a fresh conversation. */
export const runConnectorProbe = async (
  fetch: HttpHandler,
  example: ConnectorProbeExample,
  connector: Pick<EvalConnector, 'id'>
): Promise<ConnectorProbeTaskOutput> => {
  const {
    input: { question },
    metadata: { case_id: caseId },
  } = example;
  const started = Date.now();
  let conversationId: string | undefined;
  try {
    const events = await converse(
      fetch,
      JSON.stringify({
        agent_id: NIGHTSHIFT_ASSISTANT_AGENT_ID,
        connector_id: connector.id,
        input: question,
      }),
      (id) => {
        conversationId = id;
      }
    );
    conversationId ??= events.find(
      ({ type }) =>
        type === ChatEventType.conversationCreated || type === ChatEventType.conversationUpdated
    )?.data?.conversation_id;
    const round = events.find(({ type }) => type === ChatEventType.roundComplete)?.data?.round;
    if (!round) throw new Error('The converse stream ended without a round_complete event');
    const traceIds = (
      typeof round.trace_id === 'string' ? [round.trace_id] : (round.trace_id ?? [])
    ).filter(Boolean);
    return {
      case_id: caseId,
      query: question,
      response: round.response.message,
      conversation_id: conversationId,
      traceId: traceIds.at(-1),
      traceIds,
      duration_ms: Date.now() - started,
      tool_call_trajectory: extractToolCallTrajectory([{ steps: round.steps }]).map((step) => ({
        ...step,
        result: step.result.slice(0, MAX_TEXT_LENGTH),
      })),
    };
  } catch (error) {
    return {
      case_id: caseId,
      query: question,
      duration_ms: Date.now() - started,
      tool_call_trajectory: [],
      execution_error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    await releaseEvalSandbox(fetch, conversationId);
  }
};
