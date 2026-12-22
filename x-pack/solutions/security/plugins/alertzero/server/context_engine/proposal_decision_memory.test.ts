/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Proposal } from '@kbn/proposals-common';
import { buildClosureRefusalRecallQuery } from '../alert_triage/decision_recall_subject';
import { buildProposalText } from '../alert_triage/proposal_text';
import { buildProposalDecisionMemory } from './proposal_decision_memory';

describe('closure refusal entity memory', () => {
  it('can match the sixth host even when the proposal card only gives the host count', () => {
    const alerts = Array.from({ length: 6 }, (_, index) => ({
      'host.name': `db-0${index + 1}`,
      user: { name: ['svc-deploy', 'svc-monitor'] },
    }));
    const { title, comment } = buildProposalText({
      alerts,
      ruleName: 'Unusual deployment sign-in',
      confidenceFloor: 0.85,
      kind: 'keyed',
    });
    expect(title).toContain('6 hosts');
    expect(title).not.toContain('db-06');
    const proposal: Proposal = {
      id: 'closure',
      spaceId: 'security',
      title,
      comment,
      actionWorkflowId: 'system-alertzero-action-close-alerts-fp',
      actionInput: { alertIds: alerts.map((_, index) => `alert-${index}`) },
      conversationId: 'earlier-investigation',
      status: 'no_action',
      origin: 'alertzero',
      impact: 'high',
      confidence: 'high',
      decision: 'dismissed',
      decisionMode: 'manual',
      dismissReason: 'no_reason',
      createdAt: '2026-12-18T10:00:00.000Z',
    };
    const { content } = buildProposalDecisionMemory(proposal, alerts);
    expect(content).toContain('Proposed closure alert count: 6');
    expect(content).not.toContain('alert-0');
    for (const entityLine of buildClosureRefusalRecallQuery(alerts).split('\n').slice(1)) {
      expect(content).toContain(entityLine);
    }
    const [, sixthHost] = buildClosureRefusalRecallQuery([{ 'host.name': 'db-06' }]).split('\n');
    expect(sixthHost).toBe('host.name: "db-06"');
    expect(content).toContain(sixthHost);
  });

  it('prioritizes common names and counts omitted names without truncating them', () => {
    const alerts = [
      { 'user.name': 'padded-'.repeat(100) },
      { 'user.name': '\u0001'.repeat(128) },
      ...Array.from({ length: 30 }, (_, index) => ({
        'host.name': `unique-${index}-${'x'.repeat(60)}`,
      })),
      { 'user.name': ['svc-deploy', 'svc-monitor', 'svc-monitor'] },
      { user: { name: ['svc-deploy', 'svc-monitor'] } },
    ];
    const query = buildClosureRefusalRecallQuery(alerts);
    const [, first, second] = query.split('\n');
    expect(first).toBe('user.name: "svc-deploy"');
    expect(second).toBe('user.name: "svc-monitor"');
    expect(query).not.toContain('padded-');
    expect(query).toMatch(/Additional entity names omitted: [1-9]\d*$/);
    expect(query.length).toBeLessThanOrEqual(1024);
  });
});
