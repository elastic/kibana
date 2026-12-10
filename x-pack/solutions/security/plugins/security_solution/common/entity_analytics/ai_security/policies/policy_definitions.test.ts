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
  getObservedValue,
  getPolicy,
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
      'permission-prompts-off-outside-host': 'medium',
      'connector-action-not-approved': 'medium',
      'mcp-server-not-approved': 'low',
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

  it('checks each kind of value for what it is', () => {
    expect(normalisePolicyValue('host', ' CI-Build-01 ')).toBe('ci-build-01');
    expect(normalisePolicyValue('host', 'ip-10-1-2-3.ec2.internal')).toBe(
      'ip-10-1-2-3.ec2.internal'
    );
    expect(normalisePolicyValue('host', 'two words')).toBeUndefined();
    expect(normalisePolicyValue('connector_action', ' Google_Drive:Write ')).toBe(
      'google_drive:write'
    );
    expect(normalisePolicyValue('connector_action', 'jira')).toBeUndefined();
    expect(normalisePolicyValue('connector_action', 'a:b:c')).toBeUndefined();
    expect(normalisePolicyValue('mcp_server', ' Build-Helper ')).toBe('build-helper');
    expect(normalisePolicyValue('mcp_server', 'claude.ai Gmail')).toBe('claude.ai gmail');
    expect(normalisePolicyValue('mcp_server', '')).toBeUndefined();
  });

  it('reads the value a policy compared the one same way for every kind', () => {
    const observation = {
      domain: 'example.net',
      tool: 'cursor',
      hostName: ' CI-Build-01 ',
      connectorAction: 'google_drive:write',
      mcpServer: 'build-helper',
    };
    expect(AI_POLICIES.map((policy) => getObservedValue(policy, observation))).toEqual([
      'example.net',
      'example.net',
      'cursor',
      'ci-build-01',
      'google_drive:write',
      'build-helper',
    ]);
  });

  it('labels only the three new policies with the OWASP IDs they were derived from', () => {
    expect(getPolicy('permission-prompts-off-outside-host')?.owaspIds).toEqual([
      'ASI02',
      'ASI05',
      'ASI09',
    ]);
    expect(getPolicy('connector-action-not-approved')?.owaspIds).toEqual(['ASI02']);
    expect(getPolicy('mcp-server-not-approved')?.owaspIds).toEqual(['ASI04']);
    expect(AI_POLICIES.filter((policy) => policy.owaspIds).map((policy) => policy.id)).toHaveLength(
      3
    );
  });

  it("keeps the launch's command line for the permission prompts policy only", () => {
    expect(getPolicyColumns('permission-prompts-off-outside-host')).toContain(
      'process.command_line'
    );
    expect(getPolicyColumns('launch-outside-domain')).not.toContain('process.command_line');
  });

  it('starts each new policy with the approved values the demo needs', () => {
    expect(getPolicy('permission-prompts-off-outside-host')?.defaultApproved).toEqual([]);
    expect(getPolicy('connector-action-not-approved')?.defaultApproved).toEqual(['jira:read']);
    expect(getPolicy('mcp-server-not-approved')?.defaultApproved).toEqual(['github', 'memory']);
  });

  it('reads only launches with a flag that turns prompts off, as the detection rule does', () => {
    const query = buildPolicyBaseQuery('permission-prompts-off-outside-host', 'demo');
    expect(query).toContain('process.ai_agent.is_descendant == false');
    expect(query).toContain('MV_CONTAINS(process.args, "--dangerously-skip-permissions")');
    expect(query).toContain('MV_CONTAINS(process.args, "--permission-mode=bypassPermissions")');
    expect(query).toContain(
      '(MV_CONTAINS(process.args, "--permission-mode") AND MV_CONTAINS(process.args, "bypassPermissions"))'
    );
    // The flags of a tool that no detection rule reads are not guessed at.
    expect(query).not.toContain('--force');
    expect(buildPolicyBreachSegment('permission-prompts-off-outside-host', ['ci-build-01'])).toBe(
      'WHERE NOT (host_name IN ("ci-build-01"))'
    );
  });

  it('keys a hosted connector action by the run and the call, and says the record is mock', () => {
    const query = buildPolicyBaseQuery('connector-action-not-approved', 'demo');
    expect(query).toContain('logs-openai_chatgpt_enterprise.custom_agents_log*-demo');
    expect(query).toContain('event.action == "connector_call_requested"');
    expect(query).toContain('CONCAT(run_id, "|", gen_ai.tool.call.id)');
    expect(getPolicyColumns('connector-action-not-approved')).toEqual(
      expect.arrayContaining(['run_id', 'connector_action', 'is_mock'])
    );
  });

  it('judges a Claude Code tool call only where an MCP server is named', () => {
    const query = buildPolicyBaseQuery('mcp-server-not-approved', 'demo');
    expect(query).toContain('event.action == "tool_result"');
    expect(query).toContain('claude_code.events.mcp_server_name IS NOT NULL');
    expect(buildPolicyPreviewQuery('mcp-server-not-approved', 'demo', ['github'])).toContain(
      'mcp_server IN ("github")'
    );
  });
});
