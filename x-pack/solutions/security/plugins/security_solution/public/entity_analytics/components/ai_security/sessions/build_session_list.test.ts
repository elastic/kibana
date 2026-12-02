/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildSessionList, type ReviewAlert } from './build_session_list';
import type { SessionRecord } from './session_records';

const session = (overrides: Partial<SessionRecord> & { id: string }): SessionRecord => ({
  vendorSessionId: overrides.id,
  sources: ['endpoint'],
  start: '2026-12-01T10:00:00.000Z',
  agentId: 'ai_agent:avery@example.org@claude_code',
  agentName: 'claude_code',
  models: [],
  requests: 0,
  headless: false,
  permissionPromptsOff: false,
  prompts: 0,
  toolCalls: 0,
  commands: 0,
  commandNames: [],
  ...overrides,
});

const alert = (overrides: Partial<ReviewAlert> & { id: string }): ReviewAlert => ({
  timestamp: '2026-12-01T10:01:00.000Z',
  ancestry: [],
  agentIds: ['ai_agent:avery@example.org@claude_code'],
  sourceIds: [],
  workflowStatus: 'open',
  severity: 'high',
  riskScore: 73,
  ruleName: 'Claude Code Telemetry: Destructive AWS CLI Command',
  ...overrides,
});

describe('buildSessionList', () => {
  it('lists every session, with those an alert fired in first, by severity and then newest', () => {
    const rows = buildSessionList(
      [
        session({ id: 'quiet-new', start: '2026-12-01T12:00:00.000Z' }),
        session({ id: 'low', start: '2026-12-01T09:00:00.000Z' }),
        session({ id: 'high', start: '2026-11-30T09:00:00.000Z' }),
      ],
      [
        alert({ id: 'a1', sessionId: 'low', severity: 'low' }),
        alert({
          id: 'a2',
          sessionId: 'high',
          severity: 'high',
          evidence: 'aws s3 rb s3://example',
        }),
      ]
    );
    expect(rows.map((row) => row.session.id)).toEqual(['high', 'low', 'quiet-new']);
    expect(rows[0].detection).toMatchObject({
      severity: 'high',
      evidence: 'aws s3 rb s3://example',
      openAlerts: 1,
    });
    expect(rows[2].detection).toBeUndefined();
  });

  it('puts an alert in a session with no vendor ID through the launch process in its ancestry', () => {
    const rows = buildSessionList(
      [session({ id: 'root-1', vendorSessionId: undefined, processEntityId: 'root-1' })],
      [
        alert({
          id: 'a1',
          processEntityId: 'child',
          parentEntityId: 'shell',
          ancestry: ['shell', 'root-1'],
        }),
      ]
    );
    expect(rows[0].detection).toMatchObject({ alertCount: 1 });
  });

  it('counts a closed alert, and does not put a closed session above an open one', () => {
    const rows = buildSessionList(
      [session({ id: 'closed' }), session({ id: 'open', start: '2026-11-01T00:00:00.000Z' })],
      [
        alert({ id: 'a1', sessionId: 'closed', workflowStatus: 'closed', severity: 'critical' }),
        alert({ id: 'a2', sessionId: 'open' }),
      ]
    );
    expect(rows.map((row) => row.session.id)).toEqual(['open', 'closed']);
    expect(rows[1].detection).toMatchObject({ openAlerts: 0, alertCount: 1 });
  });
});
