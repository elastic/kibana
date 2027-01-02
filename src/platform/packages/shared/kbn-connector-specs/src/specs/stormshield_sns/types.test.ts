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
  BanIpInputSchema,
  GetIpBanStatusInputSchema,
  IpOrRangeSchema,
  SingleIpSchema,
} from './types';

const HOSTS = [
  '203.0.113.10',
  '2001:db8::10',
  '2001:DB8::10',
  '2001:0db8:0000:85a3:0000:0000:ac1f:8001',
  '::ffff:203.0.113.10',
];
const RANGES = ['203.0.113.20-203.0.113.30', '2001:db8::1-2001:db8::9'];
const NOT_A_HOST = ['0.0.0.0', '255.255.255.255', '::'];
const INVALID = [
  '',
  ' 203.0.113.10',
  '203.0.113.10\n',
  '203.0.113.0/24',
  'fw.example.com',
  '..',
  '203.0.113.10/../x',
  'fe80::1%eth0',
  '[::1]',
  '203.0.113.20-2001:db8::1',
  '203.0.113.20-203.0.113.300',
  '2001:db8::1-',
  '203.0.113.1-203.0.113.2-203.0.113.3',
];
const ok = (schema: z.ZodType, value: unknown) => schema.safeParse(value).success;

describe('Stormshield SNS input schemas', () => {
  it.each(HOSTS)('accepts the host %s everywhere', (address) => {
    expect(ok(SingleIpSchema, address)).toBe(true);
    expect(ok(IpOrRangeSchema, address)).toBe(true);
  });

  it.each(RANGES)('accepts the range %s only to unban', (address) => {
    expect(ok(IpOrRangeSchema, address)).toBe(true);
    expect(ok(GetIpBanStatusInputSchema, { address })).toBe(false);
    expect(ok(BanIpInputSchema, { address, durationSeconds: 300 })).toBe(false);
  });

  it.each(NOT_A_HOST)('refuses to ban or check %s', (address) => {
    expect(ok(SingleIpSchema, address)).toBe(false);
  });

  it.each(INVALID)('refuses %j everywhere', (address) => {
    expect(ok(SingleIpSchema, address)).toBe(false);
    expect(ok(IpOrRangeSchema, address)).toBe(false);
  });

  it.each([
    [SingleIpSchema, 'Use one IPv4 or IPv6 address, without a prefix or a range.'],
    [
      IpOrRangeSchema,
      'Use one IPv4 or IPv6 address, or a start-end range of one family, for example 203.0.113.20-203.0.113.30.',
    ],
  ])('says what it accepts when it refuses an address', (schema, message) => {
    for (const address of ['203.0.113.0/24', 'fw.example.com', '', undefined]) {
      const issues = schema.safeParse(address).error?.issues;
      expect(issues?.map((issue) => issue.message)).toEqual([message]);
    }
  });

  it.each([1, 300, 31_536_000])('accepts a ban of %s seconds', (durationSeconds) => {
    expect(ok(BanIpInputSchema, { address: HOSTS[0], durationSeconds })).toBe(true);
  });

  it.each([0, -1, 1.5, 31_536_001, '300', undefined])(
    'refuses a duration of %s',
    (durationSeconds) => {
      expect(ok(BanIpInputSchema, { address: HOSTS[0], durationSeconds })).toBe(false);
    }
  );

  it('refuses unknown keys', () => {
    expect(
      ok(BanIpInputSchema, { address: HOSTS[0], durationSeconds: 300, endAddress: HOSTS[0] })
    ).toBe(false);
  });
});
