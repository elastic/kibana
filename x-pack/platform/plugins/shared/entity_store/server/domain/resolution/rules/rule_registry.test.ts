/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ACCOUNT_DOMAIN_SID_INCLUSION,
  ENTRA_GUID_INCLUSION,
  RESOLUTION_RULE_CONFIGS,
  WINDOWS_NON_PERSON_SID_EXCLUSION,
  getResolutionRuleConfig,
} from './rule_registry';
import { RESOLUTION_RULE_IDS } from '../../../../common/domain/resolution_rules/constants';

/**
 * ES|QL `RLIKE` compiles through Lucene's automaton (`RegExp.ALL`). `^` / `$`
 * are not anchors — they match literal characters — and the pattern already
 * has to cover the entire string. A PCRE-style `^S-1-5-` therefore matches
 * nothing; `NOT RLIKE '^(S-1-5-18|…)$'` is vacuously true and lets LocalSystem
 * merge. See regexp-syntax.md ("Unsupported operators").
 */
describe('RLIKE value gates use Lucene automaton syntax', () => {
  const patterns = [
    ['Windows non-person SID exclusion', WINDOWS_NON_PERSON_SID_EXCLUSION],
    ['Entra GUID inclusion', ENTRA_GUID_INCLUSION],
    ['Account-domain SID inclusion', ACCOUNT_DOMAIN_SID_INCLUSION],
  ] as const;

  it.each(patterns)('%s does not use ^ or $ anchors', (_name, pattern) => {
    expect(pattern.startsWith('^')).toBe(false);
    expect(pattern.endsWith('$')).toBe(false);
    expect(pattern.includes('$')).toBe(false);
  });

  it('expresses the account-domain SID prefix with an explicit wildcard', () => {
    expect(ACCOUNT_DOMAIN_SID_INCLUSION).toBe('s-1-5-21-.*');
  });

  it('matches well-known SIDs as whole strings', () => {
    expect(WINDOWS_NON_PERSON_SID_EXCLUSION).toBe(
      '(s-1-5-18|s-1-5-19|s-1-5-20|s-1-5-32-54[4-9]|s-1-5-32-55[0-4])'
    );
  });

  it('matches a GUID as a whole string', () => {
    expect(ENTRA_GUID_INCLUSION).toBe('[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}');
  });
});

/**
 * A lowercased match value never matches an uppercase gate, so a rule with
 * `lowercase: true` and an uppercase gate silently links nothing.
 */
describe('built-in matchers compare lowercased values', () => {
  const matcherConfigs = RESOLUTION_RULE_CONFIGS.flatMap(({ id, matcher }) =>
    matcher ? [[id, matcher] as const] : []
  );

  it.each(matcherConfigs)('%s lowercases its match value', (_id, { lowercase }) => {
    expect(lowercase).toBe(true);
  });

  it.each(matcherConfigs)(
    '%s uses lowercase gate patterns',
    (_id, { inclusionPattern, exclusionPattern }) => {
      expect(inclusionPattern).toBe(inclusionPattern?.toLowerCase());
      expect(exclusionPattern).toBe(exclusionPattern?.toLowerCase());
    }
  );
});

describe('OOTB rule enablement', () => {
  it('disables the CrowdStrike and UPN rules whose feeders no longer create entities', () => {
    expect(
      getResolutionRuleConfig(RESOLUTION_RULE_IDS.CROWDSTRIKE_SID_BRIDGE)?.defaultEnabled
    ).toBe(false);
    expect(
      getResolutionRuleConfig(RESOLUTION_RULE_IDS.UPN_CROSS_FIELD_BRIDGE)?.defaultEnabled
    ).toBe(false);
  });
});
