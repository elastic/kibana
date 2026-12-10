/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  normaliseAgentBuilderTrace,
  normaliseChatGptEnterpriseRun,
  normaliseClaudeDesktopConnection,
  normaliseCodexSession,
  normaliseGoogleAdkRun,
  type SourceDocument,
} from './indexed_sources';

const doc = (source: Record<string, unknown>, id = 'doc'): SourceDocument => ({
  id,
  index: 'idx',
  source,
});

describe('normaliseGoogleAdkRun', () => {
  const session = doc({
    '@timestamp': '2026-12-03T08:00:00Z',
    tags: ['poc-mock'],
    agent: { id: 'adk-agent' },
    session: { id: 'run-1', start: '2026-12-03T07:58:00Z', last_seen: '2026-12-03T08:00:00Z' },
    event: { action: 'session' },
    user: { name: 'requester.one@example.org' },
    model: 'gemini-example',
    content: { prompts: [{ text: 'Export CASE-001' }] },
    google_adk: {
      project_id: 'example-project',
      requester: { email: 'requester.one@example.org', authenticated: true },
      runtime: { email: 'adk-runtime@example.org' },
    },
  });
  const call = (id: string) =>
    doc({
      '@timestamp': '2026-12-03T07:59:00Z',
      session: { id: 'run-1' },
      event: { action: 'tool_call' },
      tool: { name: 'read_case', call: { id } },
    });

  it('uses the deployment name only with Cloud Run runtime evidence', () => {
    const source = { ...session.source, google_adk: { service_name: 'support-agent' } };
    expect(normaliseGoogleAdkRun([{ ...session, source }])?.facts.hostedService).toBeUndefined();
    expect(
      normaliseGoogleAdkRun([
        {
          ...session,
          source: {
            ...source,
            google_adk: {
              ...source.google_adk,
              runtime: { provenance: 'cloud_run_metadata_service_identity' },
            },
          },
        },
      ])?.facts.hostedService
    ).toBe('support-agent');
  });

  it('keeps the requester, the runtime account and the project apart, and counts a tool call once', () => {
    const group = normaliseGoogleAdkRun([session, call('c1'), call('c1')]);
    expect(group).toMatchObject({ source: 'google_adk', kind: 'agent_run', nativeId: 'run-1' });
    expect(group?.facts).toMatchObject({
      requesterEmail: 'requester.one@example.org',
      requesterAuthenticated: true,
      runtimeAccount: 'adk-runtime@example.org',
      tenantId: 'example-project',
      agentId: 'adk-agent',
      toolCalls: 1,
      toolNames: ['read_case'],
      prompts: 1,
      mock: true,
    });
  });
});

describe('normaliseClaudeDesktopConnection', () => {
  it('is a connection with no prompt, no requester and no model, and writes none of them', () => {
    const group = normaliseClaudeDesktopConnection([
      doc({
        '@timestamp': '2026-12-03T08:00:00Z',
        session: { id: 'conn-1' },
        agent: { id: 'install-1' },
        owner: { name: 'avery.example' },
        event: { action: 'tool_call' },
        tool: { name: 'read_file', call: { id: 'c1' } },
      }),
    ]);
    expect(group).toMatchObject({ kind: 'mcp_connection', nativeId: 'conn-1' });
    expect(group?.facts).toMatchObject({ localAccount: 'avery.example', toolCalls: 1 });
    ['prompts', 'firstPrompt', 'requesterEmail', 'models', 'requests'].forEach((field) =>
      expect(group?.facts).not.toHaveProperty(field)
    );
  });
});

describe('normaliseCodexSession', () => {
  it('never takes the creator for the requester', () => {
    const group = normaliseCodexSession([
      doc({
        '@timestamp': '2026-12-03T08:00:00Z',
        session: { id: 'codex-1' },
        creator: { id: 'user-opaque' },
        owner: { name: 'avery.example' },
        event: { action: 'session' },
      }),
    ]);
    expect(group?.facts).toMatchObject({ creator: 'user-opaque', localAccount: 'avery.example' });
    expect(group?.facts).not.toHaveProperty('requesterEmail');
    expect(group?.facts).not.toHaveProperty('prompts');
  });
});

