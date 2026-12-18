/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { addressEntryName } from './address_actions';
import { canonicalPrefix } from './types';
import {
  addressBookJson,
  expectInputs,
  jsonReply,
  LOAD_SUCCESS,
  mockCtx,
  runAction,
  sentBodies,
  textPlainXmlReply,
} from './test_helpers';

const SEED = { name: 'SOAR-SEED', 'ip-prefix': '198.51.100.254/32' };
const BLOCKED = { name: '192_0_2_250_32', 'ip-prefix': '192.0.2.250/32' };

/** The device answers the lookup with configuration JSON and the write with XML as text/plain. */
const bookThenWrite = (book: ReturnType<typeof addressBookJson>) =>
  jest
    .fn()
    .mockResolvedValueOnce(jsonReply(book))
    .mockResolvedValueOnce(textPlainXmlReply(LOAD_SUCCESS));

describe('the address entry name the connector derives', () => {
  it.each([
    ['192.0.2.250/32', '192_0_2_250_32'],
    ['192.0.2.250', '192_0_2_250'],
    ['2001:db8::1/128', '2001_db8__1_128'],
    ['::1', 'ip__1'],
  ])('turns %s into %s', (address, name) => {
    expect(addressEntryName(address)).toBe(name);
  });

  it.each([
    ['192.0.2.250', '192.0.2.250/32'],
    ['192.0.2.0/24', '192.0.2.0/24'],
    ['2001:DB8::1', '2001:db8::1/128'],
    ['2001:db8::/64', '2001:db8::/64'],
    // Junos stores and returns IPv6 in the shortest form of RFC 5952, so an uncompressed input
    // has to reach the same stored value or the block cannot be undone with the value that made it.
    ['2001:db8:0:0::1', '2001:db8::1/128'],
    ['2001:0db8::1', '2001:db8::1/128'],
    ['2001:0db8:0000:0000:0000:0000:0000:0001', '2001:db8::1/128'],
    ['2001:db8:0:0:1:0:0:1', '2001:db8::1:0:0:1/128'],
    ['2001:0db8:0000:0000:0000:0000:0000:0001/128', '2001:db8::1/128'],
    ['::1', '::1/128'],
    // A single zero group is never shortened to ::, and one zero run only is replaced.
    ['1:2:3:4:5:6:7:0', '1:2:3:4:5:6:7:0/128'],
  ])('reads %s as the stored form %s', (value, canonical) => {
    expect(canonicalPrefix(value)).toBe(canonical);
  });

  it('gives every written form of one address the same entry name', () => {
    const names = [
      '2001:db8:0:0::1',
      '2001:0db8::1',
      '2001:DB8::1',
      '2001:0db8:0000:0000:0000:0000:0000:0001',
    ].map((value) => addressEntryName(canonicalPrefix(value)));
    expect(new Set(names).size).toBe(1);
  });

  it('leaves a value it cannot read as eight groups to the device', () => {
    expect(canonicalPrefix('::ffff:192.0.2.1')).toBe('::ffff:192.0.2.1/128');
  });

  it('never produces a name longer than the device allows', () => {
    expect(
      addressEntryName('2001:0db8:0000:0000:0000:0000:0000:0001/128').length
    ).toBeLessThanOrEqual(63);
  });
});

describe('blockIp input rules', () => {
  it('accepts an address or a prefix in either family and refuses anything else', () => {
    expectInputs('blockIp', [
      [{ ipAddress: '192.0.2.250' }, true],
      [{ ipAddress: '192.0.2.250/32' }, true],
      [{ ipAddress: '2001:db8::1/128' }, true],
      [{ ipAddress: '192.0.2.250/33' }, false],
      [{ ipAddress: 'not-an-address' }, false],
      [{ ipAddress: '' }, false],
      [{ ipAddress: '   ' }, false],
      [{ ipAddress: '192.0.2.250', direction: 'sideways' }, false],
      [{ ipAddress: '192.0.2.250', unknownField: 'x' }, false],
      [{ ipAddress: '192.0.2.250', addressSetName: 'a'.repeat(63) }, true],
      [{ ipAddress: '192.0.2.250', addressSetName: 'a'.repeat(64) }, false],
      [{ ipAddress: '192.0.2.250', addressSetName: 'has space' }, false],
      [{ ipAddress: '192.0.2.250', addressSetName: '' }, false],
    ]);
  });
});

