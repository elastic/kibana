/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  AI_POLICIES,
  buildPolicyBaseQuery,
  buildPolicyBreachSegment,
  buildPolicyPreviewQuery,
  buildPolicyRuleBody,
  getApprovedFromTags,
  getPolicyColumns,
  getPolicyRiskScore,
  getPolicyIdFromRuleId,
  getPolicyRuleId,
  normalisePolicyValue,
  normalisePolicyValues,
} from './policy_definitions';

describe('policy definitions', () => {
  it('gives each policy its own rule id and finds the policy back from it', () => {
    AI_POLICIES.forEach(({ id }) =>
      expect(getPolicyIdFromRuleId(getPolicyRuleId(id, 'demo'), 'demo')).toBe(id)
    );
    expect(getPolicyIdFromRuleId('something-else', 'demo')).toBeUndefined();
    expect(getPolicyRuleId('tool-not-approved', 'a')).not.toBe(
      getPolicyRuleId('tool-not-approved', 'b')
    );
  });

  it('keeps only valid values, trimmed, lower-cased and once', () => {
    expect(
      normalisePolicyValues('domain', [' Example.ORG ', 'example.org', 'not a domain', 'a@b.c'])
    ).toEqual(['example.org']);
    expect(normalisePolicyValue('tool', 'Claude_Code')).toBe('claude_code');
    expect(normalisePolicyValue('tool', 'bad name')).toBeUndefined();
  });

  it('reads source records and no summary', () => {
    AI_POLICIES.forEach(({ id }) => {
      const query = buildPolicyBaseQuery(id, 'demo');
      expect(query).not.toContain('ai-agent-sessions');
      expect(query).toContain('METADATA _index, _id');
      expect(query).toContain('| WHERE usable');
      expect(query).toContain('action_key');
    });
  });

  it('counts only the first process of a tool as a launch, not the tool running its own binary again', () => {
    (['launch-outside-domain', 'tool-not-approved'] as const).forEach((id) => {
      const query = buildPolicyBaseQuery(id, 'demo');
      // A process whose parent runs the same executable is left out, and one with no parent executable is kept.
      expect(query).toContain(
        '(process.parent.executable IS NULL OR process.parent.executable != process.executable)'
      );
      expect(query).toContain('process.ai_agent.is_descendant == false');
    });
  });

  it('gives each policy a severity, and its findings carry the risk score Security gives it', () => {
    expect(Object.fromEntries(AI_POLICIES.map(({ id, severity }) => [id, severity]))).toEqual({
      'claude-code-outside-domain': 'medium',
      'launch-outside-domain': 'medium',
      'tool-not-approved': 'low',
    });
    AI_POLICIES.forEach(({ id, severity }) => {
      const query = buildPolicyBaseQuery(id, 'demo');
      expect(query).toContain(
        `severity = "${severity}", risk_score = ${getPolicyRiskScore(severity)}`
      );
    });
    expect(getPolicyRiskScore('low')).toBe(21);
    expect(getPolicyRiskScore('medium')).toBe(47);
  });

  it('names the account, tool and machine in the fields the store reads, and keeps the OS account apart', () => {
    AI_POLICIES.forEach(({ id }) => {
      const columns = getPolicyColumns(id);
      expect(columns).toContain('user.email');
      expect(columns).toContain('event.module');
      expect(columns).toContain('risk_score');
      expect(columns).not.toContain('user.name');
    });
    // A Claude Code tool result has no machine, so that policy names none.
    expect(getPolicyColumns('claude-code-outside-domain')).not.toContain('host.id');
    expect(getPolicyColumns('launch-outside-domain')).toContain('host.id');
    expect(getPolicyColumns('launch-outside-domain')).toContain('os_user');
  });

  it('breaches on what the approved values do not cover', () => {
    expect(
      buildPolicyBreachSegment('claude-code-outside-domain', ['example.org', 'example.net'])
    ).toBe('WHERE NOT (domain IN ("example.org", "example.net"))');
    expect(buildPolicyBreachSegment('tool-not-approved', [])).toBe('WHERE true');
  });

  it('builds a rule per action, with the approved values in its tags', () => {
    const body = buildPolicyRuleBody({
      id: 'launch-outside-domain',
      space: 'demo',
      approved: ['Example.org'],
    });
    expect(body.grouping.fields).toEqual(['action_key']);
    expect(getApprovedFromTags(body.metadata.tags)).toEqual(['example.org']);
    expect(body.query.base).toContain('logs-endpoint*.events.process-demo');
    expect(body.query.breach.segment).toContain('"example.org"');
  });

  it('previews match, approved and cannot_evaluate in one pass', () => {
    const query = buildPolicyPreviewQuery('claude-code-outside-domain', 'demo', ['example.org']);
    expect(query).toContain('"cannot_evaluate"');
    expect(query).toContain('domain IN ("example.org")');
    expect(query).toContain('logs-claude_code.events*-demo');
  });
});
