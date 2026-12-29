/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  DG_XPATH,
  expectInputs,
  FIREWALL_CONFIG,
  mockCtx,
  notFound,
  ok,
  panosError,
  runAction,
  sent,
  VSYS_XPATH,
  xml,
} from './test_helpers';
import { blockObjectName } from './address_actions';

describe('createAddress', () => {
  it('sets the entry with every optional field in the device group', async () => {
    const ctx = mockCtx([ok()]);
    const result = await runAction('createAddress', ctx, {
      name: 'kbn-host',
      type: 'fqdn',
      value: 'host.example.com',
      description: 'seen <in> case',
      tags: ['t1'],
    });
    expect(sent(ctx)).toEqual([
      expect.objectContaining({
        query: { type: 'config', action: 'set' },
        form: {
          xpath: `${DG_XPATH}/address`,
          element:
            '<entry name="kbn-host"><fqdn>host.example.com</fqdn><description>seen &lt;in&gt; case</description><tag><member>t1</member></tag></entry>',
        },
      }),
    ]);
    expect(result).toMatchObject({ status: 'success', name: 'kbn-host' });
  });

  it('uses /config/shared when shared is true', async () => {
    const ctx = mockCtx([ok()]);
    await runAction('createAddress', ctx, {
      name: 'a',
      type: 'ip-netmask',
      value: '192.0.2.10',
      shared: true,
    });
    expect(sent(ctx)[0].form).toEqual({
      xpath: '/config/shared/address',
      element: '<entry name="a"><ip-netmask>192.0.2.10</ip-netmask></entry>',
    });
  });

  it('checks the inputs', () => {
    expectInputs('createAddress', [
      [{ name: 'a', type: 'ip-range', value: '192.0.2.1-192.0.2.9' }, true],
      [{ name: 'a', type: 'host', value: 'x' }, false],
      [{ name: '', type: 'fqdn', value: 'x' }, false],
      [
        {
          name: 'a',
          type: 'fqdn',
          value: `${'a'.repeat(63)}.`.repeat(4).slice(0, 255),
        },
        true,
      ],
      [{ name: 'a', type: 'fqdn', value: 'x'.repeat(256) }, false],
      [{ name: 'a', type: 'fqdn' }, false],
    ]);
  });
});

describe('getAddress and deleteAddress', () => {
  it('returns the entry, or no entry for code 7', async () => {
    const ctx = mockCtx(
      [
        ok(
          '<result total-count="1" count="1"><entry name="a"><ip-netmask>192.0.2.10</ip-netmask></entry></result>'
        ),
        xml('<result/>', 'success', '7'),
      ],
      FIREWALL_CONFIG
    );
    await expect(runAction('getAddress', ctx, { name: 'a' })).resolves.toEqual({
      entry: { name: 'a', 'ip-netmask': '192.0.2.10' },
    });
    await expect(runAction('getAddress', ctx, { name: "o'brien" })).resolves.toEqual({});
    expect(sent(ctx).map((request) => request.form.xpath)).toEqual([
      `${VSYS_XPATH}/address/entry[@name='a']`,
      `${VSYS_XPATH}/address/entry[@name="o'brien"]`,
    ]);
  });

  it('reports deleted and notFound', async () => {
    const ctx = mockCtx([ok(), notFound()]);
    await expect(runAction('deleteAddress', ctx, { name: 'a' })).resolves.toMatchObject({
      outcome: 'deleted',
    });
    await expect(runAction('deleteAddress', ctx, { name: 'a' })).resolves.toMatchObject({
      outcome: 'notFound',
      code: '7',
    });
    expect(sent(ctx)[0]).toMatchObject({
      query: { type: 'config', action: 'delete' },
      form: { xpath: `${DG_XPATH}/address/entry[@name='a']` },
    });
  });

  it('fails when the object is still referenced', async () => {
    const ctx = mockCtx([panosError('10', 'Reference count is not zero')]);
    await expect(runAction('deleteAddress', ctx, { name: 'a' })).rejects.toThrow(
      'deleteAddress failed: PAN-OS code 10: Reference count is not zero'
    );
  });
});

