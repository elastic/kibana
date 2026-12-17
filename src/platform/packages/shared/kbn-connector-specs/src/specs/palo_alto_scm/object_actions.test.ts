/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  GROUP_ID,
  OBJECTS,
  OBJECT_ID,
  httpError,
  mockClient,
  ok,
  refusal,
  run,
  sent,
} from './test_helpers';

describe('addresses', () => {
  it('lists one page of a folder with the name filter', async () => {
    const page = { data: [{ id: OBJECT_ID, name: 'bad' }], offset: 0, limit: 2, total: 5 };
    mockClient.request.mockResolvedValue(ok(page));
    await expect(
      run('listAddresses', { folder: 'Shared', name: 'bad', limit: 2, offset: 0 })
    ).resolves.toEqual(page);
    expect(sent()).toMatchObject({
      method: 'GET',
      url: `${OBJECTS}/addresses`,
      params: { folder: 'Shared', name: 'bad', limit: 2, offset: 0 },
    });
  });

  it('creates an address with the vendor field names', async () => {
    mockClient.request.mockResolvedValue(ok({ id: OBJECT_ID }));
    await run('createAddress', {
      folder: 'Shared',
      name: 'soar-test-ip',
      ipNetmask: '192.0.2.10',
      tag: ['soar'],
    });
    expect(sent()).toMatchObject({
      method: 'POST',
      url: `${OBJECTS}/addresses`,
      data: { folder: 'Shared', name: 'soar-test-ip', ip_netmask: '192.0.2.10', tag: ['soar'] },
    });
  });

  it('refuses zero or two address values', () => {
    const message = 'createAddress: set exactly one of ipNetmask, ipRange, ipWildcard or fqdn.';
    expect(refusal('createAddress', { folder: 'Shared', name: 'a' })).toBe(message);
    expect(
      refusal('createAddress', { folder: 'Shared', name: 'a', fqdn: 'a.example', ipRange: 'x' })
    ).toBe(message);
  });

  it('refuses a folder outside the vendor pattern', () => {
    expect(refusal('listAddresses', { folder: 'Shared/../x' })).toMatch(/Invalid string/);
  });

  it('replaces an address by id in one PUT, id only in the path', async () => {
    mockClient.request.mockResolvedValue(ok({ id: OBJECT_ID }));
    await run('updateAddress', {
      id: OBJECT_ID,
      folder: 'Shared',
      name: 'a',
      fqdn: 'bad.example.com',
    });
    expect(mockClient.request).toHaveBeenCalledTimes(1);
    expect(sent()).toMatchObject({ method: 'PUT', url: `${OBJECTS}/addresses/${OBJECT_ID}` });
    expect(sent().data).toEqual({ folder: 'Shared', name: 'a', fqdn: 'bad.example.com' });
  });

  it('deletes by id and surfaces a 409 with the vendor message', async () => {
    const error = httpError(409, {
      _errors: [{ code: 'E009', message: 'Reference Not Zero' }],
      _request_id: 'r1',
    });
    mockClient.request.mockRejectedValue(error);
    await expect(run('deleteAddress', { id: OBJECT_ID })).rejects.toThrow(
      'deleteAddress: 409 Reference Not Zero'
    );
    expect(sent()).toMatchObject({ method: 'DELETE', url: `${OBJECTS}/addresses/${OBJECT_ID}` });
  });

  it('refuses an id that is not a UUID', () => {
    expect(refusal('deleteAddress', { id: '../tags' })).toMatch(/Invalid GUID/);
  });
});

describe('address groups', () => {
  const group = {
    id: GROUP_ID,
    name: 'soar-block',
    folder: 'Shared',
    description: 'blocked',
    tag: ['soar'],
    static: ['a', 'b'],
  };

  it('creates a dynamic group with the filter nested under dynamic', async () => {
    mockClient.request.mockResolvedValue(ok({ id: GROUP_ID }));
    await run('createAddressGroup', { folder: 'Shared', name: 'g', dynamicFilter: "'bad'" });
    expect(sent().data).toEqual({ folder: 'Shared', name: 'g', dynamic: { filter: "'bad'" } });
  });

  it('refuses a group with both or neither of static and dynamicFilter', () => {
    const message = 'createAddressGroup: set exactly one of static or dynamicFilter.';
    expect(refusal('createAddressGroup', { folder: 'Shared', name: 'g' })).toBe(message);
    expect(
      refusal('createAddressGroup', {
        folder: 'Shared',
        name: 'g',
        static: ['a'],
        dynamicFilter: 'x',
      })
    ).toBe(message);
  });

  it('reads the group and PUTs the merged static list with every other field kept', async () => {
    mockClient.request
      .mockResolvedValueOnce(ok(group))
      .mockResolvedValueOnce(ok({ ...group, static: ['a', 'c'] }));
    const result = await run('updateAddressGroup', {
      id: GROUP_ID,
      addMembers: ['c', 'a'],
      removeMembers: ['b', 'z'],
    });
    expect(sent(0)).toMatchObject({ method: 'GET', url: `${OBJECTS}/address-groups/${GROUP_ID}` });
    expect(sent(1)).toMatchObject({ method: 'PUT', url: `${OBJECTS}/address-groups/${GROUP_ID}` });
    expect(sent(1).data).toEqual({
      name: 'soar-block',
      folder: 'Shared',
      description: 'blocked',
      tag: ['soar'],
      static: ['a', 'c'],
    });
    expect(result).toMatchObject({ static: ['a', 'c'], added: ['c'], removed: ['b'] });
    expect(result.skipped).toEqual(['a', 'z']);
  });

  it('sends no PUT when every member is already in the target state', async () => {
    mockClient.request.mockResolvedValueOnce(ok(group));
    const result = await run('updateAddressGroup', { id: GROUP_ID, addMembers: ['a'] });
    expect(mockClient.request).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ added: [], removed: [], skipped: ['a'] });
  });

  it('refuses a dynamic group without writing', async () => {
    mockClient.request.mockResolvedValueOnce(
      ok({ id: GROUP_ID, name: 'dyn', dynamic: { filter: 'x' } })
    );
    await expect(run('updateAddressGroup', { id: GROUP_ID, addMembers: ['a'] })).rejects.toThrow(
      'updateAddressGroup: address group dyn is dynamic; change its tag filter instead.'
    );
    expect(mockClient.request).toHaveBeenCalledTimes(1);
  });

  it('surfaces a 404 of the read and refuses invalid member lists', async () => {
    mockClient.request.mockRejectedValue(
      httpError(404, { _errors: [{ code: 'E005', message: 'Object Not Present' }] })
    );
    await expect(run('updateAddressGroup', { id: GROUP_ID, addMembers: ['a'] })).rejects.toThrow(
      'updateAddressGroup: 404 Object Not Present'
    );
    expect(refusal('updateAddressGroup', { id: GROUP_ID })).toBe(
      'updateAddressGroup: set addMembers or removeMembers.'
    );
    expect(
      refusal('updateAddressGroup', { id: GROUP_ID, addMembers: ['a'], removeMembers: ['a'] })
    ).toBe('updateAddressGroup: a name cannot be in both addMembers and removeMembers.');
  });
});

