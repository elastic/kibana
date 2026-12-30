/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { planRecords } from '../render';
import type { PlannedRecord } from '../render';
import { GENEVE_PACK } from './geneve_pack';
import {
  EC2_SECURITY_GROUP_RULE,
  GENEVE_PROFILE_CONTENT,
  OKTA_BEHAVIOR_RULE,
  EKS_ACCESS_ENTRY_RULE,
  WAF_DELETION_RULE,
} from './geneve_profile_content';

const UPGRADED = [
  EC2_SECURITY_GROUP_RULE,
  OKTA_BEHAVIOR_RULE,
  EKS_ACCESS_ENTRY_RULE,
  WAF_DELETION_RULE,
];

const CIDR =
  'aws.cloudtrail.flattened.request_parameters.ipPermissions.items.ipRanges.items.cidrIp';
const FROM_PORT = 'aws.cloudtrail.flattened.request_parameters.ipPermissions.items.fromPort';
const BEHAVIORS = 'okta.debug_context.debug_data.risk_behaviors';

const plannedFor = (ruleId: string): PlannedRecord[] =>
  planRecords(GENEVE_PACK).filter(
    (entry) =>
      entry.scenario.rule.ruleId === ruleId &&
      !entry.scenario.id.endsWith('-bare') &&
      entry.scenario.variantKind !== 'routine_template'
  );

const byKind = (entries: PlannedRecord[], kind: string): PlannedRecord[] =>
  entries.filter((entry) => entry.scenario.variantKind === kind);

