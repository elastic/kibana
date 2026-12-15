/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Fortigate } from './fortigate';
import {
  BASE,
  cliError,
  expectInputs,
  groupResponse as group,
  mockCtx,
  okResponse,
  readNotFound,
  runAction,
  sentRequests,
  writesOf,
} from './test_helpers';

const GROUP = 'kbn-soar-blocklist';
const IP = '203.0.113.10';
const IP_OBJECT = `kbn-block-${IP}`;
/** A read of the managed address object, as FortiOS answers GET /cmdb/firewall/address/{name}. */
const ipObject = (subnet = `${IP} 255.255.255.255`, type = 'ipmask') =>
  okResponse({ results: [{ name: IP_OBJECT, type, subnet }] });

describe('blockIp and blockDomain', () => {
  it('creates the managed address object and adds one member to the group', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(group([]))
      .mockRejectedValueOnce(readNotFound(IP_OBJECT))
      .mockResolvedValueOnce(okResponse({ mkey: IP_OBJECT }))
      .mockResolvedValueOnce(okResponse())
      .mockResolvedValueOnce(group([IP_OBJECT]));
    const ctx = mockCtx({ request });
    const result = await runAction('blockIp', ctx, {
      groupName: GROUP,
      ip: IP,
      comment: 'case 7',
      vdom: 'root',
    });
    const sent = sentRequests(ctx);
    expect(sent[1].url).toBe(`${BASE}/cmdb/firewall/address/${IP_OBJECT}`);
    expect(sent[2]).toMatchObject({
      method: 'POST',
      url: `${BASE}/cmdb/firewall/address`,
      params: { vdom: 'root' },
      data: { name: IP_OBJECT, type: 'ipmask', subnet: `${IP} 255.255.255.255`, comment: 'case 7' },
    });
    expect(sent[3]).toMatchObject({
      method: 'POST',
      url: `${BASE}/cmdb/firewall/addrgrp/${GROUP}/member`,
      data: { name: IP_OBJECT },
    });
    expect(result).toMatchObject({ alreadyBlocked: false, objectCreated: true });
  });

  it('creates a domain object for blockDomain with its comment', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(group([]))
      .mockRejectedValueOnce(readNotFound('x'));
    const ctx = mockCtx({
      request: request.mockResolvedValue(group(['kbn-block-bad.example.com'])),
    });
    await runAction('blockDomain', ctx, {
      groupName: GROUP,
      domain: 'bad.example.com',
      comment: 'c',
    });
    expect(sentRequests(ctx)[2].data).toEqual({
      comment: 'c',
      name: 'kbn-block-bad.example.com',
      type: 'fqdn',
      fqdn: 'bad.example.com',
    });
  });

  it('reads members reported as plain names as well', async () => {
    const ctx = mockCtx({
      request: jest
        .fn()
        .mockResolvedValueOnce(okResponse({ results: [{ member: [IP_OBJECT] }] }))
        .mockResolvedValueOnce(ipObject()),
    });
    expect(await runAction('blockIp', ctx, { groupName: GROUP, ip: IP })).toMatchObject({
      alreadyBlocked: true,
    });
    expect(writesOf(ctx)).toHaveLength(0);
  });

  it('writes nothing for an address that is already a member', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(group([IP_OBJECT]))
      .mockResolvedValueOnce(ipObject());
    const ctx = mockCtx({ request });
    const result = await runAction('blockIp', ctx, { groupName: GROUP, ip: IP });
    expect(result).toMatchObject({ alreadyBlocked: true, objectCreated: false, verified: true });
    expect(sentRequests(ctx)[1].url).toBe(`${BASE}/cmdb/firewall/address/${IP_OBJECT}`);
    expect(writesOf(ctx)).toHaveLength(0);
  });

  it('reports a member whose address object is gone as not verified, and writes nothing', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(group([IP_OBJECT]))
      .mockRejectedValueOnce(readNotFound(IP_OBJECT));
    const ctx = mockCtx({ request });
    const result = await runAction('blockIp', ctx, { groupName: GROUP, ip: IP });
    expect(result).toMatchObject({ alreadyBlocked: true, objectCreated: false, verified: false });
    expect(writesOf(ctx)).toHaveLength(0);
  });

  it('matches a domain member whose stored value differs only in letter case', async () => {
    const domain = 'bad.example.com';
    const request = jest
      .fn()
      .mockResolvedValueOnce(group([`kbn-block-${domain}`]))
      .mockResolvedValueOnce(
        okResponse({
          results: [{ name: `kbn-block-${domain}`, type: 'fqdn', fqdn: 'BAD.Example.COM' }],
        })
      );
    const ctx = mockCtx({ request });
    const result = await runAction('blockDomain', ctx, { groupName: GROUP, domain });
    expect(result).toMatchObject({ alreadyBlocked: true, verified: true });
    expect(writesOf(ctx)).toHaveLength(0);
  });

  it('refuses a member whose address object holds another value, and writes nothing', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(group([IP_OBJECT]))
      .mockResolvedValueOnce(ipObject('198.51.100.1 255.255.255.255'));
    const ctx = mockCtx({ request });
    await expect(runAction('blockIp', ctx, { groupName: GROUP, ip: IP })).rejects.toThrow(
      `Address object "${IP_OBJECT}" already exists with subnet "198.51.100.1 255.255.255.255", not "${IP} 255.255.255.255".`
    );
    expect(writesOf(ctx)).toHaveLength(0);
  });

  it('checks the object another caller created after a duplicate answer before adding it', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(group([]))
      .mockRejectedValueOnce(readNotFound(IP_OBJECT))
      .mockRejectedValueOnce(cliError(-5))
      .mockResolvedValueOnce(ipObject(`${IP} 255.255.255.255`, 'fqdn'));
    const ctx = mockCtx({ request });
    await expect(runAction('blockIp', ctx, { groupName: GROUP, ip: IP })).rejects.toThrow(
      `Address object "${IP_OBJECT}" already exists as type "fqdn", not "ipmask".`
    );
    // Only the refused create was sent: the unchecked object never reaches the group.
    expect(writesOf(ctx).map((req) => req.url)).toEqual([`${BASE}/cmdb/firewall/address`]);

    const reuse = jest
      .fn()
      .mockResolvedValueOnce(group([]))
      .mockRejectedValueOnce(readNotFound(IP_OBJECT))
      .mockRejectedValueOnce(cliError(-5))
      .mockResolvedValueOnce(ipObject())
      .mockResolvedValueOnce(okResponse())
      .mockResolvedValueOnce(group([IP_OBJECT]));
    const reuseCtx = mockCtx({ request: reuse });
    expect(await runAction('blockIp', reuseCtx, { groupName: GROUP, ip: IP })).toMatchObject({
      objectCreated: false,
      alreadyBlocked: false,
      verified: true,
    });
    expect(sentRequests(reuseCtx)[4]).toMatchObject({
      method: 'POST',
      url: `${BASE}/cmdb/firewall/addrgrp/${GROUP}/member`,
    });
  });

  it('fails and writes nothing when the blocklist group does not exist', async () => {
    const ctx = mockCtx({ request: jest.fn().mockRejectedValue(readNotFound(GROUP)) });
    await expect(
      runAction('blockDomain', ctx, { groupName: GROUP, domain: 'bad.example.com' })
    ).rejects.toThrow(/Address group "kbn-soar-blocklist" does not exist/);
    expect(writesOf(ctx)).toHaveLength(0);
  });

  it('checks the inputs', () => {
    expectInputs('blockIp', [
      [{ groupName: GROUP, ip: IP }, true],
      [{ ip: IP }, false],
      [{ groupName: '', ip: IP }, false],
      [{ groupName: GROUP, ip: '0.0.0.0' }, false],
      [{ groupName: GROUP, ip: '203.0.113.0/24' }, false],
      [{ groupName: GROUP, ip: IP, vdom: 'x'.repeat(32) }, false],
    ]);
    expectInputs('blockDomain', [
      [{ groupName: GROUP, domain: 'bad.example.com' }, true],
      [{ groupName: GROUP, domain: 'x'.repeat(70) }, false],
    ]);
  });
});

