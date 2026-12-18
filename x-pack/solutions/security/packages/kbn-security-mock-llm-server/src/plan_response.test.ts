/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { extractIds } from './extract_ids';
import { getRequestKey, planResponse } from './plan_response';
import { createRandomSource } from './random';
import type { ChatCompletionRequest, ChatTool } from './types';

const summaryTool: ChatTool = {
  type: 'function',
  function: {
    name: 'investigation_summary',
    parameters: { type: 'object', properties: { summary: { type: 'string' } } },
  },
};

const searchTool: ChatTool = {
  type: 'function',
  function: { name: 'search_alerts', parameters: { type: 'object', properties: {} } },
};

const random = createRandomSource(42);

describe('extractIds', () => {
  it('finds triage, Attack Discovery and JSON ids and skips placeholders', () => {
    const text = [
      'Each alert is wrapped in an <alert id="..."> block.',
      '<alert id="abc">',
      '_id,def',
      '{"_id": "ghi"}',
      '<alert id="abc">',
    ].join('\n');

    expect(extractIds(text)).toEqual(['abc', 'def', 'ghi']);
  });

  it('finds the ids in earlier insights, which is all the Attack Discovery refine step sends', () => {
    const text = [
      'Schema: {"alertIds":{"type":"array","items":{"type":"string"}}}',
      '```json',
      JSON.stringify({ insights: [{ alertIds: ['a1', 'a2'] }, { alertIds: ['a3'] }] }, null, 2),
      '```',
    ].join('\n');

    expect(extractIds(text)).toEqual(['a1', 'a2', 'a3']);
  });
});

describe('getRequestKey', () => {
  const forced = (content: string): ChatCompletionRequest => ({
    messages: [{ role: 'user', content }],
    tools: [summaryTool],
    tool_choice: { type: 'function', function: { name: 'investigation_summary' } },
  });

  it('keys on the tool and the alert ids, whatever their order or the prompt around them', () => {
    expect(getRequestKey(forced('<alert id="a2">x</alert><alert id="a1">y</alert>'))).toBe(
      getRequestKey(forced('Now: <alert id="a1">z</alert><alert id="a2">w</alert>'))
    );
    expect(getRequestKey(forced('<alert id="a1">x</alert>'))).not.toBe(
      getRequestKey(forced('<alert id="a2">x</alert>'))
    );
  });

  it('keys on the prompt when it cites no alert ids', () => {
    expect(getRequestKey(forced('Summarize A'))).not.toBe(getRequestKey(forced('Summarize B')));
  });
});

describe('planResponse', () => {
  it('answers a forced tool choice with that tool', () => {
    const request: ChatCompletionRequest = {
      messages: [{ role: 'user', content: 'Summarize' }],
      tools: [searchTool, summaryTool],
      tool_choice: { type: 'function', function: { name: 'investigation_summary' } },
    };

    expect(planResponse(request, random)).toEqual({
      kind: 'tool_call',
      name: 'investigation_summary',
      arguments: { summary: expect.any(String) },
    });
  });

  it('answers `required` with the first tool', () => {
    const request: ChatCompletionRequest = {
      messages: [{ role: 'user', content: 'Summarize' }],
      tools: [summaryTool],
      tool_choice: 'required',
    };

    expect(planResponse(request, random)).toMatchObject({
      kind: 'tool_call',
      name: 'investigation_summary',
    });
  });

  it('answers optional tools with text, which ends an agent loop', () => {
    const request: ChatCompletionRequest = {
      messages: [{ role: 'user', content: 'Investigate' }],
      tools: [searchTool],
      tool_choice: 'auto',
    };

    expect(planResponse(request, random)).toEqual({ kind: 'text', content: expect.any(String) });
  });

  it('answers an Attack Discovery prompt with fenced insights for the prompt alerts', () => {
    const request: ChatCompletionRequest = {
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Return JSON with insights for these alerts:' },
            { type: 'text', text: '_id,alert-a\nhost.name,h1\n\n_id,alert-b\nhost.name,h2' },
          ],
        },
      ],
    };

    const planned = planResponse(request, random);
    expect(planned.kind).toBe('attack_discovery');

    const content = planned.kind === 'attack_discovery' ? planned.content : '';
    const json = content.match(/```json\s*([\s\S]*?)\s*```/)?.[1] ?? '';
    expect(JSON.parse(json)).toEqual({
      insights: [
        expect.objectContaining({
          alertIds: ['alert-a', 'alert-b'],
          title: expect.any(String),
          summaryMarkdown: expect.any(String),
          detailsMarkdown: expect.any(String),
        }),
      ],
    });
  });
});
