/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ProcessRecord } from '../activity/types';
import { claudeCodeAdapter, cursorAdapter, type TelemetryEvent } from './adapters';
import { computeInstallSessions, computeTelemetrySessions } from './compute_sessions';
import { getSessionDocId, getSessionId } from './session_summary';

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

const telemetry = (events: Array<Partial<TelemetryEvent> & { timestamp: string }>) =>
  new Map<string, TelemetryEvent[]>([
    ['s1', events.map((event) => ({ sessionId: 's1', email: 'avery@example.org', ...event }))],
  ]);

describe('computeInstallSessions', () => {
  const ownEvents = [
    proc({
      entityId: 'root',
      sessionId: 's1',
      email: 'avery@example.org',
      name: 'claude',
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
      entityId: 'env',
      parentEntityId: 'sh',
      ancestry: ['sh', 'root'],
      name: 'env',
      isDescendant: true,
      timestamp: '2026-12-01T10:00:03.000Z',
    }),
    proc({
      entityId: 'aws',
      parentEntityId: 'sh',
      ancestry: ['sh', 'root'],
      name: 'aws',
      isDescendant: true,
      timestamp: '2026-12-01T10:00:04.000Z',
    }),
    proc({
      entityId: 'git',
      parentEntityId: 'sh',
      ancestry: ['sh', 'root'],
      name: 'git',
      isDescendant: true,
      timestamp: '2026-12-01T10:00:05.000Z',
    }),
  ];
  const base = {
    adapter: claudeCodeAdapter,
    window,
    now,
    ownEvents,
    descendantEvents,
    endTimes: new Map([['root', '2026-12-01T10:05:00.000Z']]),
    host,
    userName: 'ec2-user',
  };

  it('writes one document per launch, keyed by the vendor session ID, with the person as the agent', () => {
    const [doc] = computeInstallSessions({ ...base, telemetry: new Map() });
    expect(doc).toMatchObject({
      event: { start: '2026-12-01T10:00:00.000Z', end: '2026-12-01T10:05:00.000Z' },
      gen_ai: { agent: { id: 'ai_agent:avery@example.org@claude_code', name: 'claude_code' } },
      host,
      user: { name: 'ec2-user' },
      process: {
        entity_id: 'root',
        working_directory: '/srv/app',
        interactive: false,
        entry_leader: { entry_meta: { type: 'sshd' } },
      },
      ai_agent_session: {
        id: 's1',
        sources: ['endpoint'],
        headless: true,
        permission_prompts_off: true,
      },
    });
  });

  it('counts the commands Defend saw without start-up noise or shells, then the telemetry where it has the session', () => {
    const [defend] = computeInstallSessions({ ...base, telemetry: new Map() });
    expect(defend.ai_agent_session).toMatchObject({
      commands: 2,
      command_names: expect.arrayContaining(['aws', 'git']),
    });
    const [joined] = computeInstallSessions({
      ...base,
      telemetry: telemetry([
        { timestamp: '2026-12-01T10:00:01.000Z', eventName: 'user_prompt' },
        {
          timestamp: '2026-12-01T10:00:03.000Z',
          eventName: 'tool_result',
          toolName: 'Bash',
          commandLine: 'aws s3 ls',
        },
        { timestamp: '2026-12-01T10:00:04.000Z', eventName: 'tool_result', toolName: 'Read' },
      ]),
    });
    expect(joined.ai_agent_session.sources).toEqual(['endpoint', 'claude_code']);
    expect(joined.ai_agent_session).toMatchObject({
      prompts: 1,
      tool_calls: 2,
      commands: 1,
      command_names: ['aws'],
    });
  });

  it('takes the session ID from what the launch ran when its own start events predate it', () => {
    const [doc] = computeInstallSessions({
      ...base,
      ownEvents: [{ ...ownEvents[0], sessionId: undefined }],
      descendantEvents: descendantEvents.map((event) => ({ ...event, sessionId: 's1' })),
      telemetry: new Map(),
    });
    expect(getSessionId(doc)).toBe('s1');
  });

  it('gives the same documents when run again on the same events', () => {
    const input = {
      ...base,
      telemetry: telemetry([{ timestamp: '2026-12-01T10:00:01.000Z', eventName: 'user_prompt' }]),
    };
    expect(computeInstallSessions(input)).toEqual(computeInstallSessions(input));
  });

  it('keys a launch of a tool with no session ID by its root process, and falls back to the install for an agent with no account', () => {
    const [doc] = computeInstallSessions({
      ...base,
      adapter: cursorAdapter,
      ownEvents: [
        proc({ entityId: 'cursor-root', name: 'cursor-agent', args: ['cursor-agent', '--force'] }),
      ],
      descendantEvents: [],
      endTimes: undefined,
      telemetry: new Map(),
    });
    expect(getSessionId(doc)).toBeUndefined();
    expect(doc.process?.entity_id).toBe('cursor-root');
    expect(getSessionDocId(doc)).toBe('cursor:cursor-root');
    expect(doc.gen_ai.agent.id).toBe('ai_agent:cursor@host-1@ec2-user@local');
    expect(doc.ai_agent_session.permission_prompts_off).toBe(true);
    expect(doc.event.end).toBeUndefined();
  });
});