describe('unblockIp', () => {
  it('deletes the member named in the path, then the managed address object', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(group([IP_OBJECT]))
      .mockResolvedValueOnce(ipObject())
      .mockResolvedValueOnce(okResponse())
      .mockResolvedValueOnce(group([]))
      .mockResolvedValueOnce(okResponse());
    const ctx = mockCtx({ request });
    const result = await runAction('unblockIp', ctx, { groupName: GROUP, ip: IP, vdom: 'root' });
    const sent = sentRequests(ctx);
    expect(sent[1].url).toBe(`${BASE}/cmdb/firewall/address/${IP_OBJECT}`);
    expect(sent[2]).toMatchObject({
      method: 'DELETE',
      url: `${BASE}/cmdb/firewall/addrgrp/${GROUP}/member/${IP_OBJECT}`,
      params: { vdom: 'root' },
    });
    expect(sent[4]).toMatchObject({
      method: 'DELETE',
      url: `${BASE}/cmdb/firewall/address/${IP_OBJECT}`,
    });
    expect(result).toMatchObject({ removed: true, objectDeleted: true, verified: true });
  });

  it('keeps the address object when deleteAddressObject is false', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(group([IP_OBJECT]))
      .mockResolvedValueOnce(ipObject())
      .mockResolvedValueOnce(okResponse())
      .mockResolvedValueOnce(group([]));
    const ctx = mockCtx({ request });
    await runAction('unblockIp', ctx, { groupName: GROUP, ip: IP, deleteAddressObject: false });
    expect(writesOf(ctx).map((req) => req.url)).toEqual([
      `${BASE}/cmdb/firewall/addrgrp/${GROUP}/member/${IP_OBJECT}`,
    ]);
  });

  it('leaves a member whose address object holds another value, and writes nothing', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(group([IP_OBJECT]))
      .mockResolvedValueOnce(ipObject('198.51.100.1 255.255.255.255'));
    const ctx = mockCtx({ request });
    await expect(runAction('unblockIp', ctx, { groupName: GROUP, ip: IP })).rejects.toThrow(
      `Address object "${IP_OBJECT}" already exists with subnet "198.51.100.1 255.255.255.255", not "${IP} 255.255.255.255". Nothing was removed`
    );
    expect(writesOf(ctx)).toHaveLength(0);
  });

  it('succeeds with nothing to remove when the address is not a member', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(group([]))
      .mockResolvedValueOnce(group([]))
      .mockRejectedValueOnce(readNotFound(IP_OBJECT));
    const ctx = mockCtx({ request });
    const result = await runAction('unblockIp', ctx, { groupName: GROUP, ip: IP });
    expect(result).toMatchObject({ removed: false, wasMember: false, verified: true });
    expect(writesOf(ctx).filter((req) => String(req.url).includes('/member/'))).toHaveLength(0);
  });
});

