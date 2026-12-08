/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AI_POLICIES, getPolicyRuleId } from './policy_definitions';
import {
  buildPolicyWatchlistSource,
  getPolicyWatchlistRangeStart,
  getPolicyWatchlistSavedObjectId,
  getPolicyWatchlistSourceSavedObjectId,
} from './policy_watchlist';

describe('policy watchlist', () => {
  it('reads the range as two policy runs ago, from the policies schedule', () => {
    expect(getPolicyWatchlistRangeStart()).toBe('now-30m');
    expect(getPolicyWatchlistRangeStart('1m')).toBe('now-2m');
    expect(getPolicyWatchlistRangeStart('2h')).toBe('now-4h');
    expect(getPolicyWatchlistRangeStart('weekly')).toBe('now-30m');
  });

  it('reads the rule events on the account, from a source fixed in code', () => {
    expect(buildPolicyWatchlistSource('demo')).toMatchObject({
      type: 'index',
      name: 'ai-policy-findings',
      managed: true,
      indexPattern: '.rule-events',
      identifierField: 'user.email',
      sourceIdentifierField: 'data.user.email',
      range: { start: 'now-30m', end: 'now' },
    });
  });

  it('gives each space its own stable IDs', () => {
    expect(getPolicyWatchlistSavedObjectId('demo')).toBe('ai-policy-findings-watchlist-id-demo');
    expect(getPolicyWatchlistSourceSavedObjectId('demo')).not.toBe(
      getPolicyWatchlistSourceSavedObjectId('other')
    );
  });

  it('matches the space and the rule ID of every policy and no other', () => {
    const { queryRule } = buildPolicyWatchlistSource('demo');
    expect(queryRule).toBe(
      'space_id: "demo" and rule.id: ai-security-demo-* and status: "breached"'
    );
    const prefix = 'ai-security-demo-';
    for (const { id } of AI_POLICIES) {
      expect(getPolicyRuleId(id, 'demo').startsWith(prefix)).toBe(true);
    }
  });
});
