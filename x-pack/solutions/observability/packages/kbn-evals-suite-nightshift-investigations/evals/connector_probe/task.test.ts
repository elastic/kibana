/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpHandler } from '@kbn/core/public';
import { ConversationRoundStepType, ToolResultType } from '@kbn/agent-builder-common';
import { NIGHTSHIFT_ASSISTANT_AGENT_ID } from '@kbn/nightshift-investigations-plugin/common';
import type { ConnectorProbeExample } from './types';
import { runConnectorProbe } from './task';

const example = {
  input: { question: 'How many errors did checkout log in the last hour?' },
  output: { reference_answer: 'Counts the errors with ES|QL.' },
  metadata: { case_id: 'checkout-errors' },
} as ConnectorProbeExample;

const sse = (...events: Array<{ event: string; data: object }>): string =>
  events.map(({ event, data }) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join('');

const fetchStreaming = (body: string) =>
  jest
    .fn()
    .mockResolvedValue({ response: new Response(body) }) as unknown as jest.Mocked<HttpHandler>;

const roundComplete = {
  event: 'round_complete',
  data: {
    data: {
      round: {
        id: 'round-1',
        trace_id: ['trace-1', 'trace-2'],
        steps: [
          {
            type: ConversationRoundStepType.toolCall,
            tool_call_id: 'call-1',
            tool_id: 'platform.core.execute_esql',
            params: { query: 'FROM logs-* | STATS count = COUNT(*)' },
            results: [
              { tool_result_id: 'result-1', type: ToolResultType.other, data: { count: 42 } },
            ],
          },
        ],
        response: { message: 'Checkout logged 42 errors.' },
      },
    },
  },
};

const conversationCreated = {
  event: 'conversation_created',
  data: { data: { conversation_id: 'conversation-1', title: 'Checkout errors' } },
};

describe('runConnectorProbe', () => {
  it('asks the assistant through the streaming converse route and reads the completed round', async () => {
    const fetch = fetchStreaming(
      sse(
        { event: 'reasoning', data: { data: { reasoning: 'Counting.' } } },
        roundComplete,
        conversationCreated
      )
    );

    const output = await runConnectorProbe(fetch, example, { id: 'eis-google-gemini-4-neon' });

    expect(fetch).toHaveBeenCalledWith('/api/agent_builder/converse/async', {
      method: 'POST',
      version: '2023-10-31',
      body: JSON.stringify({
        agent_id: NIGHTSHIFT_ASSISTANT_AGENT_ID,
        connector_id: 'eis-google-gemini-4-neon',
        input: 'How many errors did checkout log in the last hour?',
      }),
      asResponse: true,
      rawResponse: true,
    });
    expect(output).toMatchObject({
      case_id: 'checkout-errors',
      response: 'Checkout logged 42 errors.',
      conversation_id: 'conversation-1',
      traceId: 'trace-2',
      traceIds: ['trace-1', 'trace-2'],
      tool_call_trajectory: [
        {
          tool_id: 'platform.core.execute_esql',
          params: { query: 'FROM logs-* | STATS count = COUNT(*)' },
          result: '{"count":42}',
        },
      ],
    });
    expect(output.execution_error).toBeUndefined();
    expect(fetch).toHaveBeenLastCalledWith(
      '/internal/nightshift/sandbox/sessions/conversation-1/_finish',
      { method: 'POST', body: JSON.stringify({ reason: 'eval' }) }
    );
  });

  it('records a stream that ends without a completed round as an execution error', async () => {
    const output = await runConnectorProbe(fetchStreaming(sse(conversationCreated)), example, {
      id: 'connector',
    });
    expect(output.execution_error).toBe('The converse stream ended without a round_complete event');
    expect(output.tool_call_trajectory).toEqual([]);
  });

  it('records an error event from the agent as an execution error', async () => {
    const fetch = fetchStreaming(
      sse({
        event: 'error',
        data: { error: { code: 'internalError', message: 'The model is overloaded' } },
      })
    );
    const output = await runConnectorProbe(fetch, example, { id: 'connector' });
    expect(output.execution_error).toBe('The model is overloaded');
  });

  it('releases the sandbox when the SSE stream errors after emitting conversation_created', async () => {
    const fetch = fetchStreaming(
      sse(conversationCreated, {
        event: 'error',
        data: { error: { code: 'internalError', message: 'The model is overloaded' } },
      })
    );
    const output = await runConnectorProbe(fetch, example, { id: 'connector' });
    expect(output.execution_error).toBe('The model is overloaded');
    expect(fetch).toHaveBeenLastCalledWith(
      '/internal/nightshift/sandbox/sessions/conversation-1/_finish',
      { method: 'POST', body: JSON.stringify({ reason: 'eval' }) }
    );
  });
});