describe('unblockDomain', () => {
  const DOMAIN = 'bad.example.com';
  const DOMAIN_OBJECT = `kbn-block-${DOMAIN}`;
  const domainObject = (fqdn = DOMAIN, type = 'fqdn') =>
    okResponse({ results: [{ name: DOMAIN_OBJECT, type, fqdn }] });

  it('deletes the domain member named in the path, then the managed address object', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(group([DOMAIN_OBJECT]))
      .mockResolvedValueOnce(domainObject())
      .mockResolvedValueOnce(okResponse())
      .mockResolvedValueOnce(group([]))
      .mockResolvedValueOnce(okResponse());
    const ctx = mockCtx({ request });
    const result = await runAction('unblockDomain', ctx, {
      groupName: GROUP,
      domain: DOMAIN,
      vdom: 'root',
    });
    expect(writesOf(ctx)).toEqual([
      expect.objectContaining({
        method: 'DELETE',
        url: `${BASE}/cmdb/firewall/addrgrp/${GROUP}/member/${DOMAIN_OBJECT}`,
        params: { vdom: 'root' },
      }),
      expect.objectContaining({
        method: 'DELETE',
        url: `${BASE}/cmdb/firewall/address/${DOMAIN_OBJECT}`,
      }),
    ]);
    expect(result).toMatchObject({
      addressName: DOMAIN_OBJECT,
      removed: true,
      wasMember: true,
      objectDeleted: true,
      objectKept: null,
      verified: true,
    });
  });

  it('keeps the address object when deleteAddressObject is false', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(group([DOMAIN_OBJECT]))
      .mockResolvedValueOnce(domainObject())
      .mockResolvedValueOnce(okResponse())
      .mockResolvedValueOnce(group([]));
    const ctx = mockCtx({ request });
    const result = await runAction('unblockDomain', ctx, {
      groupName: GROUP,
      domain: DOMAIN,
      deleteAddressObject: false,
    });
    expect(writesOf(ctx).map((req) => req.url)).toEqual([
      `${BASE}/cmdb/firewall/addrgrp/${GROUP}/member/${DOMAIN_OBJECT}`,
    ]);
    expect(result).toMatchObject({
      objectDeleted: false,
      objectKept: 'deleteAddressObject was false, so the address object was kept.',
    });
  });

  it('leaves a member whose address object is not that domain, and writes nothing', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(group([DOMAIN_OBJECT]))
      .mockResolvedValueOnce(domainObject('other.example.com'));
    const ctx = mockCtx({ request });
    await expect(
      runAction('unblockDomain', ctx, { groupName: GROUP, domain: DOMAIN })
    ).rejects.toThrow(
      `Address object "${DOMAIN_OBJECT}" already exists with fqdn "other.example.com", not "${DOMAIN}". Nothing was removed`
    );
    expect(writesOf(ctx)).toHaveLength(0);
  });

  it('succeeds with nothing to remove when the domain is not a member', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(group([]))
      .mockResolvedValueOnce(group([]))
      .mockRejectedValueOnce(readNotFound(DOMAIN_OBJECT));
    const ctx = mockCtx({ request });
    const result = await runAction('unblockDomain', ctx, { groupName: GROUP, domain: DOMAIN });
    expect(result).toMatchObject({ removed: false, wasMember: false, verified: true });
    expect(writesOf(ctx).filter((req) => String(req.url).includes('/member/'))).toHaveLength(0);
  });

  it('fails and writes nothing when the blocklist group does not exist', async () => {
    const ctx = mockCtx({ request: jest.fn().mockRejectedValue(readNotFound(GROUP)) });
    await expect(
      runAction('unblockDomain', ctx, { groupName: GROUP, domain: DOMAIN })
    ).rejects.toThrow(`Address group "${GROUP}" does not exist in the default virtual domain.`);
    expect(writesOf(ctx)).toHaveLength(0);
  });
});

