/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MessageRole, type BoundInferenceClient } from '@kbn/inference-common';
import * as tracing from '../../utils/tracing';
import { modelConnectorTarget } from './model_connector_target';
import { customTarget } from './custom_target';
import type { ConversationHistoryTurn } from './types';

const RUN_KEY = {
  execution_id: 'exec',
  experiment_id: 'experiment',
  dataset_id: 'dataset',
  model: 'model',
  example_id: 'example-1',
  repetition: 0,
};

const history = [
  {
    turnId: 't1',
    message: 'What is Elasticsearch?',
    reply: 'A database.',
    referenceReply: 'A search engine.',
  },
];

const createInferenceClient = () => {
  const chatComplete = jest.fn().mockResolvedValue({
    content: 'Elastic.',
    tokens: { prompt: 10, completion: 2, total: 12 },
  });
  return { chatComplete, client: { chatComplete } as unknown as BoundInferenceClient };
};

const send = async (
  target: ReturnType<typeof modelConnectorTarget>,
  turns: ConversationHistoryTurn[] = history
) => {
  const session = await target.startConversation({ runKey: RUN_KEY, conversationId: 'default' });
  return session.sendTurn({
    turnId: 't2',
    message: 'Who makes it?',
    history: turns,
    signal: new AbortController().signal,
  });
};

describe('modelConnectorTarget', () => {
  it('sends the agent replies as history in live mode', async () => {
    const { chatComplete, client } = createInferenceClient();

    const result = await send(
      modelConnectorTarget({ inferenceClient: client, system: 'Be brief.' })
    );

    expect(chatComplete).toHaveBeenCalledWith(
      expect.objectContaining({
        system: 'Be brief.',
        messages: [
          { role: MessageRole.User, content: 'What is Elasticsearch?' },
          { role: MessageRole.Assistant, content: 'A database.' },
          { role: MessageRole.User, content: 'Who makes it?' },
        ],
      })
    );
    expect(result).toMatchObject({
      status: 'completed',
      reply: 'Elastic.',
      usage: { inputTokens: 10, outputTokens: 2 },
    });
  });

  it('sends the reference replies as history in fixed-history mode', async () => {
    const { chatComplete, client } = createInferenceClient();

    await send(modelConnectorTarget({ inferenceClient: client, mode: 'fixed_history' }));

    expect(chatComplete.mock.calls[0][0].messages[1]).toEqual({
      role: MessageRole.Assistant,
      content: 'A search engine.',
    });
  });

  it('keeps the trace of a model call that fails', async () => {
    const { chatComplete, client } = createInferenceClient();
    chatComplete.mockRejectedValue(new Error('HTTP 502'));
    const getTraceId = jest.spyOn(tracing, 'getCurrentTraceId').mockReturnValue('trace-1');

    const result = await send(modelConnectorTarget({ inferenceClient: client }));
    getTraceId.mockRestore();

    expect(result).toEqual({
      status: 'failed',
      error: 'HTTP 502',
      steps: [],
      traceIds: ['trace-1'],
      prompts: [],
    });
  });

  it('refuses fixed-history turns whose earlier turns have no reference reply', async () => {
    const { client } = createInferenceClient();

    await expect(
      send(modelConnectorTarget({ inferenceClient: client, mode: 'fixed_history' }), [
        { turnId: 't1', message: 'hi', reply: 'hello' },
      ])
    ).rejects.toThrow('reference_reply for turn "t1"');
  });
});

describe('customTarget', () => {
  it('wraps an external agent and records its conversation id', async () => {
    const sendTurn = jest.fn().mockResolvedValue({ reply: 'pong', traceIds: ['abc'] });
    const target = customTarget({
      name: 'external',
      start: async () => ({ targetConversationId: 'ext-1' }),
      sendTurn,
    });

    const session = await target.startConversation({ runKey: RUN_KEY, conversationId: 'default' });
    const result = await session.sendTurn({
      turnId: 't1',
      message: 'ping',
      history: [],
      signal: new AbortController().signal,
    });

    expect(session.targetConversationId).toBe('ext-1');
    expect(sendTurn).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'ping', targetConversationId: 'ext-1', runKey: RUN_KEY })
    );
    expect(result).toEqual({
      status: 'completed',
      reply: 'pong',
      steps: [],
      traceIds: ['abc'],
      prompts: [],
    });
  });
});
