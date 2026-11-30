/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { NEXT_LINK_MAX } from './constants';
import {
  API,
  DEVICE_ID,
  GROUP_ID,
  httpError,
  ok,
  OTHER_USER_ID,
  request,
  resetMocksAroundEachTest,
  run,
  sent,
  USER_API,
  USER_ID,
  vendorError,
} from './test_helpers';

resetMocksAroundEachTest();

const GROUPS_URL = `${USER_API}/memberOfGroups`;
const DEVICES_URL = `${USER_API}/devices`;

describe.each([
  ['getUserGroups', { userId: USER_ID }, GROUPS_URL, { _embedded: { groupMemberships: [] } }],
  ['listMfaDevices', { userId: USER_ID }, DEVICES_URL, { _embedded: { devices: [] } }],
])('%s returned next link', (action, input, pageUrl, body) => {
  it.each([
    ['has no cursor', `${pageUrl}?limit=1`],
    ['has an empty cursor', `${pageUrl}?limit=1&cursor=`],
    ['points to another host', `https://evil.example.com${new URL(pageUrl).pathname}?cursor=abc`],
    ['points to another path', `${API}/users?cursor=abc`],
    ['adds its own filter', `${pageUrl}?cursor=abc&filter=x`],
  ])(
    'fails the read when the link %s, because the caller could not pass it back',
    async (_name, next) => {
      request.mockResolvedValueOnce(ok({ ...body, _links: { next: { href: next } } }));
      await expect(run(action, input)).rejects.toThrow(
        'PingOne returned a next link that cannot be followed'
      );
    }
  );

  it('returns a next link of exactly the input length limit and fails one character over it', async () => {
    const fill = NEXT_LINK_MAX - `${pageUrl}?cursor=`.length;
    const atLimit = `${pageUrl}?cursor=${'a'.repeat(fill)}`;
    request.mockResolvedValueOnce(ok({ ...body, _links: { next: { href: atLimit } } }));
    await expect(run(action, input)).resolves.toMatchObject({ next: atLimit });
    request.mockResolvedValueOnce(ok({ ...body, _links: { next: { href: `${atLimit}a` } } }));
    await expect(run(action, input)).rejects.toThrow(
      'PingOne returned a next link that cannot be followed'
    );
  });

  it('returns a next link that carries a cursor', async () => {
    const next = `${pageUrl}?limit=1&cursor=abc`;
    request.mockResolvedValueOnce(ok({ ...body, _links: { next: { href: next } } }));
    await expect(run(action, input)).resolves.toMatchObject({ next });
  });

  it('still returns null when the page has no next link', async () => {
    request.mockResolvedValueOnce(ok(body));
    await expect(run(action, input)).resolves.toMatchObject({ next: null });
  });
});

describe('getUserGroups', () => {
  const membership = {
    _links: { self: { href: `${GROUPS_URL}/${GROUP_ID}` } },
    id: GROUP_ID,
    name: 'Quarantine',
    type: 'DIRECT',
    isExternal: false,
    environment: { id: 'env' },
    _embedded: { group: { id: GROUP_ID, name: 'Quarantine', description: 'big object' } },
  };

  it('asks for the group expansion and the page size, and maps each membership', async () => {
    const next = `${GROUPS_URL}?expand=group&limit=1&cursor=abc`;
    request.mockResolvedValueOnce(
      ok({
        _links: { next: { href: next } },
        _embedded: {
          groupMemberships: [
            membership,
            {
              id: 'g2',
              type: 'INDIRECT',
              _embedded: { group: { name: 'All staff', isExternal: true } },
            },
          ],
        },
        count: 3,
        size: 2,
      })
    );
    await expect(run('getUserGroups', { userId: USER_ID, limit: 1 })).resolves.toEqual({
      userId: USER_ID,
      next,
      count: 3,
      size: 2,
      groups: [
        { id: GROUP_ID, name: 'Quarantine', type: 'DIRECT', isExternal: false },
        { id: 'g2', name: 'All staff', type: 'INDIRECT', isExternal: true },
      ],
    });
    expect(sent()).toMatchObject({
      method: 'GET',
      url: GROUPS_URL,
      params: { expand: 'group', limit: 1 },
    });
  });

  it('leaves limit out when it is not given', async () => {
    request.mockResolvedValueOnce(ok({ _embedded: { groupMemberships: [] } }));
    await run('getUserGroups', { userId: USER_ID });
    expect(sent().params).toEqual({ expand: 'group' });
  });

  it('reads a nextLink unchanged, without adding its own query', async () => {
    const link = `${GROUPS_URL}?expand=group&limit=100&cursor=abc`;
    request.mockResolvedValueOnce(ok({ _embedded: { groupMemberships: [] } }));
    await expect(run('getUserGroups', { userId: USER_ID, nextLink: link })).resolves.toMatchObject({
      next: null,
    });
    expect(sent()).toMatchObject({ method: 'GET', url: link, params: undefined });
  });

  it('does not hand back a next link equal to the page just read', async () => {
    const link = `${GROUPS_URL}?cursor=abc&expand=group`;
    request.mockResolvedValueOnce(
      ok({ _links: { next: { href: `${GROUPS_URL}?expand=group&cursor=abc` } } })
    );
    await expect(run('getUserGroups', { userId: USER_ID, nextLink: link })).resolves.toMatchObject({
      next: null,
    });
  });

  it.each([
    [
      'another host',
      `https://evil.example/v1/environments/x/users/${USER_ID}/memberOfGroups`,
      'nextLink must point to',
    ],
    [
      'a protocol-relative link',
      `//evil.example${new URL(GROUPS_URL).pathname}`,
      'nextLink is not a valid absolute URL',
    ],
    ['another user', `${API}/users/${OTHER_USER_ID}/memberOfGroups`, 'nextLink must point to'],
  ])('refuses a nextLink to %s and sends no request', async (_name, nextLink, reason) => {
    await expect(run('getUserGroups', { userId: USER_ID, nextLink })).rejects.toThrow(reason);
    expect(request).not.toHaveBeenCalled();
  });

  it('fails for an unknown user', async () => {
    request.mockRejectedValueOnce(httpError(404, vendorError('NOT_FOUND', 'Unable to find user.')));
    await expect(run('getUserGroups', { userId: USER_ID })).rejects.toThrow(
      `could not find user ${USER_ID}`
    );
  });
});

