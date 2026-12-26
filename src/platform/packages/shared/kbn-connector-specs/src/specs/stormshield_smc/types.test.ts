/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { z } from '@kbn/zod/v4';
import {
  CreateFilterRuleInputSchema,
  CreateHostInputSchema,
  DeleteFilterRuleInputSchema,
  DeployConfigurationInputSchema,
  GetDeploymentStatusInputSchema,
  GetFirewallInputSchema,
  GroupMembersInputSchema,
  ListFilterRulesInputSchema,
  ListFirewallsInputSchema,
  ListFoldersInputSchema,
  ListObjectsInputSchema,
} from './types';

const messages = (schema: z.ZodType, value: unknown) =>
  schema.safeParse(value).error?.issues.map(({ message }) => message) ?? [];
const ok = (schema: z.ZodType, value: unknown) => schema.safeParse(value).success;

const host = { name: 'blocked-203.0.113.10', address: '203.0.113.10' };
const change = { group: 'soc-blocklist', members: ['blocked-203.0.113.10'] };
const owner = { ownerType: 'folder', owner: 'MySMC' };
const blocklist = { uuid: '93a6a0a3-aa28-4a71-b6b1-59f956057780', name: 'soc-blocklist' };
const rule = { ...owner, name: 'Block', action: 'block', sources: [blocklist] };
const RULE_UUID = '15fa884e-5498-49c7-8f96-fc6b971103f7';