describe('tags', () => {
  it('creates and replaces a tag', async () => {
    mockClient.request.mockResolvedValue(ok({}));
    await run('createTag', { folder: 'Shared', name: 'soar', color: 'Red', comments: 'c' });
    await run('updateTag', { id: OBJECT_ID, folder: 'Shared', name: 'soar' });
    expect(sent(0)).toMatchObject({
      method: 'POST',
      url: `${OBJECTS}/tags`,
      data: { folder: 'Shared', name: 'soar', color: 'Red', comments: 'c' },
    });
    expect(sent(1)).toMatchObject({ method: 'PUT', url: `${OBJECTS}/tags/${OBJECT_ID}` });
    expect(sent(1).data).toEqual({ folder: 'Shared', name: 'soar' });
  });

  it('refuses a colour outside the vendor list', () => {
    expect(refusal('createTag', { folder: 'Shared', name: 't', color: 'Pink' })).toMatch(
      /Invalid option/
    );
  });
});

describe('external dynamic lists', () => {
  const base = { folder: 'Shared', name: 'soar-feed', url: 'https://feeds.example.com/ips.txt' };

  it('nests the feed under its type with a daily schedule at 00 by default', async () => {
    mockClient.request.mockResolvedValue(ok({}));
    await run('createExternalDynamicList', { ...base, type: 'ip', recurring: 'daily' });
    expect(sent().data).toEqual({
      folder: 'Shared',
      name: 'soar-feed',
      type: { ip: { url: base.url, recurring: { daily: { at: '00' } } } },
    });
  });

  it('sends weekly, monthly and five-minute schedules in the vendor shape', async () => {
    mockClient.request.mockResolvedValue(ok({}));
    await run('createExternalDynamicList', {
      ...base,
      type: 'domain',
      recurring: 'weekly',
      dayOfWeek: 'monday',
      at: '05',
      expandDomain: true,
    });
    await run('updateExternalDynamicList', {
      ...base,
      id: OBJECT_ID,
      type: 'url',
      recurring: 'monthly',
      dayOfMonth: 31,
    });
    await run('createExternalDynamicList', { ...base, type: 'imei', recurring: 'five_minute' });
    expect(sent(0).data.type).toEqual({
      domain: {
        url: base.url,
        expand_domain: true,
        recurring: { weekly: { day_of_week: 'monday', at: '05' } },
      },
    });
    expect(sent(1)).toMatchObject({
      method: 'PUT',
      url: `${OBJECTS}/external-dynamic-lists/${OBJECT_ID}`,
    });
    expect(sent(1).data.type.url.recurring).toEqual({ monthly: { day_of_month: 31, at: '00' } });
    expect(sent(2).data.type.imei.recurring).toEqual({ five_minute: {} });
  });

  it('sends a predefined list without a schedule', async () => {
    mockClient.request.mockResolvedValue(ok({}));
    await run('createExternalDynamicList', {
      ...base,
      type: 'predefined_ip',
      url: 'panw-bulletproof-ip-list',
    });
    expect(sent().data.type).toEqual({ predefined_ip: { url: 'panw-bulletproof-ip-list' } });
  });

  it.each([
    [{ type: 'ip' }, 'createExternalDynamicList: recurring is required for type ip.'],
    [
      { type: 'predefined_url', recurring: 'daily' },
      'createExternalDynamicList: recurring is not used for predefined lists.',
    ],
    [
      { type: 'ip', recurring: 'hourly', at: '01' },
      'createExternalDynamicList: at applies to daily, weekly and monthly.',
    ],
    [
      { type: 'ip', recurring: 'weekly' },
      'createExternalDynamicList: dayOfWeek is required for weekly and only for weekly.',
    ],
    [
      { type: 'ip', recurring: 'monthly' },
      'createExternalDynamicList: dayOfMonth is required for monthly and only for monthly.',
    ],
    [
      { type: 'ip', recurring: 'daily', expandDomain: true },
      'createExternalDynamicList: expandDomain applies to type domain only.',
    ],
    [
      { type: 'predefined_ip', certificateProfile: 'p' },
      'createExternalDynamicList: certificateProfile is not used for predefined lists.',
    ],
  ])('refuses %j', (extra, message) => {
    expect(refusal('createExternalDynamicList', { ...base, ...extra })).toBe(message);
  });
});
