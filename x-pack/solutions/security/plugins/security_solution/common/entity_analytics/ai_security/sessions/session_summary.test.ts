/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  buildSessionIdFields,
  getEmailDomain,
  getSessionId,
  type AiAgentSessionSummary,
} from './session_summary';

const summary = (
  sessionId: string | undefined,
  processEntityId?: string
): AiAgentSessionSummary => ({
  '@timestamp': '2026-12-01T10:00:00.000Z',
  event: { start: '2026-12-01T10:00:00.000Z' },
  gen_ai: { agent: { name: 'claude_code' } },
  ...(processEntityId && { process: { entity_id: processEntityId } }),
  ai_agent_session: buildSessionIdFields(
    sessionId,
    sessionId ? 'conversation' : 'endpoint_launch',
    ['endpoint']
  ),
});

describe('the session summary ID', () => {
  it('is the native ID as given, with no prefix, and absent for a launch with none', () => {
    expect(getSessionId(summary('3f6c1c1e'))).toBe('3f6c1c1e');
    expect(getSessionId(summary(undefined, 'root-1'))).toBeUndefined();
    expect(summary(undefined).ai_agent_session).not.toHaveProperty('id');
  });

  it('carries the kind, and source references only when a reader gave some', () => {
    expect(summary('s1').ai_agent_session.kind).toBe('conversation');
    expect(summary(undefined, 'root-1').ai_agent_session.kind).toBe('endpoint_launch');
    expect(summary('s1').ai_agent_session).not.toHaveProperty('source_refs');
    expect(
      buildSessionIdFields('s1', 'conversation', ['claude_code'], {
        claude_code: { index: 'i', id: 'd' },
      }).source_refs
    ).toEqual({ claude_code: { index: 'i', id: 'd' } });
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
