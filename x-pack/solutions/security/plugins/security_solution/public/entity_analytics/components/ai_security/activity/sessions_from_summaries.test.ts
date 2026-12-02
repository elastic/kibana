/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildSessionsFromSummaries, getSessionCommands } from './sessions_from_summaries';
import type { SessionRecord } from '../sessions/session_records';
import type { ReviewAlert } from '../sessions/build_session_list';

const NOW = new Date('2026-12-02T12:00:00.000Z').getTime();

const record = (overrides: Partial<SessionRecord>): SessionRecord => ({
  id: 'session-1',
  vendorSessionId: 'session-1',
  sources: ['claude_code'],
  start: '2026-12-02T10:00:00.000Z',
  agentId: 'ai_agent:avery@example.org@claude_code',
  agentName: 'claude_code',
  models: [],
  requests: 0,
  headless: false,
  permissionPromptsOff: false,
  prompts: 2,
  toolCalls: 5,
  commands: 3,
  commandNames: ['git', 'npm'],
  ...overrides,
});

const alert = (overrides: Partial<ReviewAlert>): ReviewAlert => ({
  id: 'alert-1',
  timestamp: '2026-12-02T10:05:00.000Z',
  ancestry: [],
  agentIds: ['ai_agent:avery@example.org@claude_code'],
  sourceIds: [],
  ...overrides,
});

describe('buildSessionsFromSummaries', () => {
  it('makes one session per summary, newest first, with the machine and counts on each', () => {
    const { sessions } = buildSessionsFromSummaries({
      records: [
        record({ id: 'old', vendorSessionId: 'old', start: '2026-12-01T10:00:00.000Z' }),
        record({
          id: 'proc-1',
          vendorSessionId: undefined,
          processEntityId: 'proc-1',
          hostId: 'host-1',
          hostName: 'laptop',
          userName: 'avery',
          start: '2026-12-02T09:00:00.000Z',
        }),
      ],
      alerts: [],
      now: NOW,
    });
    expect(sessions.map(({ id }) => id)).toEqual(['proc-1', 'old']);
    expect(sessions[0].summary).toEqual(
      expect.objectContaining({ hostName: 'laptop', userName: 'avery', commands: 3 })
    );
    expect(sessions[1].summary?.hostId).toBeUndefined();
  });

  it('ties an alert to the session whose ID is in its source, or whose launch is in its ancestry', () => {
    const { sessions } = buildSessionsFromSummaries({
      records: [
        record({ id: 'session-1' }),
        record({
          id: 'proc-2',
          vendorSessionId: undefined,
          processEntityId: 'proc-2',
          start: '2026-12-02T08:00:00.000Z',
        }),
      ],
      alerts: [
        alert({ id: 'telemetry-alert', sessionId: 'session-1' }),
        alert({ id: 'defend-alert', ancestry: ['proc-2'] }),
      ],
      now: NOW,
    });
    expect(sessions.find(({ id }) => id === 'session-1')?.alertIds).toEqual(['telemetry-alert']);
    expect(sessions.find(({ id }) => id === 'proc-2')?.alertIds).toEqual(['defend-alert']);
  });

  it('gives a status only to a session Defend saw: ended, running, or stale after a day', () => {
    const { sessions } = buildSessionsFromSummaries({
      records: [
        record({ id: 'telemetry-only' }),
        record({ id: 'ended', processEntityId: 'p1', end: '2026-12-02T11:00:00.000Z' }),
        record({ id: 'running', processEntityId: 'p2', start: '2026-12-02T11:00:00.000Z' }),
        record({ id: 'stale', processEntityId: 'p3', start: '2026-11-20T11:00:00.000Z' }),
      ],
      alerts: [],
      now: NOW,
    });
    const status = (id: string) => sessions.find((session) => session.id === id)?.status?.kind;
    expect(status('telemetry-only')).toBeUndefined();
    expect(status('ended')).toBe('ended');
    expect(status('running')).toBe('running');
    expect(status('stale')).toBe('stale');
  });

  it('reads the launch mode from the summary and keeps the vendor session ID on the root', () => {
    const { sessions } = buildSessionsFromSummaries({
      records: [record({ interactive: true }), record({ id: 'b', launchType: 'init' })],
      alerts: [],
      now: NOW,
    });
    expect(sessions.find(({ id }) => id === 'session-1')?.launchMode).toBe('interactive');
    expect(sessions.find(({ id }) => id === 'b')?.launchMode).toBe('scheduled');
    expect(sessions[0].root.sessionId).toBeDefined();
  });
});

describe('getSessionCommands', () => {
  it('reads each session row’s commands from its summary', () => {
    const sessions = buildSessionsFromSummaries({ records: [record({})], alerts: [], now: NOW });
    expect(getSessionCommands(sessions).get('session-1')).toEqual({
      count: 3,
      names: ['git', 'npm'],
    });
  });
});