describe('what the summary holds for the row and the header', () => {
  const events = (extra: Array<Partial<TelemetryEvent> & { timestamp: string }>) =>
    telemetry([
      {
        timestamp: '2026-12-01T10:00:00.000Z',
        eventName: 'user_prompt',
        promptText: 'x'.repeat(2500),
      },
      {
        timestamp: '2026-12-01T10:00:02.000Z',
        eventName: 'api_request',
        model: 'claude-sonnet-5-5',
        inputTokens: 100,
        outputTokens: 20,
      },
      {
        timestamp: '2026-12-01T10:00:04.000Z',
        eventName: 'api_request',
        model: 'claude-sonnet-5-5',
        inputTokens: 50,
        outputTokens: 5,
      },
      ...extra,
    ]);

  it('holds the requester, the first prompt cut at 2,000 characters, the models and the token totals', () => {
    const [doc] = computeTelemetrySessions(claudeCodeAdapter, ['s1'], events([]));
    expect(doc.ai_agent_session.requester_email).toBe('avery@example.org');
    expect(doc.ai_agent_session.requester_domain).toBe('example.org');
    expect(doc.ai_agent_session.first_prompt).toHaveLength(2000);
    expect(doc.ai_agent_session.requests).toBe(2);
    expect(doc.gen_ai.request).toEqual({ model: ['claude-sonnet-5-5'] });
    expect(doc.gen_ai.usage).toEqual({ input_tokens: 150, output_tokens: 25 });
  });

  it('leaves the prompt, the models and the tokens off when the vendor sent none, and says so with no empty value', () => {
    const [doc] = computeTelemetrySessions(
      claudeCodeAdapter,
      ['s1'],
      telemetry([{ timestamp: '2026-12-01T10:00:00.000Z', eventName: 'user_prompt' }])
    );
    expect(doc.ai_agent_session).not.toHaveProperty('first_prompt');
    expect(doc.gen_ai).not.toHaveProperty('request');
    expect(doc.gen_ai).not.toHaveProperty('usage');
    expect(doc.ai_agent_session.requests).toBe(0);
    expect(doc.ai_agent_session.prompts).toBe(1);
  });

  it('counts the files outside the working directory and the destinations the launch reached, and leaves them off without the reads', () => {
    const ownEvents = [
      proc({ entityId: 'root', sessionId: 's1', name: 'claude', workingDirectory: '/srv/app' }),
    ];
    const descendantEvents = [
      proc({
        entityId: 'curl',
        parentEntityId: 'root',
        ancestry: ['root'],
        name: 'curl',
        isDescendant: true,
        timestamp: '2026-12-01T10:00:04.000Z',
      }),
    ];
    const input = {
      adapter: claudeCodeAdapter,
      window,
      now,
      ownEvents,
      descendantEvents,
      telemetry: new Map(),
      host,
      userName: 'ec2-user',
    };
    const sideEffects = new Map([
      [
        'curl',
        {
          fileEvents: 3,
          networkEvents: 2,
          files: ['/srv/app/a.txt', '/etc/passwd', '/home/u/.aws/credentials'],
          domains: ['example.org'],
          destinations: ['203.0.113.7'],
        },
      ],
    ]);
    const [withReads] = computeInstallSessions({ ...input, sideEffects });
    expect(withReads.ai_agent_session).toMatchObject({
      files_outside_working_directory: 2,
      network_destinations: 1,
    });
    const [withoutReads] = computeInstallSessions(input);
    expect(withoutReads.ai_agent_session).not.toHaveProperty('files_outside_working_directory');
    expect(withoutReads.ai_agent_session).not.toHaveProperty('network_destinations');
  });
});

describe('computeTelemetrySessions', () => {
  it('keeps a session with no account email, and invents no agent for it', () => {
    const [doc] = computeTelemetrySessions(
      claudeCodeAdapter,
      ['s1'],
      new Map([
        [
          's1',
          [
            {
              sessionId: 's1',
              timestamp: '2026-12-01T10:00:00.000Z',
              eventName: 'user_prompt',
              promptText: 'Summarise the open issues',
            },
          ],
        ],
      ])
    );
    expect(getSessionId(doc)).toBe('s1');
    expect(doc.gen_ai.agent).toEqual({ name: 'claude_code' });
    expect(doc.ai_agent_session).not.toHaveProperty('requester_email');
    expect(doc.ai_agent_session).not.toHaveProperty('requester_domain');
    expect(doc.ai_agent_session.first_prompt).toBe('Summarise the open issues');
    expect(getSessionDocId(doc)).toBe('claude_code:s1');
  });

  it('makes a session from telemetry alone, with no host and the person as the agent', () => {
    const [doc] = computeTelemetrySessions(
      claudeCodeAdapter,
      ['s1'],
      telemetry([
        { timestamp: '2026-12-01T10:00:00.000Z', eventName: 'user_prompt' },
        {
          timestamp: '2026-12-01T10:00:09.000Z',
          eventName: 'permission_mode_changed',
          toMode: 'bypassPermissions',
        },
      ])
    );
    expect(doc).toMatchObject({
      event: { start: '2026-12-01T10:00:00.000Z', end: '2026-12-01T10:00:09.000Z' },
      gen_ai: { agent: { id: 'ai_agent:avery@example.org@claude_code' } },
      ai_agent_session: {
        id: 's1',
        sources: ['claude_code'],
        prompts: 1,
        permission_prompts_off: true,
      },
    });
    expect(doc.host).toBeUndefined();
  });
});