describe('blockIp', () => {
  it('writes the object with the derived name and the group member in one set', async () => {
    const ctx = mockCtx([ok()]);
    const result = await runAction('blockIp', ctx, {
      ip: '2001:db8::/64',
      groupName: 'blk-group',
    });
    expect(sent(ctx).map(({ query, form }) => ({ query, form }))).toEqual([
      {
        query: { type: 'config', action: 'set' },
        form: {
          xpath: DG_XPATH,
          element:
            '<address><entry name="blk-2001_db8__-64"><ip-netmask>2001:db8::/64</ip-netmask></entry></address>' +
            '<address-group><entry name="blk-group"><static><member>blk-2001_db8__-64</member></static></entry></address-group>',
        },
      },
    ]);
    expect(result).toMatchObject({
      objectName: 'blk-2001_db8__-64',
      groupName: 'blk-group',
    });
  });

  it('uses objectName and the shared location, escaping the names', async () => {
    const ctx = mockCtx([ok()], FIREWALL_CONFIG);
    await runAction('blockIp', ctx, {
      ip: '192.0.2.10',
      groupName: 'g&1',
      objectName: 'o<1>',
    });
    expect(sent(ctx)[0].form).toEqual({
      xpath: VSYS_XPATH,
      element:
        '<address><entry name="o&lt;1&gt;"><ip-netmask>192.0.2.10</ip-netmask></entry></address>' +
        '<address-group><entry name="g&amp;1"><static><member>o&lt;1&gt;</member></static></entry></address-group>',
    });
  });

  it('fails with the device message', async () => {
    const ctx = mockCtx([panosError('12', 'bad')]);
    await expect(runAction('blockIp', ctx, { ip: '192.0.2.10', groupName: 'g' })).rejects.toThrow(
      'blockIp failed: PAN-OS code 12: bad'
    );
    expect(ctx.client.request).toHaveBeenCalledTimes(1);
  });

  it('checks the inputs', () => {
    expectInputs('blockIp', [
      [{ ip: '192.0.2.0/24', groupName: 'g' }, true],
      [
        {
          ip: '0000:0000:0000:0000:0000:ffff:255.255.255.255/128',
          groupName: 'g',
        },
        true,
      ],
      [{ ip: 'host.example.com', groupName: 'g' }, false],
      [{ ip: '192.0.2.10' }, false],
    ]);
  });

  it('gives an IPv6 address one default object name however it is written', () => {
    for (const ip of ['2001:db8::1', '2001:DB8::1', '2001:db8:0:0:0:0:0:1']) {
      expect(blockObjectName(ip)).toBe('blk-2001_db8__1');
      expect(blockObjectName(`${ip}/128`)).toBe('blk-2001_db8__1-128');
    }
  });

  it('gives different addresses different default object names', () => {
    expect(blockObjectName('2001:db8::1/128')).toBe('blk-2001_db8__1-128');
    expect(blockObjectName('2001:db8::1:128')).toBe('blk-2001_db8__1_128');
    expect(blockObjectName('192.0.2.0/24')).toBe('blk-192.0.2.0-24');
    expect(
      blockObjectName('0000:0000:0000:0000:0000:ffff:255.255.255.255/128').length
    ).toBeLessThanOrEqual(63);
  });
});

describe('unblockIp', () => {
  it('removes the member in one call and keeps the object', async () => {
    const ctx = mockCtx([ok()]);
    const result = await runAction('unblockIp', ctx, {
      ip: '192.0.2.10',
      groupName: 'g',
    });
    expect(sent(ctx).map(({ query, form }) => ({ query, form }))).toEqual([
      {
        query: { type: 'config', action: 'delete' },
        form: {
          xpath: `${DG_XPATH}/address-group/entry[@name='g']/static/member[text()='blk-192.0.2.10']`,
        },
      },
    ]);
    expect(result).toMatchObject({
      outcome: 'removed',
      objectName: 'blk-192.0.2.10',
    });
  });

  it('reports notFound for code 7, as a success or an error answer', async () => {
    const ctx = mockCtx([notFound(), panosError('7', 'Object not present')]);
    await expect(
      runAction('unblockIp', ctx, { ip: '192.0.2.10', groupName: 'g' })
    ).resolves.toMatchObject({ outcome: 'notFound' });
    await expect(
      runAction('unblockIp', ctx, { ip: '192.0.2.10', groupName: 'g' })
    ).resolves.toMatchObject({ outcome: 'notFound' });
  });

  it('refuses deleteObject, which belongs to deleteAddress', () => {
    expectInputs('unblockIp', [
      [{ ip: '192.0.2.10', groupName: 'g' }, true],
      [{ ip: '192.0.2.10', groupName: 'g', deleteObject: true }, false],
    ]);
  });
});
