/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ProcessRecord } from '../activity/types';
import { TOOL_PROCESS_RULES } from './endpoint/process_rules';
import { computeGroupSessions, computeLaunchSessions } from './compute_sessions';
import { normaliseClaudeCodeSession, type ClaudeCodeEvent } from './readers/claude_code';
import type { NormalisedGroup } from './readers/types';
import { getSessionId } from './session_summary';

const proc = (overrides: Partial<ProcessRecord> & { entityId: string }): ProcessRecord => ({
  timestamp: '2026-12-01T10:00:00.000Z',
  ancestry: [],
  unorderedArgs: [],
  isDescendant: false,
  hasExec: true,
  ...overrides,
});

const window = { from: '2026-11-01T00:00:00.000Z', to: '2026-12-02T00:00:00.000Z' };
const host = { id: 'host-1', name: 'ci-build-01' };
const now = Date.parse('2026-12-01T12:00:00.000Z');

const event = (overrides: Partial<ClaudeCodeEvent> & { timestamp: string }): ClaudeCodeEvent => ({
  sessionId: 's1',
  email: 'avery@example.org',
  ...overrides,
});

const group = (events: ClaudeCodeEvent[]): NormalisedGroup =>
  normaliseClaudeCodeSession(events) as NormalisedGroup;

describe('normaliseClaudeCodeSession', () => {
  it('counts what the stream reports, and leaves out what it did not', () => {
    const { facts, kind, nativeId, endpointLink } = group([
      event({ timestamp: '2026-12-01T10:00:01.000Z', eventName: 'user_prompt' }),
      event({ timestamp: '2026-12-01T10:00:02.000Z', eventName: 'tool_result', toolName: 'Read' }),
    ]);
    expect(kind).toBe('conversation');
    expect(nativeId).toBe('s1');
    expect(endpointLink).toEqual({ agentName: 'claude_code' });
    expect(facts).toMatchObject({ prompts: 1, toolCalls: 1 });
    // No API request, no Bash command, no prompt text and no mode change: none of these is zero or false.
    expect(facts).not.toHaveProperty('requests');
    expect(facts).not.toHaveProperty('models');
    expect(facts).not.toHaveProperty('commands');
    expect(facts).not.toHaveProperty('firstPrompt');
    expect(facts).not.toHaveProperty('permissionPromptsOff');
  });

  it('says permission prompts were off only when a mode change said so, and keeps the source record', () => {
    const { facts, rootRef } = group([
      event({
        id: 'doc-1',
        index: 'logs-claude_code.events.otel-x',
        timestamp: '2026-12-01T10:00:01.000Z',
      }),
      event({
        timestamp: '2026-12-01T10:00:02.000Z',
        eventName: 'permission_mode_changed',
        toMode: 'bypassPermissions',
      }),
    ]);
    expect(facts.permissionPromptsOff).toBe(true);
    expect(rootRef).toEqual({ index: 'logs-claude_code.events.otel-x', id: 'doc-1' });
  });
});

