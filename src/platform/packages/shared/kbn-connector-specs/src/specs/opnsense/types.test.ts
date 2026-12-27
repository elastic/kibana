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
  AliasIpInputSchema,
  FindAliasesByIpInputSchema,
  KillStateByIdInputSchema,
  KillStatesByIpInputSchema,
  ListAliasAddressesInputSchema,
  ListAliasesInputSchema,
  ListFirewallRulesInputSchema,
  ListStatesInputSchema,
  OpnsenseConfigSchema,
} from './types';

/** Why a value is refused, or nothing when it is accepted. */
const messages = (schema: z.ZodType, value: unknown) =>
  schema.safeParse(value).error?.issues.map(({ message }) => message);
const ok = (schema: z.ZodType, value: unknown) => messages(schema, value) === undefined;

const HTTPS_MESSAGE = 'Use an https:// URL.';
const IP_MESSAGE = 'Use one IPv4 or IPv6 address, without a prefix or a range.';
const RESERVED_MESSAGE = 'Use a single routable address, not 0.0.0.0, 255.255.255.255 or ::';
const IPV4_MESSAGE =
  'Use one IPv4 address. For IPv6, call listStates, then killStateById for each connection.';
const ALIAS_MESSAGE = 'Use the name of an alias, not . or ..';
const STATE_MESSAGE = 'Use the id of a connection as listStates returns it, such as a1b2/c3d4.';

