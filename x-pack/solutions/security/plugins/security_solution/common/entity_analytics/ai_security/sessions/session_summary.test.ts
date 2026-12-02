/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  buildSessionIdFields,
  getEmailDomain,
  getSessionDocId,
  getSessionId,
  type AiAgentSessionSummary,
} from './session_summary';

const summary = (
  sessionId: string | undefined,
  processEntityId?: string
): AiAgentSessionSummary => ({
  '@timestamp': '2026-12-01T10:00:00.000Z',
  event: { start: '2026-12-01T10:00:00.000Z' },
  gen_ai: { agent: { id: 'ai_agent:avery@example.org@claude_code', name: 'claude_code' } },
  ...(processEntityId && { process: { entity_id: processEntityId } }),
  ai_agent_session: {
    ...buildSessionIdFields(sessionId, ['endpoint']),
    headless: false,
    permission_prompts_off: false,
    prompts: 0,
    tool_calls: 0,
    commands: 0,
    command_names: [],
    requests: 0,
  },
});

describe('the session summary ID', () => {
  it('is the vendor session ID as given, with no prefix, and absent when the vendor has none', () => {
    expect(getSessionId(summary('3f6c1c1e'))).toBe('3f6c1c1e');
    expect(getSessionId(summary(undefined, 'root-1'))).toBeUndefined();
    expect(summary(undefined).ai_agent_session).not.toHaveProperty('id');
  });

  it('makes a document ID from the tool and the session ID, or the launch process without one', () => {
    expect(getSessionDocId(summary('3f6c1c1e', 'root-1'))).toBe('claude_code:3f6c1c1e');
    expect(getSessionDocId(summary(undefined, 'root-1'))).toBe('claude_code:root-1');
  });
});

describe('the requester domain', () => {
  it('is the lower-cased part after the @, and absent without an address', () => {
    expect(getEmailDomain('Avery.Quinn@Example.ORG')).toBe('example.org');
    expect(getEmailDomain('shyanne@example.net')).toBe('example.net');
    expect(getEmailDomain(undefined)).toBeUndefined();
    expect(getEmailDomain('no-at-sign')).toBeUndefined();
    expect(getEmailDomain('trailing@')).toBeUndefined();
  });
});
