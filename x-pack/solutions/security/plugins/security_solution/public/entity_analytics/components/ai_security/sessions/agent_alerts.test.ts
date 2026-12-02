/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getAgentAlertStats } from './agent_alerts';
import type { ReviewAlert } from './build_session_list';
import type { SessionRecord } from './session_records';

const NOW = Date.parse('2026-12-02T12:00:00.000Z');

const session = (overrides: Partial<SessionRecord> & { id: string }): SessionRecord => ({
  sources: ['claude_code'],
  start: '2026-12-02T10:00:00.000Z',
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
  timestamp: '2026-12-02T11:00:00.000Z',
  ancestry: [],
  agentIds: [],
  sourceIds: [],
  severity: 'high',
  ruleName: 'Rule',
  workflowStatus: 'open',
  ...overrides,
});

describe('getAgentAlertStats', () => {
  it("counts an agent's open alerts from the sessions their own source puts them in, with no store stamp", () => {
    const sessions = [
      session({
        id: 's1',
        vendorSessionId: 's1',
        agentId: 'ai_agent:avery@example.org@claude_code',
      }),
      session({ id: 's2', vendorSessionId: 's2', agentId: 'ai_agent:jo@example.org@claude_code' }),
    ];
    const { counts, detections } = getAgentAlertStats(
      sessions,
      [
        alert({ id: 'a1', sessionId: 's1' }),
        alert({ id: 'a2', sessionId: 's1', severity: 'low', ruleName: 'Other' }),
        alert({ id: 'a3', sessionId: 's1', workflowStatus: 'closed' }),
        alert({ id: 'a4', sessionId: 's2', timestamp: '2026-11-20T00:00:00.000Z' }),
        alert({ id: 'a5', sessionId: 'unknown' }),
      ],
      NOW
    );
    expect(counts.get('ai_agent:avery@example.org@claude_code')).toEqual({
      open: 2,
      recentSevere: 1,
    });
    // Older than seven days counts as open, and not as suspicious or in the strip.
    expect(counts.get('ai_agent:jo@example.org@claude_code')).toEqual({ open: 1, recentSevere: 0 });
    expect(detections).toEqual([
      {
        agentId: 'ai_agent:avery@example.org@claude_code',
        rule: 'Rule',
        severity: 'high',
        alerts: 1,
      },
      {
        agentId: 'ai_agent:avery@example.org@claude_code',
        rule: 'Other',
        severity: 'low',
        alerts: 1,
      },
    ]);
  });

  it("finds a Defend launch's alerts by the launch process, and gives a session with no agent to no agent", () => {
    const sessions = [
      session({ id: 'launch', processEntityId: 'p1', agentId: 'ai_agent:cursor@h@u@local' }),
      session({ id: 'noagent', vendorSessionId: 'noagent' }),
    ];
    const { counts } = getAgentAlertStats(
      sessions,
      [
        alert({ id: 'a1', processEntityId: 'p2', ancestry: ['p1'] }),
        alert({ id: 'a2', sessionId: 'noagent' }),
      ],
      NOW
    );
    expect([...counts.keys()]).toEqual(['ai_agent:cursor@h@u@local']);
  });
});
