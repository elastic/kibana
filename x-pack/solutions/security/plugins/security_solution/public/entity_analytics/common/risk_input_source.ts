/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AI_POLICIES } from '../../../common/entity_analytics/ai_security/policies/policy_definitions';

interface SavedInput {
  readonly index?: string;
  readonly description?: string;
}

/** A saved risk input from a rule's events, not from a Security alert. Its source document is a rule event. */
export const isRuleEventInput = ({ index }: SavedInput): boolean =>
  !!index && index.includes('rule-events');

/**
 * What a rule-event input is called: "Policy finding", with its policy's name where the saved description
 * names a rule of a policy, as `Policy finding from ai-security-<space>-<policy id>`.
 */
export const describeRuleEventInput = ({ description }: SavedInput): string => {
  const ruleId = description?.replace(/^Policy finding from /, '');
  const policy = ruleId ? AI_POLICIES.find(({ id }) => ruleId.endsWith(`-${id}`)) : undefined;
  return policy ? `Policy finding · ${policy.name}` : 'Policy finding';
};
