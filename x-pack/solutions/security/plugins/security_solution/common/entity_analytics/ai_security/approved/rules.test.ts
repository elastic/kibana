/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ACCOUNT_OUTSIDE_COMPANY_RULE_ID,
  APPROVAL_RULES,
  APPROVED_DOMAINS_LIST_ID,
  APPROVED_TOOLS_LIST_ID,
  buildApprovalExceptions,
  buildApprovalRuleBody,
  TOOL_NOT_APPROVED_RULE_ID,
} from './rules';

describe('the approval rules', () => {
  const [tools, domains] = APPROVAL_RULES;

  it("are two rules, so an alert's name says which one it was", () => {
    expect(APPROVAL_RULES.map(({ ruleId }) => ruleId)).toEqual([
      TOOL_NOT_APPROVED_RULE_ID,
      ACCOUNT_OUTSIDE_COMPANY_RULE_ID,
    ]);
    expect(tools.name).toBe('AI tool not approved');
    expect(domains.name).toBe('AI tool used with an account outside the company');
  });

  it("read the space's session summaries, and suppress on the session ID, or on the process for a launch", () => {
    const body = buildApprovalRuleBody(tools, 'gen-v22-off', 'saved-object-id');
    expect(body.index).toEqual(['.ai-agent-sessions-gen-v22-off']);
    expect(body.alert_suppression).toEqual({
      group_by: ['ai_agent_session.id', 'process.entity_id'],
      duration: { value: 168, unit: 'h' },
      missing_fields_strategy: 'suppress',
    });
    expect(body.exceptions_list).toEqual([
      {
        id: 'saved-object-id',
        list_id: 'ai-security-approved-tools-exceptions',
        type: 'detection',
        namespace_type: 'single',
      },
    ]);
  });

  it('read the time the job wrote a summary, not when the session started, so a session written late is not missed', () => {
    const body = buildApprovalRuleBody(tools, 'gen-v22-off', 'saved-object-id');
    expect(body.enabled).toBe(false);
    expect(body.timestamp_override).toBe('event.ingested');
    expect(body.timestamp_override_fallback_disabled).toBe(true);
  });

  it('match every session that has the field the exception tests, so a session with no account never matches the domain rule', () => {
    expect(tools.query).toBe('gen_ai.agent.name:*');
    expect(domains.query).toBe('ai_agent_session.requester_domain:*');
  });

  it('take out what is in the value list, with an "is in list" exception on each rule\'s field', () => {
    expect(buildApprovalExceptions(tools).item.entries).toEqual([
      {
        field: 'gen_ai.agent.name',
        operator: 'included',
        type: 'list',
        list: { id: APPROVED_TOOLS_LIST_ID, type: 'keyword' },
      },
    ]);
    expect(buildApprovalExceptions(domains).item.entries[0]).toMatchObject({
      field: 'ai_agent_session.requester_domain',
      operator: 'included',
      list: { id: APPROVED_DOMAINS_LIST_ID },
    });
  });
});
