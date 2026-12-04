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
      [{ name: 'a', type: 'fqdn', value: `${'a'.repeat(63)}.`.repeat(4).slice(0, 255) }, true],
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
  const GROUP = ok('<result><entry name="g"><static/></entry></result>');

  it('reads the group, creates the object with the derived name and adds it to the group', async () => {
    const ctx = mockCtx([
      ok('<result><entry name="blk-group"><static/></entry></result>'),
      ok(),
      ok(),
    ]);
    const result = await runAction('blockIp', ctx, {
      ip: '2001:db8::/64',
      groupName: 'blk-group',
    });
    expect(sent(ctx).map((request) => request.form)).toEqual([
      { xpath: `${DG_XPATH}/address-group/entry[@name='blk-group']` },
      {
        xpath: `${DG_XPATH}/address`,
        element: '<entry name="blk-2001_db8___64"><ip-netmask>2001:db8::/64</ip-netmask></entry>',
      },
      {
        xpath: `${DG_XPATH}/address-group/entry[@name='blk-group']/static`,
        element: '<member>blk-2001_db8___64</member>',
      },
    ]);
    expect(result).toMatchObject({ objectName: 'blk-2001_db8___64', groupName: 'blk-group' });
  });

  it('names the step reached when adding to the group fails', async () => {
    const ctx = mockCtx([GROUP, ok(), panosError('12', 'Invalid group')]);
    await expect(
      runAction('blockIp', ctx, { ip: '192.0.2.10', groupName: 'g', objectName: 'obj' })
    ).rejects.toThrow('blockIp created the address object obj but did not add it to the group g');
  });

  it('stops when creating the object fails', async () => {
    const ctx = mockCtx([GROUP, panosError('12', 'bad')]);
    await expect(runAction('blockIp', ctx, { ip: '192.0.2.10', groupName: 'g' })).rejects.toThrow(
      'blockIp failed: PAN-OS code 12: bad'
    );
    expect(ctx.client.request).toHaveBeenCalledTimes(2);
  });

  it('fails without a change when the group does not exist', async () => {
    const ctx = mockCtx([notFound()]);
    await expect(runAction('blockIp', ctx, { ip: '192.0.2.10', groupName: 'g' })).rejects.toThrow(
      'blockIp: the address group g does not exist; no change was sent.'
    );
    expect(sent(ctx).map(({ query }) => query)).toEqual([{ type: 'config', action: 'get' }]);
  });

  it('checks the inputs', () => {
    expectInputs('blockIp', [
      [{ ip: '192.0.2.0/24', groupName: 'g' }, true],
      [{ ip: '0000:0000:0000:0000:0000:ffff:255.255.255.255/128', groupName: 'g' }, true],
      [{ ip: 'host.example.com', groupName: 'g' }, false],
      [{ ip: '192.0.2.10' }, false],
    ]);
  });
});

describe('unblockIp', () => {
  it('removes the member and deletes the object with deleteObject', async () => {
    const ctx = mockCtx([ok(), ok()]);
    const result = await runAction('unblockIp', ctx, {
      ip: '192.0.2.10',
      groupName: 'g',
      deleteObject: true,
    });
    expect(sent(ctx).map((request) => request.form.xpath)).toEqual([
      `${DG_XPATH}/address-group/entry[@name='g']/static/member[text()='blk-192.0.2.10']`,
      `${DG_XPATH}/address/entry[@name='blk-192.0.2.10']`,
    ]);
    expect(result).toMatchObject({ outcome: 'removed', objectDeleted: true });
  });

  it('reports notFound and sends nothing else without deleteObject', async () => {
    const ctx = mockCtx([notFound()]);
    await expect(
      runAction('unblockIp', ctx, { ip: '192.0.2.10', groupName: 'g' })
    ).resolves.toMatchObject({ outcome: 'notFound', objectDeleted: false });
    expect(ctx.client.request).toHaveBeenCalledTimes(1);
  });

  it('reports notFound when the device answers the removal with error code 7', async () => {
    const ctx = mockCtx([panosError('7', 'Object not present')]);
    await expect(
      runAction('unblockIp', ctx, { ip: '192.0.2.10', groupName: 'g' })
    ).resolves.toMatchObject({ outcome: 'notFound', objectDeleted: false });
  });

  it('names the step reached when deleting the object fails', async () => {
    const ctx = mockCtx([ok(), panosError('10', 'in use')]);
    await expect(
      runAction('unblockIp', ctx, { ip: '192.0.2.10', groupName: 'g', deleteObject: true })
    ).rejects.toThrow('unblockIp removed blk-192.0.2.10 from the group g but did not delete');
  });
});
