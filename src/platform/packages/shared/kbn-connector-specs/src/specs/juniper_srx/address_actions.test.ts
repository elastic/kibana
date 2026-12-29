/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { addressEntryName } from './address_actions';
import {
  expectInputs,
  loadReply,
  mockCtx,
  runAction,
  sentBodies,
  xmlReply,
  xnmError,
  xnmWarning,
} from './test_helpers';

const load = (statements: string[]) =>
  `<load-configuration action="set" format="text"><configuration-set>${statements.join(
    '\n'
  )}</configuration-set></load-configuration>`;

describe('blockIp', () => {
  it('stages the address entry and the set membership in one request', async () => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(loadReply()) });
    const result = await runAction('blockIp', ctx, { ipAddress: '192.0.2.250' });
    const statements = [
      'set security address-book global address 192_0_2_250_32 192.0.2.250/32',
      'set security address-book global address-set SOAR-CONTAINMENT address 192_0_2_250_32',
    ];
    expect(sentBodies(ctx)).toEqual([load(statements)]);
    expect(result).toEqual({
      addressName: '192_0_2_250_32',
      addressSets: ['SOAR-CONTAINMENT'],
      statements,
      warnings: [],
    });
  });

  it('stages both sides in the same request', async () => {
    const ctx = mockCtx({
      request: jest.fn().mockResolvedValue(loadReply()),
      config: { destinationAddressSetName: 'SOAR-DST', addressBookName: 'trust-book' },
    });
    await runAction('blockIp', ctx, { ipAddress: '2001:db8::1', direction: 'both' });
    expect(sentBodies(ctx)).toEqual([
      load([
        'set security address-book trust-book address 2001_db8__1_128 2001:db8::1/128',
        'set security address-book trust-book address-set SOAR-CONTAINMENT address 2001_db8__1_128',
        'set security address-book trust-book address-set SOAR-DST address 2001_db8__1_128',
      ]),
    ]);
  });

  it('refuses the destination direction before any request when no set is configured', async () => {
    const ctx = mockCtx();
    await expect(
      runAction('blockIp', ctx, { ipAddress: '192.0.2.1', direction: 'destination' })
    ).rejects.toThrow(
      'no destination-side containment address set is set. Set it in the connector settings (destinationAddressSetName).'
    );
    expect(ctx.client.request).not.toHaveBeenCalled();
  });

  it('fails with the device error when the load is refused', async () => {
    const ctx = mockCtx({
      request: jest
        .fn()
        .mockResolvedValue(
          xmlReply(
            `<load-configuration-results>${xnmError('configuration database locked')}</load-configuration-results>`
          )
        ),
    });
    await expect(runAction('blockIp', ctx, { ipAddress: '192.0.2.1' })).rejects.toThrow(
      'Juniper SRX blockIp was refused by the device: configuration database locked'
    );
  });

  it('accepts addresses and prefixes and refuses other text', () => {
    expectInputs('blockIp', [
      [{ ipAddress: '192.0.2.1' }, true],
      [{ ipAddress: '198.51.100.0/24' }, true],
      [{ ipAddress: '2001:db8::/64' }, true],
      [{ ipAddress: 'example.com' }, false],
      [{ ipAddress: '192.0.2.1; delete security' }, false],
      [{ ipAddress: '192.0.2.1', addressSetName: 'ADMIN-ALLOW' }, false],
      [{ ipAddress: '192.0.2.1', addressBookName: 'trust-book' }, false],
    ]);
  });
});

describe('unblockIp', () => {
  it('removes the set membership only and reports the device warnings', async () => {
    const ctx = mockCtx({
      request: jest.fn().mockResolvedValue(loadReply(xnmWarning('statement not found'))),
    });
    const result = await runAction('unblockIp', ctx, { ipAddress: '192.0.2.250/32' });
    expect(sentBodies(ctx)).toEqual([
      load([
        'delete security address-book global address-set SOAR-CONTAINMENT address 192_0_2_250_32',
      ]),
    ]);
    expect(result).toMatchObject({
      addressName: '192_0_2_250_32',
      warnings: ['statement not found'],
    });
  });
});

describe('addressEntryName', () => {
  it('derives a Junos name from the address', () => {
    expect(addressEntryName('192.0.2.1/32')).toBe('192_0_2_1_32');
    expect(addressEntryName('::1/128')).toBe('ip__1_128');
  });
});
