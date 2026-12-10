/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  AI_POLICIES,
  POLICY_SCHEDULE,
  getPolicyRuleId,
} from '../../../../../common/entity_analytics/ai_security/policies/policy_definitions';
import { getBuiltInIndexSources } from '../entity_sources/built_in_index_sources';
import { getAiPolicyFindingsWatchlist } from './ai_policy_findings_watchlist';

describe('getAiPolicyFindingsWatchlist', () => {
  it('is a managed watchlist with a modifier of 1, so no score moves', () => {
    expect(getAiPolicyFindingsWatchlist('demo')).toMatchObject({
      id: 'ai-policy-findings-watchlist-id-demo',
      name: 'AI policy findings',
      description: 'Users whose AI tool account has a policy finding that matches now.',
      managed: true,
      riskModifier: 1,
    });
  });

  it('has one index source, read on the rule events by the account', () => {
    const { entitySources } = getAiPolicyFindingsWatchlist('demo');
    expect(entitySources).toHaveLength(1);
    expect(entitySources[0]).toMatchObject({
      type: 'index',
      name: 'ai-policy-findings',
      managed: true,
      enabled: true,
      indexPattern: '.rule-events',
      identifierField: 'user.email',
      sourceIdentifierField: 'data.user.email',
    });
  });

  it('matches the rule ID of every policy in the space, and the policies schedule gives the range', () => {
    const [source] = getAiPolicyFindingsWatchlist('demo').entitySources;
    expect(source.queryRule).toBe(
      'space_id: "demo" and rule.id: ai-security-demo-* and status: "breached"'
    );
    for (const { id } of AI_POLICIES) {
      expect(getPolicyRuleId(id, 'demo').startsWith('ai-security-demo-')).toBe(true);
    }
    // two runs ago to now
    expect(POLICY_SCHEDULE).toBe('15m');
    expect(source.range).toEqual({ start: 'now-30m', end: 'now' });
  });

  it('is the source the sync reads as Kibana, with the ID the sync knows it by', () => {
    const [{ source }] = getBuiltInIndexSources('demo');
    expect(source).toEqual(getAiPolicyFindingsWatchlist('demo').entitySources[0]);
  });
});