describe('addUserToGroup', () => {
  it('posts the group id as the only body field', async () => {
    request.mockResolvedValueOnce(ok({ id: GROUP_ID, name: 'Quarantine', type: 'DIRECT' }, 201));
    await expect(run('addUserToGroup', { userId: USER_ID, groupId: GROUP_ID })).resolves.toEqual({
      userId: USER_ID,
      id: GROUP_ID,
      name: 'Quarantine',
      type: 'DIRECT',
    });
    expect(sent()).toMatchObject({ method: 'POST', url: GROUPS_URL, maxRedirects: 0 });
    expect(sent().data).toEqual({ id: GROUP_ID });
  });

  it('falls back to the requested group id when PingOne returns no body', async () => {
    request.mockResolvedValueOnce(ok('', 201));
    await expect(run('addUserToGroup', { userId: USER_ID, groupId: GROUP_ID })).resolves.toEqual({
      userId: USER_ID,
      id: GROUP_ID,
      name: null,
      type: null,
    });
  });

  it('returns PingOne refusal for a group of another population unchanged', async () => {
    request.mockRejectedValueOnce(
      httpError(400, vendorError('CONSTRAINT_VIOLATION', 'Group is in another population.'))
    );
    await expect(run('addUserToGroup', { userId: USER_ID, groupId: GROUP_ID })).rejects.toThrow(
      'PingOne rejected the request (400): CONSTRAINT_VIOLATION Group is in another population.'
    );
  });

  it('returns PingOne answer unchanged when the user is already a direct member', async () => {
    request
      .mockResolvedValueOnce(ok({ id: GROUP_ID, name: 'Quarantine', type: 'DIRECT' }, 201))
      .mockRejectedValueOnce(
        httpError(400, vendorError('UNIQUENESS_VIOLATION', 'User is already a member.'))
      );
    await run('addUserToGroup', { userId: USER_ID, groupId: GROUP_ID });
    const error = await run('addUserToGroup', { userId: USER_ID, groupId: GROUP_ID }).catch(
      (e) => e
    );
    expect(request).toHaveBeenCalledTimes(2);
    expect(error.message).toBe(
      'PingOne rejected the request (400): UNIQUENESS_VIOLATION User is already a member.'
    );
    expect(error.response.status).toBe(400);
  });

  it('explains a 401 ACCESS_FAILED as a membership rule', async () => {
    request.mockRejectedValueOnce(httpError(401, vendorError('ACCESS_FAILED', 'Not allowed.')));
    await expect(run('addUserToGroup', { userId: USER_ID, groupId: GROUP_ID })).rejects.toThrow(
      'does not allow this membership change for the acting identity'
    );
  });
});

