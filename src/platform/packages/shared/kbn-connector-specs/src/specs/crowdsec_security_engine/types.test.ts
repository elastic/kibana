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
  AlertIdInputSchema,
  BlockIpInputSchema,
  IpInputSchema,
  SearchAlertsInputSchema,
  UnblockIpInputSchema,
} from './types';

const ADDRESSES = ['192.0.2.10', '2001:db8::1', '2001:DB8::1', '::ffff:192.0.2.10'];
const RANGES = ['198.51.100.0/24', '10.0.0.0/8', '2001:db8::/32', '2001::/16'];
const TOO_WIDE = ['0.0.0.0/0', '10.0.0.0/7', '::/0', '2000::/15'];
const NOT_A_HOST = ['0.0.0.0', '255.255.255.255', '::'];
const INVALID = [
  '',
  '999.1.1.1',
  'example.com',
  '192.0.2.20 ',
  '192.0.2.20\n',
  '192.0.2.0/33',
  '192.0.2.1-192.0.2.9',
  '..',
];
const BLOCK = { ip: '192.0.2.10', durationSeconds: 14400, reason: 'manual test' };

const accepts = (schema: z.ZodType, value: unknown) => schema.safeParse(value).success;

describe('CrowdSec Security Engine input schemas', () => {
  it.each([...ADDRESSES, ...RANGES])('accepts %s everywhere', (ip) => {
    expect(accepts(IpInputSchema, { ip })).toBe(true);
    expect(accepts(UnblockIpInputSchema, { ip })).toBe(true);
    expect(accepts(BlockIpInputSchema, { ...BLOCK, ip })).toBe(true);
    expect(accepts(SearchAlertsInputSchema, { source: ip })).toBe(true);
  });

  it.each([...TOO_WIDE, ...NOT_A_HOST])('refuses to block %s, but can lift it', (ip) => {
    expect(accepts(BlockIpInputSchema, { ...BLOCK, ip })).toBe(false);
    expect(accepts(UnblockIpInputSchema, { ip })).toBe(true);
  });

  it.each(INVALID)('refuses %j everywhere', (ip) => {
    expect(accepts(IpInputSchema, { ip })).toBe(false);
    expect(accepts(UnblockIpInputSchema, { ip })).toBe(false);
    expect(accepts(BlockIpInputSchema, { ...BLOCK, ip })).toBe(false);
    expect(accepts(SearchAlertsInputSchema, { source: ip })).toBe(false);
  });

  it.each([60, 14_400, 31_536_000])('accepts a block of %s seconds', (durationSeconds) => {
    expect(accepts(BlockIpInputSchema, { ...BLOCK, durationSeconds })).toBe(true);
  });

  it.each([0, -1, 59, 90.5, 31_536_001, '14400', undefined])(
    'refuses a duration of %s',
    (durationSeconds) => {
      expect(accepts(BlockIpInputSchema, { ...BLOCK, durationSeconds })).toBe(false);
    }
  );

  it.each([
    ['a', true],
    ['a'.repeat(255), true],
    ['a'.repeat(256), false],
    ['', false],
    [undefined, false],
  ])('checks the reason (%#)', (reason, accepted) => {
    expect(accepts(BlockIpInputSchema, { ...BLOCK, reason })).toBe(accepted);
  });

  it.each([
    [51, 51],
    ['51', 51],
  ])('reads the alert ID %j', (alertId, expected) => {
    expect(AlertIdInputSchema.parse({ alertId })).toEqual({ alertId: expected });
  });

  it.each([0, -1, 1.5, 'abc', '', '../decisions'])('refuses the alert ID %j', (alertId) => {
    expect(accepts(AlertIdInputSchema, { alertId })).toBe(false);
  });

  it.each(['30m', '24h', '7d', '99999h'])('accepts the duration %s in a search', (duration) => {
    expect(accepts(SearchAlertsInputSchema, { since: duration, until: duration })).toBe(true);
  });

  it.each(['2026-12-27T00:00:00Z', 'abc', '24', '-1h', '1.5h', '1w', '100000h', ''])(
    'refuses the duration %j in a search',
    (duration) => {
      expect(accepts(SearchAlertsInputSchema, { since: duration })).toBe(false);
      expect(accepts(SearchAlertsInputSchema, { until: duration })).toBe(false);
    }
  );

  it('returns 20 alerts by default and 100 at most', () => {
    expect(SearchAlertsInputSchema.parse({})).toEqual({ limit: 20 });
    expect(accepts(SearchAlertsInputSchema, { limit: 100 })).toBe(true);
    expect(accepts(SearchAlertsInputSchema, { limit: 101 })).toBe(false);
    expect(accepts(SearchAlertsInputSchema, { limit: 0 })).toBe(false);
  });

  it.each([
    [IpInputSchema, { ip: '192.0.2.10' }],
    [UnblockIpInputSchema, { ip: '192.0.2.10' }],
    [BlockIpInputSchema, BLOCK],
    [AlertIdInputSchema, { alertId: 51 }],
    [SearchAlertsInputSchema, {}],
  ])('refuses unknown keys (%#)', (schema, input) => {
    expect(accepts(schema, input)).toBe(true);
    expect(accepts(schema, { ...input, type: 'captcha' })).toBe(false);
  });
});
