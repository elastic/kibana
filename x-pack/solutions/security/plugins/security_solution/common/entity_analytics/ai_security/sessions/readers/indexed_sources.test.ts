/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  normaliseAgentBuilderTrace,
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
