/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  API,
  DEVICE_ID,
  GROUP_ID,
  httpError,
  mockClient,
  run,
  USER_API,
  USER_ID,
} from './test_helpers';

describe('group actions', () => {
  it('getUserGroups expands the group and returns the memberships and next link', async () => {
    const next = `${USER_API}/memberOfGroups?cursor=abc`;
    mockClient.get.mockResolvedValueOnce({
      data: {
        count: 3,
        size: 1,
        _links: { next: { href: next } },
        _embedded: {
          groupMemberships: [
            { id: GROUP_ID, type: 'DIRECT', _embedded: { group: { name: 'Admins' } } },
          ],
        },
      },
    });
    const result = await run('getUserGroups', { userId: USER_ID, limit: 1 });
    expect(mockClient.get).toHaveBeenCalledWith(`${USER_API}/memberOfGroups`, {
      params: { expand: 'group', limit: 1 },
    });
    expect(result).toEqual({
      userId: USER_ID,
      next,
      count: 3,
      size: 1,
      groups: [{ id: GROUP_ID, name: 'Admins', type: 'DIRECT', isExternal: null }],
    });
  });

  it('getUserGroups throws when the user is not found', async () => {
    mockClient.get.mockRejectedValueOnce(httpError(404));
    await expect(run('getUserGroups', { userId: USER_ID })).rejects.toThrow('status code 404');
  });

  it('addUserToGroup posts the group id', async () => {
    mockClient.post.mockResolvedValueOnce({
      data: { id: GROUP_ID, name: 'Quarantine', type: 'DIRECT' },
    });
    const result = await run('addUserToGroup', { userId: USER_ID, groupId: GROUP_ID });
    expect(mockClient.post).toHaveBeenCalledWith(`${USER_API}/memberOfGroups`, { id: GROUP_ID });
    expect(result).toEqual({ userId: USER_ID, id: GROUP_ID, name: 'Quarantine', type: 'DIRECT' });
  });

  it('addUserToGroup throws the platform error of a refused change', async () => {
    mockClient.post.mockRejectedValueOnce(httpError(401));
    await expect(run('addUserToGroup', { userId: USER_ID, groupId: GROUP_ID })).rejects.toThrow(
      'status code 401'
    );
  });

  it('removeUserFromGroup deletes the membership', async () => {
    mockClient.delete.mockResolvedValueOnce({ status: 204 });
    const result = await run('removeUserFromGroup', { userId: USER_ID, groupId: GROUP_ID });
    expect(mockClient.delete).toHaveBeenCalledWith(`${USER_API}/memberOfGroups/${GROUP_ID}`);
    expect(result).toEqual({ userId: USER_ID, groupId: GROUP_ID, removed: true });
  });

  it('removeUserFromGroup throws when the delete fails', async () => {
    mockClient.delete.mockRejectedValueOnce(httpError(404));
    await expect(
      run('removeUserFromGroup', { userId: USER_ID, groupId: GROUP_ID })
    ).rejects.toThrow('status code 404');
  });
});

describe('MFA device actions', () => {
  it('listMfaDevices expands accessingDevices and maps the devices', async () => {
    mockClient.get.mockResolvedValueOnce({
      data: {
        count: 1,
        size: 1,
        _embedded: {
          devices: [{ id: DEVICE_ID, type: 'SMS', status: 'ACTIVE', block: { status: 'X' } }],
          accessingDevices: [{ id: 'b-1', _links: {} }],
        },
      },
    });
    const result = await run('listMfaDevices', { userId: USER_ID });
    expect(mockClient.get).toHaveBeenCalledWith(`${USER_API}/devices`, {
      params: { expand: 'accessingDevices', limit: undefined },
    });
    expect(result).toMatchObject({
      userId: USER_ID,
      next: null,
      devices: [{ id: DEVICE_ID, type: 'SMS', status: 'ACTIVE', block: { status: 'X' } }],
      accessingDevices: [{ id: 'b-1' }],
    });
  });

  it('listMfaDevices throws when the read fails', async () => {
    mockClient.get.mockRejectedValueOnce(httpError(403));
    await expect(run('listMfaDevices', { userId: USER_ID })).rejects.toThrow('status code 403');
  });

  it('deleteMfaDevice deletes the device', async () => {
    mockClient.delete.mockResolvedValueOnce({ status: 204 });
    const result = await run('deleteMfaDevice', { userId: USER_ID, deviceId: DEVICE_ID });
    expect(mockClient.delete).toHaveBeenCalledWith(`${USER_API}/devices/${DEVICE_ID}`);
    expect(result).toEqual({ userId: USER_ID, deviceId: DEVICE_ID, deleted: true });
  });

  it('deleteMfaDevice throws when the device is not found', async () => {
    mockClient.delete.mockRejectedValueOnce(httpError(404));
    await expect(run('deleteMfaDevice', { userId: USER_ID, deviceId: DEVICE_ID })).rejects.toThrow(
      'status code 404'
    );
  });

  it('follows a next link of the same API and path and refuses another host or path', async () => {
    mockClient.get.mockResolvedValue({ data: { _embedded: { devices: [] } } });
    const same = `${USER_API}/devices?cursor=abc&expand=accessingDevices`;
    await run('listMfaDevices', { userId: USER_ID, nextLink: same });
    expect(mockClient.get).toHaveBeenCalledWith(same);

    const hostile = `https://evil.example.com/v1/environments/x/users/${USER_ID}/devices?cursor=abc`;
    await expect(run('listMfaDevices', { userId: USER_ID, nextLink: hostile })).rejects.toThrow(
      'same PingOne API and path'
    );
    await expect(
      run('listMfaDevices', { userId: USER_ID, nextLink: `${API}/users/${USER_ID}/sessions` })
    ).rejects.toThrow('same PingOne API and path');
    await expect(run('listMfaDevices', { userId: USER_ID, nextLink: 'not a url' })).rejects.toThrow(
      'not a valid URL'
    );
    expect(mockClient.get).toHaveBeenCalledTimes(1);
  });
});