describe('normaliseAgentBuilderTrace', () => {
  const span = (kind: string, extra: Record<string, unknown> = {}, id = kind) =>
    doc(
      {
        '@timestamp': '2026-12-03T08:00:00Z',
        trace_id: 'trace-1',
        attributes: { 'elastic.inference.span.kind': kind, ...extra },
      },
      id
    );

  it('reads the requester from the CHAIN span only and lists the tools that ran, not the ones configured', () => {
    const group = normaliseAgentBuilderTrace([
      span('CHAIN', {
        'gen_ai.conversation.id': 'conv-1',
        'gen_ai.agent.id': 'agent-1',
        'user.name': 'avery.example',
      }),
      span('AGENT', { 'gen_ai.conversation.id': 'conv-1', 'gen_ai.agent.id': 'agent-1' }),
      span('TOOL', { 'gen_ai.tool.name': 'case_lookup' }, 't1'),
      span(
        'LLM',
        {
          'gen_ai.request.model': 'm',
          'gen_ai.usage.input_tokens': 10,
          'gen_ai.usage.output_tokens': 2,
        },
        'l1'
      ),
    ]);
    expect(group).toMatchObject({
      kind: 'conversation',
      nativeId: 'conv-1',
      rootRef: { id: 'CHAIN' },
    });
    // A bare username is the recorded account. It is never put where an email goes.
    expect(group?.facts.requesterEmail).toBeUndefined();
    expect(group?.facts).toMatchObject({
      localAccount: 'avery.example',
      agentId: 'agent-1',
      toolNames: ['case_lookup'],
      requests: 1,
      inputTokens: 10,
    });
  });

  it('has no requester for a default trace, which holds a hash, and is an agent run with no conversation ID', () => {
    const group = normaliseAgentBuilderTrace([
      span('CHAIN', { 'user.hash': 'abc', 'gen_ai.agent.id': 'custom-1' }),
      span('AGENT', { 'gen_ai.agent.id': 'custom-1' }),
    ]);
    expect(group).toMatchObject({ kind: 'agent_run', nativeId: 'trace-1' });
    expect(group?.facts).not.toHaveProperty('requesterEmail');
    expect(group?.facts).not.toHaveProperty('requests');
  });
});

describe('normaliseChatGptEnterpriseRun', () => {
  const event = (action: string, at: string, extra: Record<string, unknown> = {}) =>
    doc(
      {
        '@timestamp': at,
        tags: ['poc-mock'],
        event: { action },
        user: { email: 'jordan.blake@example.org' },
        organization: { id: 'workspace-1' },
        gen_ai: { agent: { id: 'agent-1' } },
        openai_chatgpt_enterprise: {
          custom_agents_log: {
            actor: { type: 'ACCOUNT_USER' },
            event_details: { run_id: 'run-1' },
          },
        },
        ...extra,
      },
      `${action}-${at}`
    );
  const created = event('agent_run_created', '2026-12-07T08:00:00Z', {
    gen_ai: {
      agent: { id: 'agent-1' },
      input: {
        messages: [{ role: 'user', parts: [{ type: 'text', content: 'Summarize the blockers.' }] }],
      },
    },
  });
  const call = (action: string, at: string) =>
    event(action, at, {
      gen_ai: { agent: { id: 'agent-1' }, tool: { name: 'Jira', call: { id: 'call-1' } } },
    });

  it('is an agent run by the workspace account, with the agent, the connector calls and the first prompt', () => {
    const group = normaliseChatGptEnterpriseRun([
      created,
      call('connector_call_requested', '2026-12-07T08:00:07Z'),
      call('connector_call_completed', '2026-12-07T08:00:09Z'),
      event('agent_run_completed', '2026-12-07T08:00:22Z'),
    ]);
    expect(group).toMatchObject({
      source: 'chatgpt_enterprise',
      kind: 'agent_run',
      toolName: 'chatgpt_enterprise',
      nativeId: 'run-1',
      facts: {
        start: '2026-12-07T08:00:00Z',
        end: '2026-12-07T08:00:22Z',
        requesterEmail: 'jordan.blake@example.org',
        requesterAuthenticated: true,
        agentId: 'agent-1',
        tenantId: 'workspace-1',
        prompts: 1,
        firstPrompt: 'Summarize the blockers.',
        toolNames: ['Jira'],
        mock: true,
      },
    });
    // A requested call and its completion are one call.
    expect(group?.facts.toolCalls).toBe(1);
    // Nothing the log doesn't carry is written.
    expect(group?.facts).not.toHaveProperty('models');
    expect(group?.facts).not.toHaveProperty('inputTokens');
    expect(group?.facts).not.toHaveProperty('localAccount');
  });

  it('has no agent ID when the events carry none, so the asset is the account', () => {
    const bare = event('agent_run_completed', '2026-12-07T08:00:22Z', { gen_ai: {} });
    expect(normaliseChatGptEnterpriseRun([bare])?.facts).not.toHaveProperty('agentId');
  });

  it('is nothing without a run ID', () => {
    expect(
      normaliseChatGptEnterpriseRun([doc({ '@timestamp': '2026-12-07T08:00:00Z' })])
    ).toBeUndefined();
  });
});
