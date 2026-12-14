/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { HEADERS, httpError, mockClient, ORIGIN, parses, run, signIn } from './test_helpers';

const LISTS = `${ORIGIN}/mgmt/tm/security/firewall/address-list`;
const BLOCKLIST = `${LISTS}/~Common~blocklist`;
const list = (...names: string[]) => ({
  name: 'blocklist',
  fullPath: '/Common/blocklist',
  addresses: names.map((name) => ({ name })),
});

describe('firewall actions', () => {
  describe('input', () => {
    it.each([
      ['getAddressList', { name: 'blocklist' }],
      ['blockIp', { name: 'blocklist', ip: '192.0.2.1' }],
      ['blockIp', { name: 'blocklist', ip: '2001:db8::/32', partition: 'Tenant_A' }],
      ['blockIp', { name: 'blocklist', ip: '0000:0000:0000:0000:0000:ffff:255.255.255.255/128' }],
      ['blockIp', { name: 'blocklist', ip: '10.0.0.0/8' }],
      ['blockIp', { name: 'blocklist', ip: '2001::/16' }],
      ['unblockIp', { name: 'blocklist', ip: '0.0.0.0/0' }],
      ['unblockIp', { name: 'blocklist', ip: '::/0' }],
      ['createAddressList', { name: 'blocklist', addresses: ['198.51.100.0/24'] }],
      ['createAddressList', { name: 'blocklist', addresses: ['255.255.255.255/32'] }],
      ['getAddressList', { name: 'blocklist', partition: 'p'.repeat(64) }],
      ['listFirewallRules', { policy: 'edge', top: 1000, skip: 0 }],
    ])('%s accepts %j', (name, input) => {
      expect(parses(name, input)).toBe(true);
    });

    it.each([
      ['getAddressList', {}],
      ['getAddressList', { name: ' ' }],
      ['getAddressList', { name: '..' }],
      ['getAddressList', { name: 'a/b' }],
      ['getAddressList', { name: 'blocklist', partition: '~Common' }],
      ['getAddressList', { name: 'x'.repeat(256) }],
      ['getAddressList', { name: 'blocklist', partition: 'p'.repeat(65) }],
      ['blockIp', { name: 'blocklist', ip: '10.0.0.1-10.0.0.9' }],
      ['blockIp', { name: 'blocklist', ip: 'not-an-ip' }],
      ['blockIp', { name: 'blocklist', ip: '0.0.0.0/0' }],
      ['blockIp', { name: 'blocklist', ip: '10.0.0.0/7' }],
      ['blockIp', { name: 'blocklist', ip: '::/0' }],
      ['blockIp', { name: 'blocklist', ip: '2001::/15' }],
      ['createAddressList', { name: 'blocklist', addresses: [] }],
      ['createAddressList', { name: 'blocklist', addresses: ['192.0.2.1'], extra: 1 }],
      ['listAddressLists', { top: 1001 }],
      ['listFirewallRules', { policy: 'edge', skip: -1 }],
    ])('%s rejects %j', (name, input) => {
      expect(parses(name, input)).toBe(false);
    });
  });

  it('listAddressLists reads one page with top, skip and select', async () => {
    signIn();
    mockClient.get.mockResolvedValueOnce({
      data: { items: [list('192.0.2.1')], totalItems: 3, nextLink: 'https://localhost/x' },
    });
    const result = await run('listAddressLists', { top: 1, skip: 1, select: 'name,addresses' });
    expect(mockClient.get).toHaveBeenCalledWith(LISTS, {
      ...HEADERS,
      params: { $top: 1, $skip: 1, $select: 'name,addresses' },
    });
    expect(result).toEqual({
      items: [list('192.0.2.1')],
      totalItems: 3,
      nextLink: 'https://localhost/x',
    });
  });

  it('getAddressList joins partition and name and encodes them', async () => {
    signIn();
    mockClient.get.mockResolvedValueOnce({ data: list() });
    await run('getAddressList', { name: 'block list', partition: 'Tenant_A' });
    expect(mockClient.get.mock.calls[0][0]).toBe(`${LISTS}/~Tenant_A~block%20list`);
  });

  it('createAddressList posts the addresses as name objects', async () => {
    signIn().mockResolvedValueOnce({ data: list('192.0.2.1') });
    await run('createAddressList', { name: 'blocklist', addresses: ['192.0.2.1'] });
    expect(mockClient.post).toHaveBeenLastCalledWith(
      LISTS,
      { name: 'blocklist', partition: 'Common', addresses: [{ name: '192.0.2.1' }] },
      HEADERS
    );
  });

  it('createAddressList sends the description only when it is given', async () => {
    signIn().mockResolvedValueOnce({ data: list('192.0.2.1') });
    await run('createAddressList', {
      name: 'blocklist',
      addresses: ['192.0.2.1'],
      description: 'soc',
    });
    expect(mockClient.post).toHaveBeenLastCalledWith(
      LISTS,
      expect.objectContaining({ description: 'soc' }),
      HEADERS
    );
  });

  it('createAddressList surfaces the 409 of an existing list', async () => {
    signIn();
    mockClient.post.mockRejectedValueOnce(
      httpError(409, {
        message: 'The requested IP address list already exists in partition Common.',
      })
    );
    await expect(
      run('createAddressList', { name: 'blocklist', addresses: ['192.0.2.1'], description: 'soc' })
    ).rejects.toThrow('status code 409: The requested IP address list already exists');
  });

  const option = (operation: string, ip: string) => ({
    ...HEADERS,
    params: { options: `addresses ${operation} { ${ip} }` },
  });

  it('blockIp adds only the new IP with the tmsh add option', async () => {
    signIn();
    mockClient.patch.mockResolvedValueOnce({ data: list('192.0.2.1', '198.51.100.7') });
    const result = await run('blockIp', { name: 'blocklist', ip: '198.51.100.7' });
    expect(mockClient.patch).toHaveBeenCalledWith(BLOCKLIST, {}, option('add', '198.51.100.7'));
    expect(mockClient.get).not.toHaveBeenCalled();
    expect(result).toEqual({
      name: 'blocklist',
      ip: '198.51.100.7',
      alreadyPresent: false,
      addressCount: 2,
      hint: expect.stringContaining('deny rule'),
    });
  });

  it('blockIp reports alreadyPresent when BIG-IP answers 409 for an existing entry', async () => {
    signIn();
    mockClient.patch.mockRejectedValueOnce(httpError(409, { message: 'already exists' }));
    mockClient.get.mockResolvedValueOnce({ data: list('192.0.2.1') });
    const result = await run('blockIp', { name: 'blocklist', ip: '192.0.2.1' });
    expect(mockClient.get).toHaveBeenCalledWith(BLOCKLIST, { ...HEADERS, params: undefined });
    expect(result).toMatchObject({ ip: '192.0.2.1', alreadyPresent: true, addressCount: 1 });
    expect(result).not.toHaveProperty('addresses');
  });

  it('blockIp fails when the list does not exist', async () => {
    signIn();
    mockClient.patch.mockRejectedValueOnce(
      httpError(400, {
        message: 'The requested IP address list entry (/Common/nope) was not found.',
      })
    );
    await expect(run('blockIp', { name: 'nope', ip: '192.0.2.1' })).rejects.toThrow(
      'blockIp failed: Request failed with status code 400: The requested IP address list entry'
    );
    expect(mockClient.get).not.toHaveBeenCalled();
  });

  it('unblockIp deletes only the IP with the tmsh delete option', async () => {
    signIn();
    mockClient.patch.mockResolvedValueOnce({ data: list('192.0.2.1') });
    const result = await run('unblockIp', { name: 'blocklist', ip: '198.51.100.7' });
    expect(mockClient.patch).toHaveBeenCalledWith(BLOCKLIST, {}, option('delete', '198.51.100.7'));
    expect(result).toEqual({
      name: 'blocklist',
      ip: '198.51.100.7',
      removed: true,
      addressCount: 1,
    });
  });

  it('unblockIp reports removed false when BIG-IP answers 404 for a missing entry', async () => {
    signIn();
    mockClient.patch.mockRejectedValueOnce(httpError(404, { message: 'was not found' }));
    mockClient.get.mockResolvedValueOnce({ data: list('192.0.2.1') });
    const result = await run('unblockIp', { name: 'blocklist', ip: '198.51.100.7' });
    expect(result).toEqual({
      name: 'blocklist',
      ip: '198.51.100.7',
      removed: false,
      addressCount: 1,
    });
  });

  it('unblockIp surfaces the BIG-IP refusal to empty a list', async () => {
    signIn();
    mockClient.patch.mockRejectedValueOnce(
      httpError(400, { message: 'must have at least one entry; last entry is being deleted.' })
    );
    await expect(run('unblockIp', { name: 'blocklist', ip: '192.0.2.1' })).rejects.toThrow(
      'unblockIp failed: Request failed with status code 400: must have at least one entry'
    );
    expect(mockClient.get).not.toHaveBeenCalled();
  });

  it('listFirewallRules reads the rules of the policy', async () => {
    signIn();
    mockClient.get.mockResolvedValueOnce({ data: { items: [{ name: 'deny', action: 'drop' }] } });
    const result = await run('listFirewallRules', { policy: 'edge', top: 10 });
    expect(mockClient.get).toHaveBeenCalledWith(
      `${ORIGIN}/mgmt/tm/security/firewall/policy/~Common~edge/rules`,
      { ...HEADERS, params: { $top: 10, $skip: undefined } }
    );
    expect(result).toEqual({
      items: [{ name: 'deny', action: 'drop' }],
      totalItems: null,
      nextLink: null,
    });
  });
});
