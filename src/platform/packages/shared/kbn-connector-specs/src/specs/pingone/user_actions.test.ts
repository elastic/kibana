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
  httpError,
  ok,
  request,
  resetMocksAroundEachTest,
  run,
  sent,
  USER_API,
  USER_ID,
  vendorError,
} from './test_helpers';

resetMocksAroundEachTest();

const PROFILE = {
  _links: { self: { href: USER_API } },
  id: USER_ID,
  username: 'alice',
  email: 'alice@example.com',
  enabled: true,
  lifecycle: { status: 'ACCOUNT_OK' },
  account: { status: 'LOCKED', canAuthenticate: false },
  mfaEnabled: true,
  population: { id: '60971d3b-cc5a-4601-9c44-2be541f91bf1' },
  name: { given: 'Alice' },
};
const PASSWORD = {
  status: 'PASSWORD_LOCKED_OUT',
  lastChangedAt: '2026-10-01T08:00:00.000Z',
  user: { id: USER_ID },
};
const EXPECTED_USER = {
  id: USER_ID,
  username: 'alice',
  email: 'alice@example.com',
  enabled: true,
  lifecycle: { status: 'ACCOUNT_OK' },
  account: { status: 'LOCKED', canAuthenticate: false },
  mfaEnabled: true,
  population: { id: '60971d3b-cc5a-4601-9c44-2be541f91bf1' },
  credentialState: { status: 'PASSWORD_LOCKED_OUT', lastChangedAt: '2026-10-01T08:00:00.000Z' },
  credentialStateError: null,
};

