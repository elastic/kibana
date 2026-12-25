/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { planRecords } from '../render';
import { GENEVE_PACK } from './geneve_pack';
import { ROUTINE_STORIES } from './geneve_routine_templates';
import {
  EC2_SECURITY_GROUP_RULE,
  EKS_ACCESS_ENTRY_RULE,
  OKTA_BEHAVIOR_RULE,
} from './geneve_profile_content';

const templates = GENEVE_PACK.filter((scenario) => scenario.variantKind === 'routine_template');
const recordsOf = (ruleId: string) =>
  planRecords(templates.filter((scenario) => scenario.rule.ruleId === ruleId));

describe('routine templates', () => {
  it('are benign, routine, model-drafted and never paired with an attack, so pair ranking cannot see them', () => {
    expect(templates.length).toBeGreaterThan(0);
    for (const scenario of templates) {
      expect(scenario.truth).toBe('benign');
      expect(scenario.twinClass).toBe('routine');
      expect(scenario.provenance).toBe('llm-drafted');
      expect(scenario.baseScenarioId).toBeUndefined();
    }
  });

  it('give each dev rule the planned number of records', () => {
    expect(recordsOf(EC2_SECURITY_GROUP_RULE)).toHaveLength(30);
    expect(recordsOf(OKTA_BEHAVIOR_RULE)).toHaveLength(30);
    expect(recordsOf(EKS_ACCESS_ENTRY_RULE)).toHaveLength(10);
  });

  it('are built only for rules that have stories', () => {
    expect(new Set(templates.map((scenario) => scenario.rule.ruleId))).toEqual(
      new Set(Object.keys(ROUTINE_STORIES))
    );
  });

  it('keep EC2 ingress inside private or office ranges, never world-open', () => {
    const cidrs = recordsOf(EC2_SECURITY_GROUP_RULE).map(
      (entry) =>
        entry.fields[
          'aws.cloudtrail.flattened.request_parameters.ipPermissions.items.ipRanges.items.cidrIp'
        ]
    );
    expect(cidrs.every((cidr) => typeof cidr === 'string' && !cidr.startsWith('0.0.0.0'))).toBe(
      true
    );
    expect(cidrs.every((cidr) => !String(cidr).endsWith('/32'))).toBe(true);
  });

  it('carry the same content keys as the attacks of the rule, so a model sees the same fields', () => {
    const attack = planRecords(
      GENEVE_PACK.filter((s) => s.id === `geneve-${EC2_SECURITY_GROUP_RULE}-attack`)
    )[0];
    const contentKeys = Object.keys(attack.fields).filter((key) =>
      key.includes('request_parameters')
    );
    for (const entry of recordsOf(EC2_SECURITY_GROUP_RULE)) {
      expect(Object.keys(entry.fields)).toEqual(expect.arrayContaining(contentKeys));
    }
  });

  it('give Okta records risk behaviours that are not the attack set', () => {
    const attackBehaviors = ['New Device', 'New IP', 'New Geo-Location', 'New Country'];
    for (const entry of recordsOf(OKTA_BEHAVIOR_RULE)) {
      const behaviors = entry.fields['okta.debug_context.debug_data.risk_behaviors'] as string[];
      expect(behaviors.length).toBeGreaterThan(0);
      expect(behaviors.length).toBeLessThan(attackBehaviors.length);
    }
  });

  it('use a user agent the EC2 rule does not exclude, so the rule still fires', () => {
    recordsOf(EC2_SECURITY_GROUP_RULE).forEach((entry) =>
      expect(String(entry.fields['user_agent.original'])).not.toMatch(/Terraform|Pulumi|Ansible/)
    );
  });

  it('carry a user name on every record, as the attack and twin records do, so presence of the field names no label', () => {
    planRecords(templates).forEach((entry) => expect(entry.fields['user.name']).toBeDefined());
  });

  it('use distinct record keys', () => {
    const keys = planRecords(templates).map((entry) => entry.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
