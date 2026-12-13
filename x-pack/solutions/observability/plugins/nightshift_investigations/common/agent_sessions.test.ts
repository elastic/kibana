/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { formatAgentSessionFile, parseAgentSessionStarted } from './agent_sessions';

const call = (messages: unknown[], output?: unknown[]) => ({
  name: 'chat model',
  attributes: {
    'gen_ai.input.messages': JSON.stringify(messages),
    ...(output ? { 'gen_ai.output.messages': JSON.stringify(output) } : {}),
  },
});

const text = (role: string, content: string) => ({ role, parts: [{ type: 'text', content }] });

describe('formatAgentSessionFile', () => {
  it('writes each message once as `[AI|Human|Tool] Message: <text>` on one line, without system prompts or span noise', () => {
    const question = text('user', 'Why is\nthe checkout slow?');
    const toolCall = {
      role: 'assistant',
      parts: [{ type: 'tool_call', name: 'bash', arguments: { cmd: 'ls' } }],
    };
    const toolResult = {
      role: 'tool',
      parts: [{ type: 'tool_call_response', response: { stdout: 'a b' } }],
    };

    const file = formatAgentSessionFile({
      traceId: 'abc',
      spans: [
        {
          name: 'invoke_agent',
          '@timestamp': '2026-12-01T10:00:00Z',
          attributes: { k: 'ignored' },
        },
        {
          ...call(
            [text('system', 'secret prompt'), question, toolCall, toolResult],
            [text('assistant', 'It is the database.')]
          ),
          '@timestamp': '2026-12-01T10:00:03Z',
        },
        // The next model call repeats the whole conversation so far.
        {
          ...call([question, toolCall, toolResult, text('assistant', 'It is the database.')]),
          '@timestamp': '2026-12-01T10:00:05Z',
        },
      ],
    });
    const [header, ...messages] = file.trimEnd().split('\n');

    expect(parseAgentSessionStarted(header)).toBe('2026-12-01T10:00:00Z');
    expect(messages).toEqual([
      'Human Message: Why is the checkout slow?',
      'AI Message: tool_call bash {"cmd":"ls"}',
      'Tool Message: {"stdout":"a b"}',
      'AI Message: It is the database.',
    ]);
  });
});
