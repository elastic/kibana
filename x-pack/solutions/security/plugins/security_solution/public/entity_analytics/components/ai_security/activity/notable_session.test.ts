/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  findNewCommands,
  MIN_BASELINE_SESSIONS,
  pickNotableSession,
  rankSessionAlerts,
} from './notable_session';
import type { SessionCommands } from './session_commands';
import type { AgentSession, LaunchMode, RunAlertRecord } from './types';

const DAY = 24 * 60 * 60 * 1000;
const BASE = Date.parse('2026-11-01T02:00:00Z');

interface SessionSpec {
  readonly alertIds?: readonly string[];
  readonly permissionPromptsOff?: boolean;
  readonly launchMode?: LaunchMode;
}

/** Sessions one a day, given oldest first and returned newest first, as the read returns them. */
const sessionsOf = (specs: readonly SessionSpec[]): AgentSession[] =>
  specs
    .map((spec, day): AgentSession => {
      const start = new Date(BASE + day * DAY).toISOString();
      return {
        id: `s${day}`,
        root: {
          entityId: `s${day}`,
          timestamp: start,
          ancestry: [],
          unorderedArgs: [],
          isDescendant: false,
          hasExec: true,
        },
        start,
        launchMode: spec.launchMode ?? 'scheduled',
        isHeadless: true,
        permissionPromptsOff: spec.permissionPromptsOff ?? false,
        alertIds: spec.alertIds ?? [],
      } as AgentSession;
    })
    .reverse();

const quiet = (count: number): SessionSpec[] => Array.from({ length: count }, () => ({}));

const alert = (id: string, severity?: string, workflowStatus = 'open'): RunAlertRecord => ({
  id,
  timestamp: new Date(BASE).toISOString(),
  ancestry: [],
  severity,
  workflowStatus,
});

const commandsOf = (byDay: Record<number, string[]>): Map<string, SessionCommands> =>
  new Map(Object.entries(byDay).map(([day, names]) => [`s${day}`, { count: names.length, names }]));

describe('pickNotableSession', () => {
  it('picks the session with open alerts and adds how it breaks the pattern', () => {
    const sessions = sessionsOf([
      ...quiet(29),
      { alertIds: ['a1', 'a2'], permissionPromptsOff: true },
    ]);
    const gitEveryNight = Object.fromEntries(
      Array.from({ length: 29 }, (_, day) => [day, ['git']])
    );
    const alerts = [alert('a1', 'high'), alert('a2', 'medium')];
    const result = pickNotableSession(
      { sessions, alerts },
      commandsOf({ ...gitEveryNight, 29: ['curl', 'tar', 'git', 'aws'] })
    );
    expect(result?.session.id).toBe('s29');
    expect(result?.reasons).toEqual([
      { kind: 'openAlerts', count: 2, top: alerts[0] },
      { kind: 'firstPermissionPromptsOff', earlierSessions: 29 },
      { kind: 'newCommands', names: ['curl', 'tar', 'aws'] },
    ]);
  });

  it('picks the latest session with an open alert, whatever the severity of an older one', () => {
    const sessions = sessionsOf([
      { alertIds: ['old-critical'] },
      { alertIds: ['mid-high'] },
      { alertIds: ['new-low'] },
    ]);
    const alerts = [
      alert('old-critical', 'critical'),
      alert('mid-high', 'high'),
      alert('new-low', 'low'),
    ];
    expect(pickNotableSession({ sessions, alerts })?.session.id).toBe('s2');
    // Closing the latest one moves the card to the one before it.
    expect(
      pickNotableSession({
        sessions,
        alerts: [
          alert('old-critical', 'critical'),
          alert('mid-high', 'high'),
          alert('new-low', 'low', 'closed'),
        ],
      })?.session.id
    ).toBe('s1');
  });

  it('ignores closed alerts', () => {
    const sessions = sessionsOf([{ alertIds: ['a1'] }]);
    expect(
      pickNotableSession({ sessions, alerts: [alert('a1', 'high', 'closed')] })
    ).toBeUndefined();
  });

  it('counts acknowledged alerts as open', () => {
    const sessions = sessionsOf([{ alertIds: ['a1'] }]);
    const acknowledged = alert('a1', 'low', 'acknowledged');
    expect(pickNotableSession({ sessions, alerts: [acknowledged] })?.reasons).toEqual([
      { kind: 'openAlerts', count: 1, top: acknowledged },
    ]);
  });

  it('without open alerts, picks the most recent session that breaks the pattern', () => {
    const sessions = sessionsOf([
      ...quiet(MIN_BASELINE_SESSIONS),
      { permissionPromptsOff: true },
      { launchMode: 'interactive' },
      {},
    ]);
    expect(pickNotableSession({ sessions, alerts: [] })).toEqual({
      session: sessions[1],
      reasons: [{ kind: 'newLaunchMode', launchMode: 'interactive' }],
    });
  });

  it('says nothing about a pattern without enough earlier sessions', () => {
    const sessions = sessionsOf([
      ...quiet(MIN_BASELINE_SESSIONS - 1),
      { permissionPromptsOff: true },
    ]);
    expect(pickNotableSession({ sessions, alerts: [] })).toBeUndefined();
  });

  it('does not flag permission prompts off when the agent always runs that way', () => {
    const sessions = sessionsOf(
      Array.from({ length: MIN_BASELINE_SESSIONS + 3 }, () => ({ permissionPromptsOff: true }))
    );
    expect(pickNotableSession({ sessions, alerts: [] })).toBeUndefined();
  });

  it('returns nothing when there are no sessions', () => {
    expect(pickNotableSession({ sessions: [], alerts: [] })).toBeUndefined();
  });
});

describe('rankSessionAlerts', () => {
  it('ranks by risk score, then severity, and lists each rule once', () => {
    const alerts: RunAlertRecord[] = [
      { ...alert('a', 'medium'), riskScore: 47, ruleName: 'Prompt injection' },
      { ...alert('b', 'critical'), riskScore: 99, ruleName: 'Defend alert' },
      { ...alert('c', 'high'), riskScore: 73, ruleName: 'Destructive AWS CLI' },
      { ...alert('d', 'medium'), riskScore: 47, ruleName: 'Prompt injection' },
      { ...alert('other', 'critical'), riskScore: 100, ruleName: 'Another session' },
    ];
    const ranked = rankSessionAlerts(['a', 'b', 'c', 'd'], alerts);
    expect(ranked.alerts.map(({ id }) => id)).toEqual(['b', 'c', 'a', 'd']);
    expect(ranked.ruleNames).toEqual(['Defend alert', 'Destructive AWS CLI', 'Prompt injection']);
  });
});

describe('findNewCommands', () => {
  it('lists commands no earlier session ran, once there is a baseline', () => {
    const sessions = sessionsOf(quiet(MIN_BASELINE_SESSIONS + 2));
    const commands = commandsOf({
      0: ['curl'],
      1: ['git'],
      2: ['git'],
      3: ['git'],
      4: ['git'],
      5: ['git', 'curl', 'aws'],
      6: ['aws', 'tar'],
    });
    expect(findNewCommands({ sessions }, commands)).toEqual(
      new Map([
        ['s5', ['aws']],
        ['s6', ['tar']],
      ])
    );
  });
});