describe('OPNsense input schemas', () => {
  describe('OpnsenseConfigSchema', () => {
    it.each(['https://opnsense.example.com', 'https://192.0.2.254:8443'])('accepts %s', (url) => {
      expect(ok(OpnsenseConfigSchema, { url })).toBe(true);
    });
    it.each(['http://opnsense.example.com', 'opnsense.example.com', ''])('refuses "%s"', (url) => {
      expect(messages(OpnsenseConfigSchema, { url })).toEqual([HTTPS_MESSAGE]);
    });
    it('refuses a URL that is too long, and an unknown setting', () => {
      const url = 'https://opnsense.example.com';
      expect(ok(OpnsenseConfigSchema, { url: `${url}/${'a'.repeat(2048)}` })).toBe(false);
      expect(ok(OpnsenseConfigSchema, { url, key: 'x' })).toBe(false);
    });
  });

  describe('ip', () => {
    it.each([
      ['203.0.113.10', '203.0.113.10'],
      ['2001:db8::10', '2001:db8::10'],
      // OPNsense answers not_an_address to a capital letter.
      ['2001:DB8::AB', '2001:db8::ab'],
      ['2001:0db8:0000:0000:0000:0000:0000:0010', '2001:db8::10'],
      ['2001:db8:0:0:1::1', '2001:db8::1:0:0:1'],
      ['64:ff9b::203.0.113.10', '64:ff9b::cb00:710a'],
      ['::FFFF:203.0.113.10', '::ffff:203.0.113.10'],
      ['0:0:0:0:0:ffff:cb00:710a', '::ffff:203.0.113.10'],
      ['::ffff:c000:5', '::ffff:192.0.0.5'],
      ['::cb00:710a', '::203.0.113.10'],
    ])('sends %s as the firewall writes it: %s', (ip, sent) => {
      expect(FindAliasesByIpInputSchema.parse({ ip })).toEqual({ ip: sent });
    });
    it.each([
      '203.0.113.0/24',
      '203.0.113.10-203.0.113.20',
      '203.0.113.10 ',
      '2001:db8::/64',
      'fe80::1%em0',
      'fw.example.com',
      '',
      // OPNsense empties the whole table when it receives this word in place of an address.
      'ALL',
    ])('refuses "%s"', (ip) => {
      expect(messages(FindAliasesByIpInputSchema, { ip })).toEqual([IP_MESSAGE]);
      expect(messages(AliasIpInputSchema, { alias: 'elastic_blocklist', ip })).toEqual([
        IP_MESSAGE,
      ]);
      expect(messages(ListStatesInputSchema, { ip })).toEqual([IP_MESSAGE]);
    });
    it.each(['0.0.0.0', '255.255.255.255', '::', '0:0:0:0:0:0:0:0'])(
      'refuses the reserved address %s',
      (ip) => {
        expect(messages(FindAliasesByIpInputSchema, { ip })).toEqual([RESERVED_MESSAGE]);
      }
    );
  });

  describe('ip of killStatesByIp', () => {
    it('accepts an IPv4 address', () => {
      expect(ok(KillStatesByIpInputSchema, { ip: '192.0.2.1' })).toBe(true);
    });
    // OPNsense removes : and / from the filter: 192.0.2.1/32 would end the connections of
    // 192.0.2.132, and an IPv6 address would end none and still answer ok.
    it.each(['2001:db8::1', '192.0.2.1/32', 'tcp', ''])('refuses "%s"', (ip) => {
      expect(messages(KillStatesByIpInputSchema, { ip })).toEqual([IPV4_MESSAGE]);
    });
    it.each(['0.0.0.0', '255.255.255.255'])('refuses the reserved address %s', (ip) => {
      expect(messages(KillStatesByIpInputSchema, { ip })).toEqual([RESERVED_MESSAGE]);
    });
  });

  describe('alias', () => {
    it.each(['elastic_blocklist', 'a'.repeat(31), 'bloque_{{ inputs.nom }}'])(
      'accepts "%s"',
      (alias) => {
        expect(ok(ListAliasAddressesInputSchema, { alias })).toBe(true);
      }
    );
    it.each(['', 'a'.repeat(32)])('refuses "%s"', (alias) => {
      expect(ok(ListAliasAddressesInputSchema, { alias })).toBe(false);
    });
    it.each(['.', '..'])('refuses %s, which would change the path', (alias) => {
      expect(messages(ListAliasAddressesInputSchema, { alias })).toEqual([ALIAS_MESSAGE]);
      expect(messages(AliasIpInputSchema, { alias, ip: '192.0.2.1' })).toEqual([ALIAS_MESSAGE]);
    });
  });

  describe('stateId', () => {
    it.each(['a1b2/c3d4', '6A7B8C9D00000001/0'])('accepts %s', (stateId) => {
      expect(ok(KillStateByIdInputSchema, { stateId })).toBe(true);
    });
    it.each(['a1b2', 'a1b2/', 'a1b2/c3d4/e5f6', '../c3d4', 'a1b2/..', 'a1b2/c3d4?x=1', ''])(
      'refuses "%s"',
      (stateId) => {
        expect(messages(KillStateByIdInputSchema, { stateId })).toEqual([STATE_MESSAGE]);
      }
    );
    it('refuses more than 64 characters', () => {
      expect(ok(KillStateByIdInputSchema, { stateId: `${'a'.repeat(64)}/1` })).toBe(false);
    });
  });

  describe('pages and searches', () => {
    it.each([
      ['listAliases', ListAliasesInputSchema, {}, 500],
      ['listAliasAddresses', ListAliasAddressesInputSchema, { alias: 'elastic_blocklist' }, 1000],
      ['listFirewallRules', ListFirewallRulesInputSchema, {}, 100],
      ['listStates', ListStatesInputSchema, { ip: '192.0.2.1' }, 500],
    ])('limits the pages of %s', (_name, schema, input, maxLimit) => {
      expect(ok(schema, input)).toBe(true);
      expect(ok(schema, { ...input, limit: 1, page: 1 })).toBe(true);
      expect(ok(schema, { ...input, limit: maxLimit, page: 10_000 })).toBe(true);
      for (const refused of [
        { limit: 0 },
        { limit: maxLimit + 1 },
        { limit: 1.5 },
        { page: 0 },
        { page: 10_001 },
        { unknown: 1 },
      ]) {
        expect(ok(schema, { ...input, ...refused })).toBe(false);
      }
    });

    it('limits the texts to search for', () => {
      const alias = 'elastic_blocklist';
      expect(ok(ListAliasAddressesInputSchema, { alias, search: '192.0.2.' })).toBe(true);
      expect(ok(ListAliasAddressesInputSchema, { alias, search: '' })).toBe(false);
      expect(ok(ListAliasAddressesInputSchema, { alias, search: '1'.repeat(46) })).toBe(false);
      expect(ok(ListFirewallRulesInputSchema, { search: 'wan elastic_blocklist' })).toBe(true);
      expect(ok(ListFirewallRulesInputSchema, { search: '' })).toBe(false);
      expect(ok(ListFirewallRulesInputSchema, { search: 'a'.repeat(256) })).toBe(false);
    });

    it('searches without the spaces and line breaks around the text', () => {
      expect(ListFirewallRulesInputSchema.parse({ search: ' elastic_blocklist\n' })).toEqual({
        search: 'elastic_blocklist',
      });
      expect(ok(ListFirewallRulesInputSchema, { search: ' \n' })).toBe(false);
    });

    // This search also reads the passwords that aliases contain, so it would let a caller guess one.
    it('has no search in the list of aliases', () => {
      expect(ok(ListAliasesInputSchema, { search: 'a' })).toBe(false);
    });
  });
});