describe('getUser', () => {
  it('reads the profile and the password state of a user ID', async () => {
    request.mockResolvedValueOnce(ok(PROFILE)).mockResolvedValueOnce(ok(PASSWORD));
    await expect(run('getUser', { userId: USER_ID })).resolves.toEqual(EXPECTED_USER);
    expect(request).toHaveBeenCalledTimes(2);
    expect(sent(0)).toMatchObject({ method: 'GET', url: USER_API });
    expect(sent(1)).toMatchObject({ method: 'GET', url: `${USER_API}/password` });
  });

  it('finds the user by exact username with limit 2, then reads the profile', async () => {
    request
      .mockResolvedValueOnce(ok({ _embedded: { users: [{ id: USER_ID }] }, count: 1 }))
      .mockResolvedValueOnce(ok(PROFILE))
      .mockResolvedValueOnce(ok(PASSWORD));
    await expect(run('getUser', { username: '  alice  ' })).resolves.toEqual(EXPECTED_USER);
    expect(sent(0)).toMatchObject({
      method: 'GET',
      url: `${API}/users`,
      params: { filter: 'username eq "alice"', limit: 2 },
    });
    expect(sent(1).url).toBe(USER_API);
  });

  it('escapes quotes and backslashes of an email lookup', async () => {
    request
      .mockResolvedValueOnce(ok({ _embedded: { users: [{ id: USER_ID }] } }))
      .mockResolvedValueOnce(ok(PROFILE))
      .mockResolvedValueOnce(ok(PASSWORD));
    await run('getUser', { email: 'a"b\\c@example.com' });
    expect(sent(0).params.filter).toBe('email eq "a\\"b\\\\c@example.com"');
  });

  it('fails when no user has the username, without a second request', async () => {
    request.mockResolvedValueOnce(ok({ _embedded: { users: [] }, count: 0 }));
    await expect(run('getUser', { username: 'nobody' })).rejects.toThrow(
      'PingOne has no user with username "nobody" in this environment'
    );
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('asks for the user ID when two users share the email', async () => {
    request.mockResolvedValueOnce(
      ok({
        _embedded: { users: [{ id: USER_ID }, { id: '9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b' }] },
      })
    );
    await expect(run('getUser', { email: 'shared@example.com' })).rejects.toThrow(
      'More than one PingOne user has email "shared@example.com"; give the userId instead'
    );
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('does not put a lookup result that is not a UUID in a URL', async () => {
    request.mockResolvedValueOnce(ok({ _embedded: { users: [{ id: '../devices' }] } }));
    await expect(run('getUser', { username: 'alice' })).rejects.toThrow(
      'returned a user without a valid id'
    );
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('still returns the profile when the password state is refused (403)', async () => {
    request
      .mockResolvedValueOnce(ok(PROFILE))
      .mockRejectedValueOnce(httpError(403, vendorError('ACCESS_FAILED', 'No access.')));
    const result = await run('getUser', { userId: USER_ID });
    expect(result).toEqual({
      ...EXPECTED_USER,
      credentialState: null,
      credentialStateError: {
        status: 403,
        code: 'ACCESS_FAILED',
        message:
          'The worker application may not read the password state (it needs dir:read:userPassword on this user).',
      },
    });
  });

  it('fails when the password read fails with anything but 403', async () => {
    request
      .mockResolvedValueOnce(ok(PROFILE))
      .mockRejectedValueOnce(httpError(500, vendorError('UNEXPECTED_ERROR', 'boom')));
    await expect(run('getUser', { userId: USER_ID })).rejects.toThrow(
      'PingOne getUser failed (500): UNEXPECTED_ERROR boom'
    );
  });

  it('names the user and environment when the user does not exist', async () => {
    request.mockRejectedValueOnce(httpError(404, vendorError('NOT_FOUND', 'Unable to find user.')));
    await expect(run('getUser', { userId: USER_ID })).rejects.toThrow(
      `PingOne could not find user ${USER_ID} in environment`
    );
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('returns null for fields PingOne leaves out', async () => {
    request.mockResolvedValueOnce(ok({ id: USER_ID })).mockResolvedValueOnce(ok({}));
    await expect(run('getUser', { userId: USER_ID })).resolves.toEqual({
      id: USER_ID,
      username: null,
      email: null,
      enabled: null,
      lifecycle: { status: null },
      account: { status: null, canAuthenticate: null },
      mfaEnabled: null,
      population: { id: null },
      credentialState: { status: null, lastChangedAt: null },
      credentialStateError: null,
    });
  });
});

describe.each([
  ['disableUser', false],
  ['enableUser', true],
])('%s', (action, enabled) => {
  it(`sends PUT .../enabled with only enabled ${enabled}`, async () => {
    request.mockResolvedValueOnce(ok({ enabled }));
    await expect(run(action, { userId: USER_ID })).resolves.toEqual({ userId: USER_ID, enabled });
    expect(request).toHaveBeenCalledTimes(1);
    expect(sent()).toMatchObject({ method: 'PUT', url: `${USER_API}/enabled`, maxRedirects: 0 });
    expect(sent().data).toEqual({ enabled });
  });

  it('succeeds again when the user is already in that state', async () => {
    request.mockResolvedValueOnce(ok({ enabled })).mockResolvedValueOnce(ok({ enabled }));
    await run(action, { userId: USER_ID });
    await expect(run(action, { userId: USER_ID })).resolves.toEqual({ userId: USER_ID, enabled });
  });

  it('returns the value sent when PingOne answers 204 with no body', async () => {
    request.mockResolvedValueOnce(ok('', 204));
    await expect(run(action, { userId: USER_ID })).resolves.toEqual({ userId: USER_ID, enabled });
  });

  it.each([
    ['an empty object', {}],
    ['an HTML page', '<html>maintenance</html>'],
    ['an enabled value that is not a boolean', { enabled: 'yes' }],
    ['no body', ''],
  ])('does not confirm the change when a 200 answer holds %s', async (_name, body) => {
    request.mockResolvedValueOnce(ok(body, 200));
    await expect(run(action, { userId: USER_ID })).rejects.toThrow(
      `PingOne answered ${action} with HTTP 200 and no enabled value, so the change is not confirmed`
    );
  });

  it('does not confirm the change for another 2xx answer without the value', async () => {
    request.mockResolvedValueOnce(ok({}, 202));
    await expect(run(action, { userId: USER_ID })).rejects.toThrow('HTTP 202');
  });

  it('reports what PingOne returned, not what was sent', async () => {
    request.mockResolvedValueOnce(ok({ enabled: !enabled }));
    await expect(run(action, { userId: USER_ID })).resolves.toEqual({
      userId: USER_ID,
      enabled: !enabled,
    });
  });

  it('fails for an unknown user', async () => {
    request.mockRejectedValueOnce(httpError(404, vendorError('NOT_FOUND', 'Unable to find user.')));
    await expect(run(action, { userId: USER_ID })).rejects.toThrow(
      `PingOne could not find user ${USER_ID}`
    );
  });

  it('names the missing permission on a 403', async () => {
    request.mockRejectedValueOnce(httpError(403, vendorError('ACCESS_FAILED', 'No access.')));
    await expect(run(action, { userId: USER_ID })).rejects.toThrow(
      "role needs dir:update:userEnabled on this user's population"
    );
  });
});
