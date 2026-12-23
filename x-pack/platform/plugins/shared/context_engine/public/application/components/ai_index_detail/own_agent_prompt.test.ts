/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildOwnAgentPrompt } from './own_agent_prompt';

describe('buildOwnAgentPrompt', () => {
  const params = {
    aiIndexId: 'my-ai-index',
    kibanaUrl: 'https://my-kibana.example.com',
    isMemoryEnabled: true,
  };

  it('substitutes the AI index id and the Kibana URL', () => {
    const prompt = buildOwnAgentPrompt(params);

    expect(prompt).toContain('using the "my-ai-index" AI index in Elastic Context Engine');
    expect(prompt).toContain('Base URL: `https://my-kibana.example.com`');
    expect(prompt).toContain('GET /api/context_engine/ai_index/my-ai-index');
  });

  it('calls the HTTP API with an API key, not MCP or the CLI', () => {
    const prompt = buildOwnAgentPrompt(params);

    expect(prompt).toContain('Authorization: ApiKey <key>');
    expect(prompt).toContain('Do not use MCP or the Elastic CLI');
    expect(prompt).not.toContain('platform_context_engine_');
    expect(prompt).not.toContain('/api/agent_builder/mcp');
  });

  it('saves every round from code without blocking the answer', () => {
    const prompt = buildOwnAgentPrompt(params);

    expect(prompt).toContain('POST /api/context_engine/memory/_save_event');
    expect(prompt).toContain('Never delay or block the answer');
  });

  it('adds recall, remember and forget tools that the model calls', () => {
    const prompt = buildOwnAgentPrompt(params);

    expect(prompt).toContain('The agent gets `recall`, `remember` and `forget` tools');
    expect(prompt).toContain(
      '"include": ["ai_index:my-ai-index", "session_memory", "session_events"]'
    );
    expect(prompt).toContain('POST /api/context_engine/memory/_remember');
    expect(prompt).toContain('POST /api/context_engine/memory/_forget');
    expect(prompt).toContain(
      '{ "items": [{ "source": "session_memory", "id": "<memory id>" }, { "source": "ai_index:my-ai-index", "id": "<knowledge id>" }] }'
    );
    expect(prompt).not.toContain('"ids":');
    expect(prompt).toContain('do not record personal details or individual user preferences');
  });

  it('guards mixed forget against invalid sources, invented ids and unauthorized shared deletes', () => {
    const prompt = buildOwnAgentPrompt(params);

    expect(prompt).toContain('`session_events` and wildcards like `ai_index:*` are invalid');
    expect(prompt).toContain(
      'Deleting an `ai_index:my-ai-index` item removes it for everyone who uses this index, so only pass one when the user explicitly asks to delete that shared knowledge.'
    );
    expect(prompt).toContain(
      'In a many-user app, restrict the tool to `"session_memory"` unless the current end user is authorized to delete shared knowledge.'
    );
    expect(prompt).toContain(
      'On `_forget`, `user_id` applies only to `session_memory` items: AI index knowledge indicators are shared across all users.'
    );
    expect(prompt).toContain('Forgetting does not remove derived data in other stores');
  });

  it('sends user_id from code only when the app has many users', () => {
    const prompt = buildOwnAgentPrompt(params);

    expect(prompt).toContain('**One user**, the owner of the API key: do not send `user_id`.');
    expect(prompt).toContain('It does not need to be a Kibana user.');
    expect(prompt).toContain('Never make `user_id` a tool parameter');
    expect(prompt).toContain('(`contextEngine:manage_memory`)');
  });

  it('saves the first memory without user_id, so the Kibana page sees it', () => {
    const prompt = buildOwnAgentPrompt(params);

    expect(prompt).toContain('without `user_id` even if the app has many users');
  });

  it('saves the first memory by hand, so the Kibana page sees the agent', () => {
    const prompt = buildOwnAgentPrompt(params);

    expect(prompt).toContain(
      'save the first memory through the new `remember` wrapper, called directly by you, not by the model'
    );
    expect(prompt).toContain('The Kibana page confirms when this memory arrives.');
  });

  it('sends only the round, with stable ids, and retries saves but not remember', () => {
    const prompt = buildOwnAgentPrompt(params);

    expect(prompt).toContain('Send only the messages of this round.');
    expect(prompt).toContain('Keep event ids stable');
    expect(prompt).toContain('On 429 or a 5xx response, retry with backoff.');
    expect(prompt).toContain('Do not retry `_remember` on its own');
  });

  it('drops memory ids the model invents', () => {
    const prompt = buildOwnAgentPrompt(params);

    expect(prompt).toContain(
      'Send `id` only when it came from a `remember` result or a `session_memory` result of `recall`.'
    );
  });

  it('asks what the index covers in Step 1 when it has no description', () => {
    const prompt = buildOwnAgentPrompt(params);

    expect(prompt).toContain('If it is empty or missing, ask the user now what the index covers.');
  });

  it('warns that the test conversation is saved for good', () => {
    const prompt = buildOwnAgentPrompt(params);

    expect(prompt).toContain('This conversation is saved like any other and cannot be removed');
  });

  it('only searches the AI index with memory off', () => {
    const prompt = buildOwnAgentPrompt({ ...params, isMemoryEnabled: false });

    expect(prompt).toContain('The agent gets a `recall` tool');
    expect(prompt).toContain('"include": ["ai_index:my-ai-index"]');
    expect(prompt).not.toContain('_save_event');
    expect(prompt).not.toContain('_remember');
    expect(prompt).not.toContain('_forget');
    expect(prompt).not.toContain('save the first memory');
    expect(prompt).not.toContain('user_id');
  });
});
