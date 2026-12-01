/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentRow } from '../types';
import { foldLinkedAgents } from './fold_linked_agents';

const agent = (entityId: string, overrides: Partial<AgentRow> = {}): AgentRow => ({
  entityId,
  agentName: 'claude_code',
  hostId: 'host-1',
  userName: 'ec2-user',
  watchlistIds: [],
  accountEmails: [],
  accountIds: [],
  dependsOnIds: [],
  dataSources: ['endpoint.events.process'],
  ...overrides,
});

describe('foldLinkedAgents', () => {
  const defend = agent('ai_agent:claude_code@host-1@ec2-user', {
    riskScore: 31,
    groupRiskScore: 43,
    groupRiskLevel: 'Moderate',
  });
  const telemetry = agent('ai_agent:install-1@claude_code', {
    hostId: '',
    userName: '',
    telemetryOnly: true,
    resolvedTo: defend.entityId,
    accountEmails: ['a@example.com'],
    dataSources: ['claude_code.events.otel'],
  });

  it('shows a linked pair as one row with the group score and both sources', () => {
    const rows = foldLinkedAgents(
      [defend, telemetry],
      new Map([
        [defend.entityId, { open: 4, recentCritical: 1 }],
        [telemetry.entityId, { open: 1, recentCritical: 0 }],
      ])
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      entityId: defend.entityId,
      riskScore: 43,
      riskLevel: 'Moderate',
      alertCount: 5,
      recentCriticalAlertCount: 1,
      accountEmails: ['a@example.com'],
      dataSources: ['endpoint.events.process', 'claude_code.events.otel'],
    });
    expect(rows[0].linkedAgents?.map((row) => row.entityId)).toEqual([telemetry.entityId]);
  });

  it('keeps a row whose target is not listed', () => {
    expect(foldLinkedAgents([telemetry], new Map()).map((row) => row.entityId)).toEqual([
      telemetry.entityId,
    ]);
  });

  it('keeps a row that has no link as it is', () => {
    const [row] = foldLinkedAgents(
      [agent('ai_agent:claude_code@host-2@ec2-user', { riskScore: 20 })],
      new Map()
    );
    expect(row).toMatchObject({ riskScore: 20, alertCount: 0, linkedAgents: [] });
  });
});