describe('blockIp', () => {
  it('reads the address book first, then stages both statements', async () => {
    const ctx = mockCtx({ request: bookThenWrite(addressBookJson()) });
    const result = await runAction('blockIp', ctx, { ipAddress: '192.0.2.250/32' });

    const [lookup, write] = sentBodies(ctx);
    expect(lookup).toBe(
      '<get-configuration database="candidate" format="json"><configuration><security>' +
        '<address-book/></security></configuration></get-configuration>'
    );
    expect(write).toBe(
      '<load-configuration action="set" format="text"><configuration-set>' +
        'set security address-book global address 192_0_2_250_32 192.0.2.250/32\n' +
        'set security address-book global address-set SOAR-CONTAINMENT address 192_0_2_250_32' +
        '</configuration-set></load-configuration>'
    );
    expect(result).toEqual({
      staged: true,
      outcome: 'staged',
      addressName: '192_0_2_250_32',
      addressSets: ['SOAR-CONTAINMENT'],
      statements: [
        'set security address-book global address 192_0_2_250_32 192.0.2.250/32',
        'set security address-book global address-set SOAR-CONTAINMENT address 192_0_2_250_32',
      ],
      committed: false,
    });
  });

  it('stages only the membership when the address entry already exists', async () => {
    const ctx = mockCtx({
      request: bookThenWrite(addressBookJson({ addresses: [SEED, BLOCKED] })),
    });
    const result = await runAction('blockIp', ctx, { ipAddress: '192.0.2.250/32' });
    expect(result.statements).toEqual([
      'set security address-book global address-set SOAR-CONTAINMENT address 192_0_2_250_32',
    ]);
  });

  it('succeeds without staging anything when the address is already a member', async () => {
    const request = jest.fn().mockResolvedValueOnce(
      jsonReply(
        addressBookJson({
          addresses: [SEED, BLOCKED],
          sets: [
            { name: 'SOAR-CONTAINMENT', address: [{ name: 'SOAR-SEED' }, { name: BLOCKED.name }] },
          ],
        })
      )
    );
    const ctx = mockCtx({ request });
    const result = await runAction('blockIp', ctx, { ipAddress: '192.0.2.250/32' });
    expect(result).toMatchObject({ staged: false, outcome: 'alreadyPresent', statements: [] });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('treats a bare address as its /32, so a second call stages nothing', async () => {
    const book = addressBookJson({
      addresses: [SEED, BLOCKED],
      sets: [
        { name: 'SOAR-CONTAINMENT', address: [{ name: 'SOAR-SEED' }, { name: BLOCKED.name }] },
      ],
    });
    const lookup =
      '<get-configuration database="candidate" format="json"><configuration><security>' +
      '<address-book/></security></configuration></get-configuration>';

    const first = mockCtx({ request: bookThenWrite(addressBookJson()) });
    expect(await runAction('blockIp', first, { ipAddress: '192.0.2.250' })).toMatchObject({
      outcome: 'staged',
      addressName: '192_0_2_250_32',
    });
    expect(sentBodies(first)).toEqual([
      lookup,
      '<load-configuration action="set" format="text"><configuration-set>' +
        'set security address-book global address 192_0_2_250_32 192.0.2.250/32\n' +
        'set security address-book global address-set SOAR-CONTAINMENT address 192_0_2_250_32' +
        '</configuration-set></load-configuration>',
    ]);

    // The device stored that entry as 192.0.2.250/32; the same bare address must now be a no-op.
    const second = mockCtx({ request: jest.fn().mockResolvedValueOnce(jsonReply(book)) });
    expect(await runAction('blockIp', second, { ipAddress: '192.0.2.250' })).toMatchObject({
      staged: false,
      outcome: 'alreadyPresent',
      statements: [],
    });
    expect(sentBodies(second)).toEqual([lookup]);
  });

  it('fails when the address set does not exist, instead of creating it', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(jsonReply(addressBookJson({ sets: [{ name: 'OTHER' }] })));
    await expect(
      runAction('blockIp', mockCtx({ request }), { ipAddress: '192.0.2.250/32' })
    ).rejects.toThrow(
      'Juniper SRX blockIp: address set "SOAR-CONTAINMENT" does not exist in address book "global"'
    );
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('fails when the address book does not exist', async () => {
    const request = jest.fn().mockResolvedValueOnce(jsonReply({ configuration: {} }));
    await expect(
      runAction('blockIp', mockCtx({ request }), { ipAddress: '192.0.2.250/32' })
    ).rejects.toThrow('address book "global" does not exist on the device');
  });

  it('fails when an entry of the derived name already holds another address', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(
        jsonReply(
          addressBookJson({ addresses: [{ name: '192_0_2_250_32', 'ip-prefix': '10.0.0.1/32' }] })
        )
      );
    await expect(
      runAction('blockIp', mockCtx({ request }), { ipAddress: '192.0.2.250/32' })
    ).rejects.toThrow('holds 10.0.0.1/32, not 192.0.2.250/32');
  });

  it('refuses the destination direction before any request when no destination set is configured', async () => {
    const request = jest.fn();
    await expect(
      runAction('blockIp', mockCtx({ request }), {
        ipAddress: '192.0.2.250/32',
        direction: 'destination',
      })
    ).rejects.toThrow(
      'no destination-side containment address set (direction destination needs it) is set'
    );
    expect(request).not.toHaveBeenCalled();
  });

  it('refuses the both direction before any request for the same reason', async () => {
    const request = jest.fn();
    await expect(
      runAction('blockIp', mockCtx({ request }), { ipAddress: '192.0.2.250/32', direction: 'both' })
    ).rejects.toThrow('direction both needs it');
    expect(request).not.toHaveBeenCalled();
  });

  it('stages into both sets when a destination set is configured', async () => {
    const ctx = mockCtx({
      config: { destinationAddressSetName: 'SOAR-DEST' },
      request: bookThenWrite(
        addressBookJson({
          sets: [{ name: 'SOAR-CONTAINMENT' }, { name: 'SOAR-DEST' }],
        })
      ),
    });
    const result = await runAction('blockIp', ctx, {
      ipAddress: '192.0.2.250/32',
      direction: 'both',
    });
    expect(result.statements).toEqual([
      'set security address-book global address 192_0_2_250_32 192.0.2.250/32',
      'set security address-book global address-set SOAR-CONTAINMENT address 192_0_2_250_32',
      'set security address-book global address-set SOAR-DEST address 192_0_2_250_32',
    ]);
  });

  it('refuses a source-side override on the destination direction rather than ignoring it', async () => {
    const request = jest.fn();
    await expect(
      runAction('blockIp', mockCtx({ config: { destinationAddressSetName: 'D' }, request }), {
        ipAddress: '192.0.2.250/32',
        direction: 'destination',
        addressSetName: 'OTHER',
      })
    ).rejects.toThrow('addressSetName names the source-side address set');
    expect(request).not.toHaveBeenCalled();
  });
});

describe('unblockIp', () => {
  const member = {
    addresses: [SEED, BLOCKED],
    sets: [{ name: 'SOAR-CONTAINMENT', address: [{ name: 'SOAR-SEED' }, { name: BLOCKED.name }] }],
  };

  it('removes the set membership and leaves the address entry on the device', async () => {
    const ctx = mockCtx({ request: bookThenWrite(addressBookJson(member)) });
    const result = await runAction('unblockIp', ctx, { ipAddress: '192.0.2.250/32' });
    expect(result).toEqual({
      staged: true,
      outcome: 'staged',
      addressName: '192_0_2_250_32',
      addressEntryDeleted: false,
      referencedBy: [],
      statements: [
        'delete security address-book global address-set SOAR-CONTAINMENT address 192_0_2_250_32',
      ],
      committed: false,
    });
  });

  it('never deletes an address entry an administrator may own or a policy may reference', async () => {
    const ctx = mockCtx({ request: bookThenWrite(addressBookJson(member)) });
    const result = await runAction('unblockIp', ctx, { ipAddress: '192.0.2.250/32' });
    expect(result.addressEntryDeleted).toBe(false);
    // Only the address-set membership is deleted; no bare `address <name>` removal is ever staged.
    expect(result.statements).toEqual([
      'delete security address-book global address-set SOAR-CONTAINMENT address 192_0_2_250_32',
    ]);
  });

  it('keeps the address entry when another address set still references it', async () => {
    const ctx = mockCtx({
      request: bookThenWrite(
        addressBookJson({
          addresses: [SEED, BLOCKED],
          sets: [
            { name: 'SOAR-CONTAINMENT', address: [{ name: BLOCKED.name }] },
            { name: 'OTHER-SET', address: [{ name: BLOCKED.name }] },
          ],
        })
      ),
    });
    const result = await runAction('unblockIp', ctx, { ipAddress: '192.0.2.250/32' });
    expect(result.addressEntryDeleted).toBe(false);
    expect(result.referencedBy).toEqual(['OTHER-SET']);
    expect(result.statements).toEqual([
      'delete security address-book global address-set SOAR-CONTAINMENT address 192_0_2_250_32',
    ]);
  });

  it('succeeds without staging anything when the address is not a member', async () => {
    const request = jest.fn().mockResolvedValueOnce(jsonReply(addressBookJson()));
    const ctx = mockCtx({ request });
    const result = await runAction('unblockIp', ctx, { ipAddress: '192.0.2.250/32' });
    expect(result).toMatchObject({ staged: false, outcome: 'alreadyAbsent', statements: [] });
    expect(request).toHaveBeenCalledTimes(1);
  });
});

describe('an existing entry that is not the requested address', () => {
  const NAME = '192_0_2_250_32';
  const memberOfSet = [{ name: 'SOAR-CONTAINMENT', address: [{ name: NAME }] }];

  it('refuses blockIp when the entry of the derived name holds no ip-prefix', async () => {
    const book = addressBookJson({ addresses: [SEED], sets: memberOfSet });
    // A dns-name entry has no ip-prefix at all.
    (book.configuration.security['address-book'][0].address as Array<Record<string, unknown>>).push(
      {
        name: NAME,
        'dns-name': { name: 'host.example.com' },
      }
    );
    const request = jest.fn().mockResolvedValueOnce(jsonReply(book));
    await expect(
      runAction('blockIp', mockCtx({ request }), { ipAddress: '192.0.2.250/32' })
    ).rejects.toThrow('holds no ip-prefix (it is a dns-name, range or wildcard entry)');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('refuses unblockIp when the entry of the derived name holds another prefix, and deletes nothing', async () => {
    const request = jest.fn().mockResolvedValueOnce(
      jsonReply(
        addressBookJson({
          addresses: [SEED, { name: NAME, 'ip-prefix': '10.0.0.1/32' }],
          sets: memberOfSet,
        })
      )
    );
    await expect(
      runAction('unblockIp', mockCtx({ request }), { ipAddress: '192.0.2.250/32' })
    ).rejects.toThrow('holds 10.0.0.1/32, not 192.0.2.250/32');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('refuses unblockIp when the entry of the derived name holds no ip-prefix', async () => {
    const book = addressBookJson({ addresses: [SEED], sets: memberOfSet });
    (book.configuration.security['address-book'][0].address as Array<Record<string, unknown>>).push(
      {
        name: NAME,
        'dns-name': { name: 'host.example.com' },
      }
    );
    const request = jest.fn().mockResolvedValueOnce(jsonReply(book));
    await expect(
      runAction('unblockIp', mockCtx({ request }), { ipAddress: '192.0.2.250/32' })
    ).rejects.toThrow('holds no ip-prefix');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('still removes the membership when the stored prefix is the same address in another form', async () => {
    const request = bookThenWrite(
      addressBookJson({
        addresses: [SEED, { name: NAME, 'ip-prefix': '192.0.2.250/32' }],
        sets: memberOfSet,
      })
    );
    const result = await runAction('unblockIp', mockCtx({ request }), { ipAddress: '192.0.2.250' });
    expect(result).toMatchObject({ staged: true, addressEntryDeleted: false });
  });
});

describe('a load the device does not confirm', () => {
  const UNCONFIRMED = '<load-configuration-results></load-configuration-results>';

  it('makes blockIp throw instead of reporting staged', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(jsonReply(addressBookJson()))
      .mockResolvedValueOnce(textPlainXmlReply(UNCONFIRMED));
    await expect(
      runAction('blockIp', mockCtx({ request }), { ipAddress: '192.0.2.250/32' })
    ).rejects.toThrow(
      'Juniper SRX blockIp: the device did not confirm that it loaded the configuration (no load-success in its answer), so nothing is reported as staged. Sent: set security address-book global address 192_0_2_250_32 192.0.2.250/32; set security address-book global address-set SOAR-CONTAINMENT address 192_0_2_250_32.'
    );
  });

  it('makes unblockIp throw instead of reporting staged', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(
        jsonReply(
          addressBookJson({
            addresses: [SEED, BLOCKED],
            sets: [{ name: 'SOAR-CONTAINMENT', address: [{ name: BLOCKED.name }] }],
          })
        )
      )
      .mockResolvedValueOnce(textPlainXmlReply(UNCONFIRMED));
    await expect(
      runAction('unblockIp', mockCtx({ request }), { ipAddress: '192.0.2.250/32' })
    ).rejects.toThrow('Juniper SRX unblockIp: the device did not confirm that it loaded');
  });
});

describe('direction destination with a source-side set', () => {
  it.each(['blockIp', 'unblockIp'])('is refused by the %s input schema', (name) => {
    expectInputs(name, [
      [{ ipAddress: '192.0.2.250', direction: 'destination', addressSetName: 'OTHER' }, false],
      [{ ipAddress: '192.0.2.250', direction: 'destination' }, true],
      [{ ipAddress: '192.0.2.250', direction: 'both', addressSetName: 'OTHER' }, true],
      [{ ipAddress: '192.0.2.250', direction: 'source', addressSetName: 'OTHER' }, true],
    ]);
  });
});