describe('updateFirewallAddressGroup', () => {
  it('sends one request per member and reads the group back once', async () => {
    const request = jest
      .fn()
      .mockResolvedValueOnce(okResponse())
      .mockResolvedValueOnce(okResponse())
      .mockResolvedValueOnce(group(['keep', 'added-one']));
    const ctx = mockCtx({ request });
    const result = await runAction('updateFirewallAddressGroup', ctx, {
      name: 'FQDN Block',
      addMembers: ['added-one'],
      removeMembers: ['gone-one'],
    });
    const sent = sentRequests(ctx);
    expect(sent[0]).toMatchObject({
      method: 'POST',
      url: `${BASE}/cmdb/firewall/addrgrp/FQDN%20Block/member`,
      data: { name: 'added-one' },
    });
    expect(sent[1]).toMatchObject({
      method: 'DELETE',
      url: `${BASE}/cmdb/firewall/addrgrp/FQDN%20Block/member/gone-one`,
    });
    expect(sent[2].method).toBe('GET');
    expect(result).toMatchObject({
      added: ['added-one'],
      removed: ['gone-one'],
      members: ['keep', 'added-one'],
    });
  });

  it('fails and names them when every name to remove is not a member', async () => {
    const request = jest
      .fn()
      .mockRejectedValueOnce(readNotFound('nope'))
      .mockResolvedValue(group(['keep']));
    const ctx = mockCtx({ request });
    await expect(
      runAction('updateFirewallAddressGroup', ctx, { name: GROUP, removeMembers: ['nope'] })
    ).rejects.toThrow(
      `None of the names given in removeMembers are members of address group "${GROUP}": nope. Nothing was changed.`
    );
  });

  it('names a missing group as missing when the call only removes names', async () => {
    const request = jest
      .fn()
      .mockRejectedValueOnce(readNotFound('nope'))
      .mockRejectedValueOnce(readNotFound(GROUP));
    const ctx = mockCtx({ request });
    await expect(
      runAction('updateFirewallAddressGroup', ctx, { name: GROUP, removeMembers: ['nope'] })
    ).rejects.toThrow(`Address group "${GROUP}" does not exist in the default virtual domain.`);
    expect(sentRequests(ctx).map((req) => req.method)).toEqual(['DELETE', 'GET']);
  });

  // Live: a member DELETE without a member name answered 200 and emptied the whole group.
  it('sends no request at all for a blank member name, even when the schema is bypassed', async () => {
    for (const bad of ['   ', '\t']) {
      const ctx = mockCtx({ request: jest.fn() });
      await expect(
        runAction('updateFirewallAddressGroup', ctx, { name: GROUP, removeMembers: [bad] })
      ).rejects.toThrow(/must not be blank or whitespace only/);
      expect(ctx.client.request).not.toHaveBeenCalled();
    }
    const ctx = mockCtx({ request: jest.fn() });
    await expect(
      Fortigate.actions?.updateFirewallAddressGroup.handler(ctx, {
        name: GROUP,
        removeMembers: ['   '],
      } as never)
    ).rejects.toThrow(/deletes every member/);
    expect(ctx.client.request).not.toHaveBeenCalled();
  });

  it('checks the inputs', () => {
    expectInputs('updateFirewallAddressGroup', [
      [{ name: GROUP, addMembers: ['a'] }, true],
      [{ name: GROUP }, false],
      [{ name: '', addMembers: ['a'] }, false],
      [{ name: GROUP, removeMembers: [''] }, false],
      [{ name: GROUP, addMembers: Array.from({ length: 101 }, (_, i) => `m${i}`) }, false],
    ]);
  });
});

