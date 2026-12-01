/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { API, httpError, mockClient, run, USER_API, USER_ID } from './test_helpers';

describe('user actions', () => {
  const user = {
    id: USER_ID,
    username: 'jdoe',
    email: 'jdoe@example.com',
    enabled: true,
    lifecycle: { status: 'ACCOUNT_OK' },
    account: { status: 'OK', canAuthenticate: true },
    population: { id: 'pop-1' },
    mfaEnabled: false,
    _links: {},
  };

  it('getUser reads the user and the password state by userId', async () => {
    mockClient.get
      .mockResolvedValueOnce({ data: user })
      .mockResolvedValueOnce({ data: { status: 'OK', lastChangedAt: '2026-11-01T00:00:00Z' } });
    const result = await run('getUser', { userId: USER_ID });
    expect(mockClient.get.mock.calls.map(([url]) => url)).toEqual([
      USER_API,
      `${USER_API}/password`,
    ]);
    expect(result).toMatchObject({
      id: USER_ID,
      username: 'jdoe',
      enabled: true,
      account: { status: 'OK', canAuthenticate: true },
      credentialState: { status: 'OK', lastChangedAt: '2026-11-01T00:00:00Z' },
      credentialStateError: null,
    });
  });

  it('getUser finds the user by username with a SCIM filter and limit 2', async () => {
    mockClient.get
      .mockResolvedValueOnce({ data: { _embedded: { users: [{ id: USER_ID }] } } })
      .mockResolvedValueOnce({ data: user })
      .mockResolvedValueOnce({ data: { status: 'OK' } });
    await run('getUser', { username: 'j"doe' });
    expect(mockClient.get.mock.calls[0]).toEqual([
      `${API}/users`,
      { params: { filter: 'username eq "j\\"doe"', limit: 2 } },
    ]);
    expect(mockClient.get.mock.calls[1][0]).toBe(USER_API);
  });

  it('getUser by email asks for the user ID when two users match', async () => {
    mockClient.get.mockResolvedValueOnce({
      data: { _embedded: { users: [{ id: USER_ID }, { id: 'other' }] } },
    });
    await expect(run('getUser', { email: 'a@example.com' })).rejects.toThrow(
      'give the userId instead'
    );
  });

  it('getUser reports a null password state when the password read is forbidden', async () => {
    mockClient.get
      .mockResolvedValueOnce({ data: user })
      .mockRejectedValueOnce(httpError(403, { code: 'ACCESS_FAILED' }));
    const result = await run('getUser', { userId: USER_ID });
    expect(result).toMatchObject({
      credentialState: null,
      credentialStateError: { status: 403, code: 'ACCESS_FAILED' },
    });
  });

  it('getUser lets another password read failure propagate', async () => {
    mockClient.get.mockResolvedValueOnce({ data: user }).mockRejectedValueOnce(httpError(500));
    await expect(run('getUser', { userId: USER_ID })).rejects.toThrow('status code 500');
  });

  it('getUser rejects an input with two identifiers', async () => {
    await expect(run('getUser', { userId: USER_ID, username: 'jdoe' })).rejects.toThrow(
      'exactly one of userId, username or email'
    );
  });

  it.each([
    ['disableUser', false],
    ['enableUser', true],
  ])('%s puts the enabled value', async (name, enabled) => {
    mockClient.put.mockResolvedValueOnce({ status: 200, data: { enabled } });
    await expect(run(name, { userId: USER_ID })).resolves.toEqual({ userId: USER_ID, enabled });
    expect(mockClient.put).toHaveBeenCalledWith(`${USER_API}/enabled`, { enabled });
  });

  it('disableUser throws the platform error of a failed request', async () => {
    mockClient.put.mockRejectedValueOnce(httpError(404));
    await expect(run('disableUser', { userId: USER_ID })).rejects.toThrow('status code 404');
  });
});
