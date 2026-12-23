/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildCodingAgentPrompt } from './coding_agent_prompt';

describe('buildCodingAgentPrompt', () => {
  const params = {
    aiIndexId: 'my-ai-index',
    kibanaUrl: 'https://my-kibana.example.com',
    isMemoryEnabled: true,
  };

  it('substitutes the AI index id and the Kibana URL', () => {
    const prompt = buildCodingAgentPrompt(params);

    expect(prompt).toContain('# You are connecting yourself to the "my-ai-index" AI index');
    expect(prompt).toContain('Base URL: `https://my-kibana.example.com`');
    expect(prompt).toContain('GET /api/context_engine/ai_index/my-ai-index');
  });

  it('calls the HTTP API with an API key from the environment, not MCP', () => {
    const prompt = buildCodingAgentPrompt(params);

    expect(prompt).toContain('`Authorization: ApiKey <key>`');
    expect(prompt).toContain('as `$KIBANA_API_KEY` in the command');
    expect(prompt).not.toContain('platform_context_engine_');
    expect(prompt).not.toContain('/api/agent_builder/mcp');
    expect(prompt).not.toContain('mcp-remote');
  });

  it('asks for a restart with a hidden key prompt when the key is unset', () => {
    const prompt = buildCodingAgentPrompt(params);

    expect(prompt).toContain(
      'You only see environment variables that were set before you started.'
    );
    expect(prompt).toContain('read -rs "KIBANA_API_KEY?Paste your Kibana API key: "');
  });

  it('does not change the project code and never sends user_id', () => {
    const prompt = buildCodingAgentPrompt(params);

    expect(prompt).toContain("Do not change this project's code");
    expect(prompt).toContain('Do not send `user_id`');
  });

  it('saves a first memory and writes recall and remember rules, with memory on', () => {
    const prompt = buildCodingAgentPrompt(params);

    expect(prompt).toContain(
      '"include": ["ai_index:my-ai-index", "session_memory", "session_events"]'
    );
    expect(prompt).toContain('POST /api/context_engine/memory/_remember');
    expect(prompt).toContain('"session_id": "<one random UUID per session>"');
    expect(prompt).toContain('POST /api/context_engine/memory/_forget');
    expect(prompt).toContain(
      '{ "items": [{ "source": "session_memory", "id": "<memory id>" }, { "source": "ai_index:my-ai-index", "id": "<knowledge id>" }] }'
    );
    expect(prompt).not.toContain('"ids":');
    expect(prompt).toContain('`session_events` and wildcards like `ai_index:*` are invalid');
    expect(prompt).toContain(
      'Only call `_forget` on an `ai_index:my-ai-index` item when the user explicitly asks to delete that shared knowledge (it removes it for everyone).'
    );
    expect(prompt).toContain('## Step 3: Save the first memory');
    expect(prompt).toContain('Ask the user for one thing about this project');
    expect(prompt).toContain('## Step 4: Keep using it in later sessions');
    expect(prompt).toContain('save it with `_remember`');
    expect(prompt).toContain('Show the section to the user and ask before you write it.');
  });

  it('only searches the AI index, with memory off', () => {
    const prompt = buildCodingAgentPrompt({ ...params, isMemoryEnabled: false });

    expect(prompt).toContain('"include": ["ai_index:my-ai-index"]');
    expect(prompt).not.toContain('_remember');
    expect(prompt).not.toContain('_forget');
    expect(prompt).not.toContain('Save the first memory');
    expect(prompt).toContain('## Step 3: Keep using it in later sessions');
  });
});
