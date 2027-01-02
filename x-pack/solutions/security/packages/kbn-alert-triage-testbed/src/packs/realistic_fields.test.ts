/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEarlierOccurrence, planRecords } from '../render';
import type { PlannedRecord } from '../render';
import { GH_NEW_IP, THIN_PACK } from './thin_pack';
import { OKTA_SSO_UNKNOWN_DEVICE, OKTA_SSO_UNKNOWN_DEVICE_ROUTINE } from './volume_okta_rules';
import { VOLUME_PACK } from './volume_pack';

const SSO_RULE = OKTA_SSO_UNKNOWN_DEVICE.rule.ruleId;
const GH_RULE = GH_NEW_IP.rule.ruleId;

const alertsOf = (ruleId: string): PlannedRecord[] =>
  planRecords([...THIN_PACK, ...VOLUME_PACK], {
    recurrence: { profile: 'routine_heavy', seed: 'seed' },
  }).filter((entry) => entry.scenario.rule.ruleId === ruleId && !isEarlierOccurrence(entry));

const RISK = 'okta.debug_context.debug_data.risk_level';
const BEHAVIORS = ['New_IP', 'New_City', 'New_Country'].map(
  (name) => `okta.debug_context.debug_data.behaviors.${name}`
);

const valuesIn = (entries: PlannedRecord[], field: string): Set<unknown> =>
  new Set(entries.map((entry) => entry.fields[field]));

describe('SSO alerts carry the fields the Okta integration writes', () => {
  const alerts = alertsOf(SSO_RULE);

  it('gives every alert behaviors, risk level and network details', () => {
    expect(alerts.length).toBeGreaterThan(30);
    for (const { fields } of alerts) {
      for (const field of [
        ...BEHAVIORS,
        RISK,
        'okta.security_context.as.number',
        'okta.security_context.isp',
      ]) {
        expect(fields[field]).toBeDefined();
      }
    }
  });

  it('derives the risk level from the address, city and country behaviors', () => {
    for (const { fields } of alerts) {
      const novel = BEHAVIORS.filter((field) => fields[field] === 'POSITIVE').length;
      expect(fields[RISK]).toBe(novel === 0 ? 'LOW' : novel === 3 ? 'HIGH' : 'MEDIUM');
    }
  });

  it('shows every risk level and every network in both attacks and benign alerts', () => {
    const attacks = alerts.filter((entry) => entry.scenario.truth === 'attack');
    const benign = alerts.filter((entry) => entry.scenario.truth === 'benign');
    for (const field of [RISK, ...BEHAVIORS]) {
      for (const value of valuesIn(attacks, field)) {
        expect(valuesIn(benign, field)).toContain(value);
      }
    }
    expect(valuesIn(attacks, 'okta.security_context.isp')).toContain('Example Cloud Compute');
    expect(valuesIn(benign, 'okta.security_context.isp')).toContain('Example Cloud Compute');
  });

  it('keeps a routine story on one kind of network', () => {
    for (const story of OKTA_SSO_UNKNOWN_DEVICE_ROUTINE) {
      const networks = new Set(story.variants.map((fields) => fields['okta.security_context.isp']));
      expect(networks.size).toBe(1);
    }
  });
});

describe('GitHub new-address alerts carry the fields the GitHub integration writes', () => {
  const alerts = alertsOf(GH_RULE);

  it('gives every alert a token and an access type', () => {
    expect(alerts.length).toBeGreaterThan(30);
    for (const { fields } of alerts) {
      expect(fields['github.programmatic_access_type']).toBeDefined();
      expect(fields['github.token_id']).toBeDefined();
      expect(fields['github.hashed_token']).toEqual(expect.any(String));
    }
  });

  it('ties a scripting client to a classic token, and shows each token type in attacks and benign alerts', () => {
    const access = (agent: string) =>
      alerts
        .filter((entry) => String(entry.fields['github.user_agent']).startsWith(agent))
        .map((entry) => entry.fields['github.programmatic_access_type']);
    expect(new Set(access('python-requests'))).toEqual(new Set(['personal access token (classic)']));
    expect(new Set(access('git/'))).toEqual(
      new Set(['personal access token (fine-grained)', 'personal access token (classic)'])
    );
    const attacks = alerts.filter((entry) => entry.scenario.truth === 'attack');
    const benign = alerts.filter((entry) => entry.scenario.truth === 'benign');
    for (const value of valuesIn(attacks, 'github.programmatic_access_type')) {
      expect(valuesIn(benign, 'github.programmatic_access_type')).toContain(value);
    }
  });

  it('uses one token per user', () => {
    const tokens = new Map<string, Set<unknown>>();
    for (const { fields } of alerts) {
      const user = String(fields['github.actor']);
      tokens.set(user, (tokens.get(user) ?? new Set()).add(fields['github.token_id']));
    }
    for (const set of tokens.values()) expect(set.size).toBe(1);
  });
});