describe('Stormshield SMC input schemas', () => {
  it.each([
    [ListFirewallsInputSchema, {}],
    [ListFirewallsInputSchema, { status: 'Non-Critical', limit: 100, offset: 100 }],
    [GetFirewallInputSchema, { name: 'My Firewall' }],
    [ListObjectsInputSchema, { objectType: 'groups', search: 'block' }],
    [CreateHostInputSchema, { ...host, comment: 'Alert 42' }],
    [GroupMembersInputSchema, { ...change, group: '93a6a0a3-aa28-4a71-b6b1-59f956057780' }],
    [ListFoldersInputSchema, {}],
    [ListFilterRulesInputSchema, { ownerType: 'firewall', owner: 'My Firewall' }],
    [ListFilterRulesInputSchema, { ...owner, object: 'soc-blocklist', limit: 100, offset: 100 }],
    [CreateFilterRuleInputSchema, rule],
    [CreateFilterRuleInputSchema, { ...rule, position: 'last', priority: 'low', enabled: false }],
    [CreateFilterRuleInputSchema, { ...rule, position: RULE_UUID, logLevel: 'minor' }],
    [
      CreateFilterRuleInputSchema,
      {
        ownerType: 'firewall',
        owner: 'fw-paris',
        name: 'Allow',
        action: 'pass',
        destinations: [{ uuid: 'network-any', name: 'Any' }],
      },
    ],
    [DeleteFilterRuleInputSchema, { uuid: RULE_UUID }],
    [DeployConfigurationInputSchema, { firewalls: ['fw-paris'], comment: 'Alert 42' }],
    [GetDeploymentStatusInputSchema, {}],
  ])('accepts a valid input', (schema, input) => {
    expect(messages(schema, input)).toEqual([]);
  });

  it.each(['203.0.113.10', '2001:db8::10', '::ffff:203.0.113.10'])(
    'accepts the address %s',
    (address) => {
      expect(ok(CreateHostInputSchema, { ...host, address })).toBe(true);
    }
  );

  it.each(['0.0.0.0', '255.255.255.255', '::'])('refuses to create a host for %s', (address) => {
    expect(messages(CreateHostInputSchema, { ...host, address })).toEqual([
      'Use a single routable address, not 0.0.0.0, 255.255.255.255 or ::',
    ]);
  });

  it.each(['203.0.113.0/24', '203.0.113.1-203.0.113.9', 'host.example.com', ''])(
    'says what it accepts when it refuses the address %j',
    (address) => {
      expect(messages(CreateHostInputSchema, { ...host, address })).toEqual([
        'Use one IPv4 or IPv6 address, without a prefix or a range.',
      ]);
    }
  );

  it.each([
    [CreateHostInputSchema, (name: string) => ({ ...host, name })],
    [GroupMembersInputSchema, (group: string) => ({ ...change, group })],
    [GroupMembersInputSchema, (member: string) => ({ ...change, members: [member] })],
    [GetFirewallInputSchema, (name: string) => ({ name })],
    [DeployConfigurationInputSchema, (firewall: string) => ({ firewalls: [firewall] })],
    [ListFilterRulesInputSchema, (name: string) => ({ ...owner, owner: name })],
    [CreateFilterRuleInputSchema, (name: string) => ({ ...rule, owner: name })],
  ])('refuses a name that would change the path of the request', (schema, input) => {
    expect(messages(schema, input('.'))).toEqual(['Must not be . or ..']);
    expect(messages(schema, input('..'))).toEqual(['Must not be . or ..']);
    expect(ok(schema, input(''))).toBe(false);
    expect(ok(schema, input('...'))).toBe(true);
  });

  it('refuses a rule that would apply to all traffic', () => {
    expect(messages(CreateFilterRuleInputSchema, { ...rule, sources: undefined })).toEqual([
      'Give sources, destinations or both. Without them, the rule applies to all traffic.',
    ]);
  });

  it('refuses a priority for the rule of a firewall', () => {
    const input = { ...rule, ownerType: 'firewall', owner: 'fw-paris', priority: 'high' };
    expect(messages(CreateFilterRuleInputSchema, input)).toEqual([
      'Only the rules of a folder have a priority.',
    ]);
  });

  it('says which positions a rule can take', () => {
    expect(messages(CreateFilterRuleInputSchema, { ...rule, position: 'top' })).toEqual([
      'Use first, last, or the UUID of an existing rule.',
    ]);
  });

  it('limits the lengths', () => {
    expect(ok(CreateHostInputSchema, { ...host, name: 'a'.repeat(255) })).toBe(true);
    expect(ok(CreateHostInputSchema, { ...host, name: 'a'.repeat(256) })).toBe(false);
    expect(ok(GetFirewallInputSchema, { name: 'a'.repeat(127) })).toBe(true);
    expect(ok(GetFirewallInputSchema, { name: 'a'.repeat(128) })).toBe(false);
    expect(ok(CreateHostInputSchema, { ...host, comment: 'a'.repeat(255) })).toBe(true);
    expect(ok(CreateHostInputSchema, { ...host, comment: 'a'.repeat(256) })).toBe(false);
    const firewalls = ['fw-paris'];
    const deployment = (length: number) => ({ firewalls, comment: 'a'.repeat(length) });
    expect(ok(DeployConfigurationInputSchema, deployment(1000))).toBe(true);
    expect(ok(DeployConfigurationInputSchema, deployment(1001))).toBe(false);
  });

  it.each([
    ['no member', GroupMembersInputSchema, { ...change, members: [] }],
    ['1001 members', GroupMembersInputSchema, { ...change, members: Array(1001).fill('a') }],
    ['no firewall', DeployConfigurationInputSchema, { firewalls: [] }],
    ['a text instead of a list', DeployConfigurationInputSchema, { firewalls: 'all' }],
    ['501 firewalls', DeployConfigurationInputSchema, { firewalls: Array(501).fill('a') }],
    ['a page of 101', ListFirewallsInputSchema, { limit: 101 }],
    ['a negative offset', ListObjectsInputSchema, { objectType: 'hosts', offset: -1 }],
    ['no object type', ListObjectsInputSchema, { search: 'block' }],
    ['another object type', ListObjectsInputSchema, { objectType: 'services' }],
    ['another owner of rules', ListFilterRulesInputSchema, { ownerType: 'group', owner: 'a' }],
    ['an empty list of objects', CreateFilterRuleInputSchema, { ...rule, sources: [] }],
    ['101 objects', CreateFilterRuleInputSchema, { ...rule, sources: Array(101).fill(blocklist) }],
    [
      'an object without its UUID',
      CreateFilterRuleInputSchema,
      { ...rule, sources: [{ name: blocklist.name }] },
    ],
    [
      'an action that needs more settings',
      CreateFilterRuleInputSchema,
      { ...rule, action: 'decrypt' },
    ],
  ])('refuses %s', (_label, schema, input) => {
    expect(ok(schema, input)).toBe(false);
  });

  it.each([
    [ListFirewallsInputSchema, { state: 'Critical' }],
    [ListObjectsInputSchema, { objectType: 'hosts', name: 'x' }],
    [CreateHostInputSchema, { ...host, ip: '203.0.113.10' }],
    [GroupMembersInputSchema, { ...change, elements: [] }],
    [DeployConfigurationInputSchema, { firewalls: ['fw-paris'], target: 'all' }],
    [GetDeploymentStatusInputSchema, { revision: '00042' }],
    [ListFoldersInputSchema, { name: 'MySMC' }],
    [ListFilterRulesInputSchema, { ...owner, search: 'soc' }],
    [CreateFilterRuleInputSchema, { ...rule, fromSrc: [blocklist] }],
    [DeleteFilterRuleInputSchema, { uuid: RULE_UUID, name: 'Block' }],
  ])('refuses an unknown field', (schema, input) => {
    expect(ok(schema, input)).toBe(false);
  });
});