describe('createFirewallAddress and deleteFirewallAddress', () => {
  it('maps each type to the body fields FortiOS expects', async () => {
    const request = jest.fn().mockResolvedValue(okResponse({ mkey: 'obj' }));
    const ctx = mockCtx({ request });
    const result = await runAction('createFirewallAddress', ctx, {
      name: 'range-object',
      type: 'iprange',
      startIp: '10.50.0.1',
      endIp: '10.50.0.9',
    });
    expect(sentRequests(ctx)[0]).toMatchObject({
      method: 'POST',
      url: `${BASE}/cmdb/firewall/address`,
      data: {
        name: 'range-object',
        type: 'iprange',
        'start-ip': '10.50.0.1',
        'end-ip': '10.50.0.9',
      },
    });
    expect(result).toMatchObject({ mkey: 'obj', created: true, alreadyExists: false });
  });

  it('reports an existing name as a duplicate and overwrites nothing', async () => {
    const ctx = mockCtx({ request: jest.fn().mockRejectedValue(cliError(-5)) });
    const result = await runAction('createFirewallAddress', ctx, {
      name: 'dup',
      type: 'fqdn',
      fqdn: 'bad.example.com',
    });
    expect(result).toMatchObject({ created: false, alreadyExists: true });
  });

  it('deletes the object named in the path and reports a missing one as not found', async () => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(okResponse()) });
    await runAction('deleteFirewallAddress', ctx, { name: 'G Suite', vdom: 'root' });
    expect(sentRequests(ctx)[0]).toMatchObject({
      method: 'DELETE',
      url: `${BASE}/cmdb/firewall/address/G%20Suite`,
    });
    const missing = mockCtx({ request: jest.fn().mockRejectedValue(readNotFound('gone')) });
    expect(await runAction('deleteFirewallAddress', missing, { name: 'gone' })).toMatchObject({
      deleted: false,
      notFound: true,
      status: null,
    });
  });

  it('keeps a referenced object and reports the reason', async () => {
    const ctx = mockCtx({ request: jest.fn().mockRejectedValue(cliError(-23)) });
    const result = await runAction('deleteFirewallAddress', ctx, { name: 'used' });
    expect(result).toMatchObject({ deleted: false, notFound: false });
    expect(String(result.reason)).toMatch(/referenc|in use|used/i);
  });

  it('checks the inputs', () => {
    expectInputs('createFirewallAddress', [
      [{ name: 'n', type: 'ipmask', subnet: '10.0.0.0 255.255.255.0' }, true],
      [{ name: 'n', type: 'ipmask' }, false],
      [{ name: 'n', type: '__not_in_enum__' }, false],
      [{ name: '', type: 'fqdn', fqdn: 'a.example.com' }, false],
      [{ name: 'n', type: 'geography', country: 'de' }, false],
    ]);
    expectInputs('deleteFirewallAddress', [
      [{ name: 'n' }, true],
      [{}, false],
    ]);
  });
});
