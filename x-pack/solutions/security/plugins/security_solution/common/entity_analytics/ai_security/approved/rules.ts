/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getAiAgentSessionIndex } from '../sessions/session_summary';

/** The value lists the customer keeps, one of each per space. A Kibana value list of type keyword. */
export const APPROVED_TOOLS_LIST_ID = 'ai-security-approved-tools';
export const APPROVED_DOMAINS_LIST_ID = 'ai-security-approved-domains';

export const TOOL_NOT_APPROVED_RULE_ID = 'ai-security-tool-not-approved';
export const ACCOUNT_OUTSIDE_COMPANY_RULE_ID = 'ai-security-account-outside-company';

export interface ApprovalRuleDefinition {
  readonly ruleId: string;
  readonly name: string;
  readonly description: string;
  /** Matches every session that has the field the exception tests. */
  readonly query: string;
  /** The summary field the exception tests against the value list. */
  readonly exceptionField: string;
  readonly valueListId: string;
  /** The detection exception list that holds the "is in list" item. */
  readonly exceptionListId: string;
}

export const APPROVAL_RULES: readonly ApprovalRuleDefinition[] = [
  {
    ruleId: TOOL_NOT_APPROVED_RULE_ID,
    name: 'AI tool not approved',
    description:
      'A session of an AI coding tool that is not on the approved tools list. The exception "tool is in the approved list" removes the approved ones.',
    query: 'gen_ai.agent.name:*',
    exceptionField: 'gen_ai.agent.name',
    valueListId: APPROVED_TOOLS_LIST_ID,
    exceptionListId: 'ai-security-approved-tools-exceptions',
  },
  {
    ruleId: ACCOUNT_OUTSIDE_COMPANY_RULE_ID,
    name: 'AI tool used with an account outside the company',
    description:
      'A session of an AI coding tool whose account email has a domain that is not on the approved domains list. A session with no account email never matches.',
    query: 'ai_agent_session.requester_domain:*',
    exceptionField: 'ai_agent_session.requester_domain',
    valueListId: APPROVED_DOMAINS_LIST_ID,
    exceptionListId: 'ai-security-approved-domains-exceptions',
  },
];

/** A summary is rewritten while its session runs, so one alert per session is suppressed on its ID. A launch has no vendor ID, so its process stands in. */
export const SESSION_SUPPRESSION_FIELDS = ['ai_agent_session.id', 'process.entity_id'] as const;

/**
 * The body that creates a rule, with the ID of the exception list the set-up made for it. The
 * rules read the space's session summary index: it is the one place a session's tool and account
 * are fields of one document, and it works with no Entity Store. Nothing has run them yet.
 */
export const buildApprovalRuleBody = (
  definition: ApprovalRuleDefinition,
  spaceId: string,
  exceptionListSavedObjectId: string
) => ({
  rule_id: definition.ruleId,
  name: definition.name,
  description: definition.description,
  type: 'query' as const,
  language: 'kuery' as const,
  index: [getAiAgentSessionIndex(spaceId)],
  query: definition.query,
  interval: '5m',
  from: 'now-30m',
  to: 'now',
  // The rule reads the sessions written since its last run. A summary's @timestamp is when the session started,
  // so a session the job writes late, or writes again, would fall outside the window by that field.
  timestamp_override: 'event.ingested',
  timestamp_override_fallback_disabled: true,
  risk_score: 47,
  severity: 'medium' as const,
  // Off until the customer approves what they use, since an empty list makes every session alert.
  enabled: false,
  tags: ['AI security'],
  exceptions_list: [
    {
      id: exceptionListSavedObjectId,
      list_id: definition.exceptionListId,
      type: 'detection' as const,
      namespace_type: 'single' as const,
    },
  ],
  alert_suppression: {
    group_by: [...SESSION_SUPPRESSION_FIELDS],
    duration: { value: 168, unit: 'h' as const },
    missing_fields_strategy: 'suppress' as const,
  },
});

/** The exception list and its one item: the field is in the value list. */
export const buildApprovalExceptions = (definition: ApprovalRuleDefinition) => ({
  list: {
    list_id: definition.exceptionListId,
    name: `${definition.name}: approved`,
    description: 'Created by AI security set-up. Edit the approved values on the AI security page.',
    type: 'detection' as const,
    namespace_type: 'single' as const,
  },
  item: {
    item_id: `${definition.exceptionListId}-item`,
    list_id: definition.exceptionListId,
    type: 'simple' as const,
    name: 'In the approved list',
    description: 'Removes what the customer approved',
    namespace_type: 'single' as const,
    entries: [
      {
        field: definition.exceptionField,
        operator: 'included' as const,
        type: 'list' as const,
        list: { id: definition.valueListId, type: 'keyword' as const },
      },
    ],
  },
});