describe('removeUserFromGroup', () => {
  it('deletes the direct membership and reports it removed', async () => {
    request.mockResolvedValueOnce(ok('', 204));
    await expect(
      run('removeUserFromGroup', { userId: USER_ID, groupId: GROUP_ID })
    ).resolves.toEqual({ userId: USER_ID, groupId: GROUP_ID, removed: true });
    expect(sent()).toMatchObject({ method: 'DELETE', url: `${GROUPS_URL}/${GROUP_ID}` });
  });

  it('returns PingOne answer for a user who is not a direct member unchanged', async () => {
    request.mockRejectedValueOnce(httpError(404, vendorError('NOT_FOUND', 'No membership.')));
    await expect(
      run('removeUserFromGroup', { userId: USER_ID, groupId: GROUP_ID })
    ).rejects.toThrow(`PingOne could not find user ${USER_ID} or group ${GROUP_ID} in environment`);
  });
});

describe('listMfaDevices', () => {
  const device = {
    _links: {},
    id: DEVICE_ID,
    type: 'SMS',
    status: 'ACTIVE',
    block: { status: 'BLOCKED' },
    lock: { status: 'UNLOCKED' },
    nickname: 'Work phone',
    phone: '+15555550100',
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-02T00:00:00.000Z',
    secret: 'never-listed',
  };

  it('always asks for remembered browsers and maps each device', async () => {
    request.mockResolvedValueOnce(
      ok({
        _embedded: {
          devices: [device],
          accessingDevices: [{ _links: {}, id: 'b1', type: 'BROWSER' }],
        },
        count: 1,
        size: 1,
      })
    );
    await expect(run('listMfaDevices', { userId: USER_ID, limit: 5 })).resolves.toEqual({
      userId: USER_ID,
      next: null,
      count: 1,
      size: 1,
      devices: [
        {
          id: DEVICE_ID,
          type: 'SMS',
          status: 'ACTIVE',
          block: { status: 'BLOCKED' },
          lock: { status: 'UNLOCKED' },
          nickname: 'Work phone',
          displayName: null,
          phone: '+15555550100',
          email: null,
          createdAt: '2026-11-01T00:00:00.000Z',
          updatedAt: '2026-11-02T00:00:00.000Z',
        },
      ],
      accessingDevices: [{ id: 'b1', type: 'BROWSER' }],
    });
    expect(sent()).toMatchObject({
      method: 'GET',
      url: DEVICES_URL,
      params: { expand: 'accessingDevices', limit: 5 },
    });
  });

  it('reads remembered browsers from a top-level accessingDevices list too', async () => {
    request.mockResolvedValueOnce(
      ok({ _embedded: { devices: [] }, accessingDevices: [{ id: 'b2', type: 'BROWSER' }] })
    );
    await expect(run('listMfaDevices', { userId: USER_ID })).resolves.toMatchObject({
      accessingDevices: [{ id: 'b2', type: 'BROWSER' }],
    });
  });

  it('refuses a nextLink to another collection and sends no request', async () => {
    await expect(
      run('listMfaDevices', { userId: USER_ID, nextLink: `${GROUPS_URL}?cursor=x` })
    ).rejects.toThrow(/nextLink must point to/);
    expect(request).not.toHaveBeenCalled();
  });

  it('returns PingOne refusal of a page size unchanged', async () => {
    request.mockRejectedValueOnce(
      httpError(400, vendorError('INVALID_PARAMETER', 'limit must be between 1 and 1000'))
    );
    await expect(run('listMfaDevices', { userId: USER_ID, limit: 5000 })).rejects.toThrow(
      'INVALID_PARAMETER limit must be between 1 and 1000'
    );
  });
});

describe('deleteMfaDevice', () => {
  it('deletes the device and reports it deleted', async () => {
    request.mockResolvedValueOnce(ok('', 204));
    await expect(run('deleteMfaDevice', { userId: USER_ID, deviceId: DEVICE_ID })).resolves.toEqual(
      { userId: USER_ID, deviceId: DEVICE_ID, deleted: true }
    );
    expect(request).toHaveBeenCalledTimes(1);
    expect(sent()).toMatchObject({ method: 'DELETE', url: `${DEVICES_URL}/${DEVICE_ID}` });
  });

  it('returns PingOne answer for a device that is already gone', async () => {
    request.mockRejectedValueOnce(
      httpError(404, vendorError('NOT_FOUND', 'Unable to find device.'))
    );
    await expect(run('deleteMfaDevice', { userId: USER_ID, deviceId: DEVICE_ID })).rejects.toThrow(
      `could not find user ${USER_ID} or device ${DEVICE_ID}`
    );
  });

  it('names mfa:delete:device on a 403', async () => {
    request.mockRejectedValueOnce(httpError(403, vendorError('ACCESS_FAILED', 'No access.')));
    await expect(run('deleteMfaDevice', { userId: USER_ID, deviceId: DEVICE_ID })).rejects.toThrow(
      'needs mfa:delete:device'
    );
  });
});
