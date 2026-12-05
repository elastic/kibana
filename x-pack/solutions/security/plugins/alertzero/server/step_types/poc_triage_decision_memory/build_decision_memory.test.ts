/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  buildConflictingVerdictMemory,
  buildDecisionMemory,
  parseVerdictNote,
} from './build_decision_memory';

const NOTE = [
  '**Verdict:** false_positive',
  '**Confidence:** 0.98',
  'Gate D: trusted Acme updater performs a routine scheduled check.',
  '**Contributing factors**',
  '- Trusted Acme signature',
  '- Standard service parent',
].join('\n');

const decision = {
  id: 'fp-decision-abc',
  expires_at: '2026-12-31T00:00:00.000Z',
  attributes: {
    rule_id: 'rule-1',
    rule_revision: 1,
    rule_name: 'Vendor updater runs',
    condition: [
      'process.executable=c:\\acme\\update.exe',
      'process.code_signature.subject_name=Acme',
    ],
    alert_count: 2,
    approver: 'analyst',
    decided_at: '2026-12-01T00:00:00.000Z',
    proposal_id: 'proposal-1',
    investigation_id: 'investigation-1',
    approved_via: 'group',
  },
};

const alert = (id: string, severity: string) => ({
  id,
  source: {
    'process.executable': 'C:\\Acme\\update.exe',
    'kibana.alert.severity': severity,
    host: { name: 'host-1' },
  },
});

describe('buildDecisionMemory', () => {
  it('reads a verdict note and ignores other notes', () => {
    expect(parseVerdictNote('a1', NOTE)).toEqual({
      alertId: 'a1',
      verdict: 'false_positive',
      confidence: '0.98',
      rationale: 'Gate D: trusted Acme updater performs a routine scheduled check.',
      factors: ['Trusted Acme signature', 'Standard service parent'],
    });
    expect(parseVerdictNote('a1', 'an analyst comment')).toBeUndefined();
  });

  it('states the decision, its exact pattern and the evidence, and keeps the decision id on the memory', () => {
    const verdict = parseVerdictNote('a1', NOTE)!;
    const { content, attributes } = buildDecisionMemory({
      decision,
      alerts: [alert('a1', 'low'), alert('a2', 'high')],
      verdicts: [verdict, { ...verdict, alertId: 'a2' }],
      alertsIndex: '.alerts-security.alerts-default',
    });

    expect(content).toContain('Decision fp-decision-abc: approved by analyst');
    expect(content).toContain('- process.executable = c:\\acme\\update.exe');
    expect(content).toContain('compared case-insensitively');
    expect(content).toContain('- kibana.alert.severity: low (1 alerts); high (1 alerts)');
    expect(content).toContain('- host.name: host-1');
    expect(content).toContain('- 2 of 2 alerts: verdict false_positive, confidence 0.98.');
    expect(content).toContain("Gate D, as Alert Triage's classification prompt defines it");
    expect(attributes).toEqual({
      source: 'alertzero.alert_triage.decision',
      decision_id: 'fp-decision-abc',
      investigation_id: 'investigation-1',
      proposal_id: 'proposal-1',
      rule_id: 'rule-1',
      rule_revision: '1',
      decided_at: '2026-12-01T00:00:00.000Z',
      expires_at: '2026-12-31T00:00:00.000Z',
      approved_via: 'group',
      approval_count: '1',
      approval_investigation_ids: 'investigation-1',
    });
    expect(content).toContain(
      '- Investigation investigation-1, proposal proposal-1: approved by analyst on 2026-12-01T00:00:00.000Z, 2 alerts closed.'
    );
  });

  it('lists every approval the decision keeps, oldest first', () => {
    const approvals = [
      {
        investigation_id: 'investigation-0',
        proposal_id: 'proposal-0',
        approver: 'first-analyst',
        decided_at: '2026-11-20T00:00:00.000Z',
        alert_count: 6,
      },
      {
        investigation_id: 'investigation-1',
        proposal_id: 'proposal-1',
        approver: 'analyst',
        decided_at: '2026-12-01T00:00:00.000Z',
        alert_count: 2,
      },
    ];
    const { content, attributes } = buildDecisionMemory({
      decision: { ...decision, attributes: { ...decision.attributes, approvals } },
      alerts: [alert('a1', 'low')],
      verdicts: [],
      alertsIndex: '.alerts-security.alerts-default',
    });

    expect(content).toContain('Approvals of this decision, oldest first (2).');
    expect(content).toMatch(
      /investigation-0, proposal proposal-0: approved by first-analyst[^\n]*\n- Investigation investigation-1/
    );
    expect(attributes).toEqual(
      expect.objectContaining({
        investigation_id: 'investigation-1',
        approval_count: '2',
        approval_investigation_ids: 'investigation-0,investigation-1',
      })
    );
  });
});

describe('buildConflictingVerdictMemory', () => {
  it('states the decision the alerts match, the true positive verdicts as unconfirmed, and what the alerts showed', () => {
    const { content, attributes } = buildConflictingVerdictMemory({
      decision,
      alerts: [alert('a3', 'low')],
      verdicts: [
        {
          alertId: 'a3',
          verdict: 'true_positive',
          confidence: '0.95',
          rationale: 'Gate C: the command line runs an encoded PowerShell download.',
          factors: ['Encoded PowerShell'],
        },
      ],
      alertsIndex: '.alerts-security.alerts-default',
      classifiedAt: '2026-12-02T00:00:00.000Z',
      investigationId: 'investigation-2',
    });

    expect(content).toContain('Decision fp-decision-abc was approved by analyst');
    expect(content).toContain('- process.executable = c:\\acme\\update.exe');
    expect(content).toContain('no analyst has confirmed the verdict');
    expect(content).toContain('Alert ids: a3.');
    expect(content).toContain('- 1 of 1 alerts: verdict true_positive, confidence 0.95.');
    expect(content).toContain("Gate C, as Alert Triage's classification prompt defines it");
    expect(content).toContain('- kibana.alert.severity: low');
    expect(attributes).toEqual({
      source: 'alertzero.alert_triage.conflicting_verdict',
      decision_id: 'fp-decision-abc',
      alert_ids: 'a3',
      verdict: 'true_positive',
      classified_at: '2026-12-02T00:00:00.000Z',
      rule_id: 'rule-1',
      rule_revision: '1',
      investigation_id: 'investigation-2',
    });
  });
});
