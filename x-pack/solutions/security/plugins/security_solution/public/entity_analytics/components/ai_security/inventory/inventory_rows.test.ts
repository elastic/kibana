/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InventoryAlertSession } from '../../../../../common/entity_analytics/ai_security/groups/inventory_read';
import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import type { ReviewAlert } from '../sessions/build_session_list';
import { getInventoryAlertStats, placeEvidence } from './inventory_rows';

const session = (sessionId: string, hostId?: string): InventoryAlertSession => ({
  sessionId,
  assetKey: `asset-${sessionId}`,
  hostId,
  toolName: 'claude_code',
  isMock: false,
  start: '2026-12-03T10:00:00.000Z',
  kind: 'conversation',
  sources: ['claude_code'],
});

const read = {
  sessions: {
    'session-a': session('session-a', 'host-1'),
    'launch-b': session('launch-b', 'host-2'),
  },
  conversations: { 'conversation-a': 'session-a' },
  processes: { 'process-b': 'launch-b' },
};

const alert = (overrides: Partial<ReviewAlert> & { id: string }): ReviewAlert => ({
  timestamp: '2026-12-03T10:00:00.000Z',
  ancestry: [],
  sourceIds: [],
  ...overrides,
});

const finding = (overrides: Partial<PolicyFinding> & { actionKey: string }): PolicyFinding =>
  ({ policyId: 'tool-not-approved', stillMatches: true, ...overrides }) as PolicyFinding;

describe('placeEvidence', () => {
  it('places an alert by its own session, or by the launch process in its ancestry', () => {
    const { alerts } = placeEvidence(
      read,
      [
        alert({ id: 'one', sessionId: 'conversation-a' }),
        alert({ id: 'two', processEntityId: 'x', ancestry: ['y', 'process-b'] }),
        alert({ id: 'none', processEntityId: 'x' }),
      ],
      []
    );
    expect(alerts.one?.sessionId).toBe('session-a');
    expect(alerts.two?.sessionId).toBe('launch-b');
    expect(alerts.none).toBeUndefined();
  });

  it('places a finding by its conversation, or by its process when the machine agrees', () => {
    const { findings } = placeEvidence(
      read,
      [],
      [
        finding({ actionKey: 'a', conversationId: 'conversation-a' }),
        finding({ actionKey: 'b', processEntityId: 'process-b', hostId: 'host-2' }),
        finding({ actionKey: 'c', processEntityId: 'process-b', hostId: 'other-host' }),
      ]
    );
    expect(findings.a?.sessionId).toBe('session-a');
    expect(findings.b?.sessionId).toBe('launch-b');
    expect(findings.c).toBeUndefined();
  });

  it('does not match an ID that only exists on the object prototype', () => {
    const { alerts } = placeEvidence(read, [alert({ id: 'one', sessionId: 'constructor' })], []);
    expect(alerts.one).toBeUndefined();
  });

  it('places nothing before the inventory has arrived', () => {
    expect(
      placeEvidence(undefined, [alert({ id: 'one', sessionId: 'conversation-a' })], [])
    ).toEqual({
      alerts: {},
      findings: {},
    });
  });
});

describe('getInventoryAlertStats', () => {
  const placed = {
    one: session('session-a', 'host-1'),
    two: session('session-a', 'host-1'),
    three: session('session-a', 'host-1'),
  };
  const now = Date.parse('2026-12-04T10:00:00.000Z');

  it('names the top open alert of a row as a lead does: the most severe, the newest of equals, by its event name', () => {
    const { topAlerts } = getInventoryAlertStats(
      [
        alert({ id: 'one', ruleName: 'Rule A', severity: 'medium' }),
        alert({
          id: 'two',
          ruleName: 'Elastic Defend Alerts from GenAI Utility or Descendant',
          eventRuleName: 'Execution of a Downloaded Binary',
          severity: 'critical',
          timestamp: '2026-12-03T10:01:00.000Z',
        }),
        alert({
          id: 'three',
          ruleName: 'Claude Code Telemetry: Prompt Injection',
          severity: 'critical',
          timestamp: '2026-12-03T09:00:00.000Z',
        }),
      ],
      placed,
      now
    );
    expect(topAlerts.get('asset-session-a')).toMatchObject({
      name: 'Execution of a Downloaded Binary',
      severity: 'critical',
    });
  });

  it('gives the rule its short name where the alert names no event, and leaves out a closed alert', () => {
    const { topAlerts } = getInventoryAlertStats(
      [
        alert({
          id: 'one',
          ruleName: 'Claude Code Telemetry: Prompt Injection Phrases',
          severity: 'medium',
        }),
        alert({ id: 'two', ruleName: 'Closed', severity: 'critical', workflowStatus: 'closed' }),
      ],
      placed,
      now
    );
    expect(topAlerts.get('asset-session-a')?.name).toBe('Prompt Injection Phrases');
  });
});