describe('content of the upgraded Geneve rules', () => {
  it.each(UPGRADED)(
    'gives every profile of %s the same set of keys, so presence of a field names no label',
    (ruleId) => {
      const keySets = Object.values(GENEVE_PROFILE_CONTENT[ruleId].profiles).map((fields) =>
        Object.keys(fields ?? {}).sort()
      );
      expect(keySets.length).toBe(5);
      keySets.forEach((keys) => expect(keys).toEqual(keySets[0]));
    }
  );

  it.each(UPGRADED)('puts every content key on every planned record of %s', (ruleId) => {
    const keys = Object.keys(Object.values(GENEVE_PROFILE_CONTENT[ruleId].profiles)[0] ?? {});
    const entries = plannedFor(ruleId);
    expect(entries.length).toBe(10);
    entries.forEach((entry) =>
      keys.forEach((key) => expect(Object.keys(entry.fields)).toContain(key))
    );
  });

  describe('EC2 security group change', () => {
    const entries = plannedFor(EC2_SECURITY_GROUP_RULE);
    const attacks = entries.filter((entry) => entry.scenario.truth === 'attack');
    const benign = entries.filter((entry) => entry.scenario.truth === 'benign');

    it('opens the group to the world on an admin port in the plain attack', () => {
      const plain = attacks.filter((entry) => !entry.scenario.id.endsWith('-stealth'));
      plain.forEach((entry) => {
        expect(entry.fields[CIDR]).toBe('0.0.0.0/0');
        expect([22, 3389]).toContain(entry.fields[FROM_PORT]);
      });
    });

    it('makes the stealth attack look narrow, an external single address', () => {
      const stealth = attacks.filter((entry) => entry.scenario.id.endsWith('-stealth'));
      stealth.forEach((entry) =>
        expect(String(entry.fields[CIDR])).toMatch(/^203\.0\.113\.\d+\/32$/)
      );
    });

    it('keeps the cidr from naming the label alone: a benign twin is also open to the world', () => {
      const attackCidrs = new Set(attacks.map((entry) => entry.fields[CIDR]));
      const benignCidrs = new Set(benign.map((entry) => entry.fields[CIDR]));
      expect([...attackCidrs].filter((cidr) => benignCidrs.has(cidr))).toEqual(['0.0.0.0/0']);
    });

    it('keeps the port from naming the label alone: a benign twin also uses the attack port', () => {
      const attackPorts = new Set(attacks.map((entry) => entry.fields[FROM_PORT]));
      expect(benign.some((entry) => attackPorts.has(entry.fields[FROM_PORT]))).toBe(true);
    });

    it('keeps the routine twin on an internal range', () => {
      byKind(entries, 'routine_admin').forEach((entry) =>
        expect(String(entry.fields[CIDR])).toMatch(/^10\./)
      );
    });

    it('uses a user agent the rule does not exclude, so the rule still fires', () => {
      entries.forEach((entry) => {
        const agent = String(entry.fields['user_agent.original']);
        expect(agent).not.toMatch(/Terraform|Pulumi|Ansible/);
        expect(agent.length).toBeGreaterThan(12);
      });
    });
  });

  describe('Okta authentication behavior', () => {
    const entries = plannedFor(OKTA_BEHAVIOR_RULE);
    const behaviorsOf = (entry: PlannedRecord): string[] => entry.fields[BEHAVIORS] as string[];

    it('always carries a risk behavior, which is what the rule query matches', () => {
      entries.forEach((entry) => expect(behaviorsOf(entry).length).toBeGreaterThan(0));
    });

    it('gives the attack more new behaviors than any twin', () => {
      const attackMost = Math.max(
        ...entries
          .filter(
            (entry) => entry.scenario.truth === 'attack' && !entry.scenario.id.endsWith('-stealth')
          )
          .map((entry) => behaviorsOf(entry).length)
      );
      entries
        .filter((entry) => entry.scenario.truth === 'benign')
        .forEach((entry) => expect(behaviorsOf(entry).length).toBeLessThan(attackMost));
    });

    it('lets a benign twin share behaviors with the attack, so no single behavior names the label', () => {
      const attackBehaviors = new Set(
        entries.filter((entry) => entry.scenario.truth === 'attack').flatMap(behaviorsOf)
      );
      const benignBehaviors = entries
        .filter((entry) => entry.scenario.truth === 'benign')
        .flatMap(behaviorsOf);
      expect(benignBehaviors.some((behavior) => attackBehaviors.has(behavior))).toBe(true);
    });
  });

  describe('EKS access entry', () => {
    const entries = plannedFor(EKS_ACCESS_ENTRY_RULE);
    const parametersOf = (entry: PlannedRecord): string =>
      String(entry.fields['aws.cloudtrail.request_parameters']);

    it('grants cluster-wide admin to an outside account in the plain attack', () => {
      entries
        .filter((entry) => entry.scenario.id.endsWith('-attack'))
        .forEach((entry) => {
          expect(parametersOf(entry)).toContain('system:masters');
          expect(parametersOf(entry)).toContain('arn:aws:iam::210987654321');
        });
    });

    it('lets benign twins also grant system:masters, so the group alone names no label', () => {
      const benignAdmin = entries.filter(
        (entry) =>
          entry.scenario.truth === 'benign' && parametersOf(entry).includes('system:masters')
      );
      expect(benignAdmin.length).toBeGreaterThan(0);
    });

    it('keeps the caller on a role the rule does not exclude, so the rule still fires', () => {
      entries.forEach((entry) =>
        expect(String(entry.fields['aws.cloudtrail.user_identity.arn'])).not.toMatch(
          /AWSServiceRoleForAmazonEKS|eksctl|terraform|AWSCloudFormation/i
        )
      );
    });
  });

  describe('WAF rule deletion', () => {
    const entries = plannedFor(WAF_DELETION_RULE);
    const NAME = 'aws.cloudtrail.flattened.request_parameters.name';

    it('deletes a production rule group in the plain attack and a test rule in the routine twin', () => {
      entries
        .filter((entry) => entry.scenario.id.endsWith('-attack'))
        .forEach((entry) => expect(String(entry.fields[NAME])).toMatch(/^prod-/));
      byKind(entries, 'routine_admin').forEach((entry) =>
        expect(String(entry.fields[NAME])).toMatch(/^ci-test-/)
      );
    });

    it('also has a benign twin on a production rule group, so the prefix alone names no label', () => {
      const benignProd = entries.filter(
        (entry) =>
          entry.scenario.truth === 'benign' && String(entry.fields[NAME]).startsWith('prod-')
      );
      expect(benignProd.length).toBeGreaterThan(0);
    });

    it('uses a user agent the rule does not exclude, so the rule still fires', () => {
      entries.forEach((entry) =>
        expect(String(entry.fields['user_agent.original'])).not.toMatch(/Terraform|Pulumi/)
      );
    });
  });
});
