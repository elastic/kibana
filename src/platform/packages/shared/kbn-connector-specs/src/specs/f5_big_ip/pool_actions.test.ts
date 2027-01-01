/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { HEADERS, httpError, mockClient, ORIGIN, parses, run, signIn } from './test_helpers';

const POOLS = `${ORIGIN}/mgmt/tm/ltm/pool`;
const MEMBER = `${POOLS}/~Common~web-pool/members/~Common~web-01:80`;
const member = (session: string, state: string) => ({
  name: 'web-01:80',
  fullPath: '/Common/web-01:80',
  address: '192.0.2.10',
  session,
  state,
});

describe('pool actions', () => {
  describe('input', () => {
    it.each([
      ['listPools', { top: 1, skip: 1000000, expandSubcollections: true }],
      ['listPoolMembers', { pool: 'web-pool' }],
      ['getPoolMemberStatus', { pool: 'web-pool', member: '10.0.0.5:80' }],
      ['disablePoolMember', { pool: 'web-pool', member: 'web-01:80', partition: 'Tenant_A' }],
      ['enablePoolMember', { pool: 'web-pool', member: 'web-01:80', memberPartition: 'Common' }],
    ])('%s accepts %j', (name, input) => {
      expect(parses(name, input)).toBe(true);
    });

    it.each([
      ['listPools', { top: 0 }],
      ['listPools', { skip: 1000001 }],
      ['listPoolMembers', {}],
      ['getPoolMemberStatus', { pool: 'web-pool' }],
      ['getPoolMemberStatus', { pool: 'web-pool', member: '.' }],
      ['disablePoolMember', { pool: 'web-pool', member: 'x'.repeat(301) }],
      ['enablePoolMember', { pool: 'web-pool', member: 'web-01:80', mode: 'force' }],
      ['enablePoolMember', { pool: 'web-pool', member: 'web-01:80', memberPartition: '~Common' }],
    ])('%s rejects %j', (name, input) => {
      expect(parses(name, input)).toBe(false);
    });
  });

  it('listPools asks for the members only when expandSubcollections is set, and for 100 pools by default', async () => {
    signIn();
    signIn();
    mockClient.get.mockResolvedValue({ data: { items: [{ name: 'web-pool' }], totalItems: 1 } });
    await run('listPools', { expandSubcollections: true, top: 5 });
    const result = await run('listPools', {});
    expect(mockClient.get.mock.calls.map(([, options]) => options.params)).toEqual([
      { $top: 5, $skip: undefined, expandSubcollections: 'true' },
      { $top: 100, $skip: undefined, expandSubcollections: undefined },
    ]);
    expect(result).toEqual({ items: [{ name: 'web-pool' }], totalItems: 1, nextLink: null });
  });

  it('listPoolMembers reads the members of the pool', async () => {
    signIn();
    mockClient.get.mockResolvedValueOnce({ data: { items: [member('user-enabled', 'up')] } });
    const result = await run('listPoolMembers', { pool: 'web-pool', partition: 'Tenant_A' });
    expect(mockClient.get).toHaveBeenCalledWith(`${POOLS}/~Tenant_A~web-pool/members`, {
      ...HEADERS,
      params: { $top: 100, $skip: undefined },
    });
    expect(result).toMatchObject({ items: [member('user-enabled', 'up')] });
  });

  it('getPoolMemberStatus keeps the colon of node:port in the path', async () => {
    signIn();
    mockClient.get.mockResolvedValueOnce({ data: member('user-enabled', 'unchecked') });
    const result = await run('getPoolMemberStatus', { pool: 'web-pool', member: 'web-01:80' });
    expect(mockClient.get).toHaveBeenCalledWith(MEMBER, { ...HEADERS, params: undefined });
    expect(result).toEqual(member('user-enabled', 'unchecked'));
  });

  it('getPoolMemberStatus reaches a member whose node is in another partition', async () => {
    signIn();
    mockClient.get.mockResolvedValueOnce({ data: member('user-enabled', 'up') });
    await run('getPoolMemberStatus', {
      pool: 'web-pool',
      member: 'web-01:80',
      partition: 'Tenant_A',
      memberPartition: 'Common',
    });
    expect(mockClient.get).toHaveBeenCalledWith(
      `${POOLS}/~Tenant_A~web-pool/members/~Common~web-01:80`,
      { ...HEADERS, params: undefined }
    );
  });

  it('disablePoolMember forces the member offline', async () => {
    signIn();
    mockClient.patch.mockResolvedValueOnce({ data: member('user-disabled', 'user-down') });
    const result = await run('disablePoolMember', { pool: 'web-pool', member: 'web-01:80' });
    expect(mockClient.patch).toHaveBeenCalledWith(
      MEMBER,
      { state: 'user-down', session: 'user-disabled' },
      HEADERS
    );
    expect(result).toEqual({
      pool: 'web-pool',
      name: 'web-01:80',
      fullPath: '/Common/web-01:80',
      session: 'user-disabled',
      state: 'user-down',
    });
  });

  it('enablePoolMember re-enables the member', async () => {
    signIn();
    mockClient.patch.mockResolvedValueOnce({ data: member('user-enabled', 'unchecked') });
    const result = await run('enablePoolMember', { pool: 'web-pool', member: 'web-01:80' });
    expect(mockClient.patch).toHaveBeenCalledWith(
      MEMBER,
      { state: 'user-up', session: 'user-enabled' },
      HEADERS
    );
    expect(result).toMatchObject({ session: 'user-enabled', state: 'unchecked' });
  });

  it.each([
    ['disablePoolMember', member('user-disabled', 'user-down')],
    ['enablePoolMember', member('user-enabled', 'unchecked')],
  ])('%s succeeds again on a member already in that state', async (action, current) => {
    signIn();
    signIn();
    mockClient.patch.mockResolvedValue({ data: current });
    const input = { pool: 'web-pool', member: 'web-01:80' };
    const first = await run(action, input);
    await expect(run(action, input)).resolves.toEqual(first);
    expect(mockClient.patch).toHaveBeenCalledTimes(2);
    expect(mockClient.patch.mock.calls[1][1]).toEqual(mockClient.patch.mock.calls[0][1]);
  });

  it('disablePoolMember surfaces the 404 of an unknown member', async () => {
    signIn();
    mockClient.patch.mockRejectedValueOnce(
      httpError(404, { message: 'The requested Pool Member was not found.' })
    );
    await expect(
      run('disablePoolMember', { pool: 'web-pool', member: 'web-09:80' })
    ).rejects.toThrow('disablePoolMember failed: Request failed with status code 404');
  });
});