describe('computeLaunchSessions', () => {
  const ownEvents = [
    proc({
      entityId: 'root',
      sessionId: 's1',
      email: 'avery@example.org',
      name: 'claude',
      documentId: 'launch-doc',
      index: 'logs-endpointspike.events.process-x',
      args: ['claude', '-p', 'fix it', '--dangerously-skip-permissions'],
      commandLine: 'claude -p fix it --dangerously-skip-permissions',
      workingDirectory: '/srv/app',
      entryMetaType: 'sshd',
      interactive: false,
    }),
  ];
  const descendantEvents = [
    proc({
      entityId: 'sh',
      parentEntityId: 'root',
      name: 'bash',
      isDescendant: true,
      timestamp: '2026-12-01T10:00:02.000Z',
    }),
    proc({
      entityId: 'aws',
      parentEntityId: 'sh',
      ancestry: ['sh', 'root'],
      name: 'aws',
      isDescendant: true,
      timestamp: '2026-12-01T10:00:04.000Z',
    }),
  ];
  const base = {
    rules: TOOL_PROCESS_RULES.claude_code,
    linkedToGroups: true,
    window,
    now,
    ownEvents,
    descendantEvents,
    endTimes: new Map([['root', '2026-12-01T10:05:00.000Z']]),
    host,
    userName: 'ec2-user',
  };

  it('joins a launch to the group with the same native session ID and says which kind it is', () => {
    const joined = group([
      event({
        id: 'otel-1',
        index: 'logs-claude_code.events.otel-x',
        timestamp: '2026-12-01T10:00:01.000Z',
        eventName: 'user_prompt',
        promptText: 'fix it',
      }),
    ]);
    const [doc] = computeLaunchSessions({ ...base, groups: new Map([['s1', joined]]) });
    expect(getSessionId(doc)).toBe('s1');
    expect(doc.ai_agent_session.kind).toBe('conversation');
    expect(doc.ai_agent_session.sources).toEqual(['endpoint', 'claude_code']);
    expect(doc.ai_agent_session.source_refs).toEqual({
      endpoint: { index: 'logs-endpointspike.events.process-x', id: 'launch-doc' },
      claude_code: { index: 'logs-claude_code.events.otel-x', id: 'otel-1' },
    });
    expect(doc.ai_agent_session).toMatchObject({
      headless: true,
      permission_prompts_off: true,
      prompts: 1,
      first_prompt: 'fix it',
      requester_email: 'avery@example.org',
      requester_domain: 'example.org',
    });
    expect(doc.gen_ai.agent).toEqual({ name: 'claude_code' });
  });

  it('keeps a launch with no group as a launch, and leaves out what only telemetry can see', () => {
    const [doc] = computeLaunchSessions({ ...base, groups: new Map() });
    expect(doc.ai_agent_session.kind).toBe('endpoint_launch');
    expect(doc.ai_agent_session.sources).toEqual(['endpoint']);
    // Defend saw the launch and its commands, so those counts are observations.
    expect(doc.ai_agent_session).toMatchObject({
      headless: true,
      commands: 1,
      command_names: ['aws'],
    });
    expect(doc.ai_agent_session).not.toHaveProperty('prompts');
    expect(doc.ai_agent_session).not.toHaveProperty('tool_calls');
    expect(doc.ai_agent_session).not.toHaveProperty('requests');
  });

  it('does not join a launch of a tool whose sources carry no session ID Defend carries', () => {
    const joined = group([
      event({ timestamp: '2026-12-01T10:00:01.000Z', eventName: 'user_prompt' }),
    ]);
    const [doc] = computeLaunchSessions({
      ...base,
      linkedToGroups: false,
      groups: new Map([['s1', joined]]),
    });
    expect(doc.ai_agent_session.kind).toBe('endpoint_launch');
    expect(getSessionId(doc)).toBeUndefined();
  });
});

describe('computeGroupSessions', () => {
  it('writes only what the source established: no host, no headless flag, no zero counts', () => {
    const [doc] = computeGroupSessions(
      [group([event({ timestamp: '2026-12-01T10:00:01.000Z', eventName: 'user_prompt' })])],
      () => undefined
    );
    expect(doc).not.toHaveProperty('host');
    expect(doc.ai_agent_session).toMatchObject({
      kind: 'conversation',
      sources: ['claude_code'],
      prompts: 1,
    });
    [
      'headless',
      'permission_prompts_off',
      'commands',
      'command_names',
      'requests',
      'first_prompt',
    ].forEach((field) => expect(doc.ai_agent_session).not.toHaveProperty(field));
  });

  it('keeps a session with no account email, and makes no requester or agent for it', () => {
    const [doc] = computeGroupSessions(
      [
        group([
          { sessionId: 's2', timestamp: '2026-12-01T10:00:01.000Z', eventName: 'user_prompt' },
        ]),
      ],
      () => undefined
    );
    expect(doc.ai_agent_session).not.toHaveProperty('requester_email');
    expect(doc.gen_ai.agent).not.toHaveProperty('id');
  });
});
