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
  ok,
  request,
  resetMocksAroundEachTest,
  run,
  USER_API,
  USER_ID,
} from './test_helpers';

resetMocksAroundEachTest();

interface Expected {
  method: string;
  url: string;
  contentType?: string;
  data?: unknown;
  params?: unknown;
}

const SESSION_ID = 'aa11bb22-cc33-4d44-8e55-ff6677889900';
const JSON_BODY = undefined;

// Every request each action sends, in order: method, URL, query, media type and body, as documented
// on the PingOne operation pages.
const CONTRACT: Array<[string, Record<string, unknown>, unknown[], Expected[]]> = [
  // B-getUser-1
  [
    'getUser',
    { email: 'alice@example.com' },
    [{ _embedded: { users: [{ id: USER_ID }] } }, { id: USER_ID }, { status: 'OK' }],
    [
      {
        method: 'GET',
        url: `${API}/users`,
        params: { filter: 'email eq "alice@example.com"', limit: 2 },
      },
      { method: 'GET', url: USER_API },
      { method: 'GET', url: `${USER_API}/password` },
    ],
  ],
  // B-disableUser-1
  [
    'disableUser',
    { userId: USER_ID },
    [{ enabled: false }],
    [{ method: 'PUT', url: `${USER_API}/enabled`, data: { enabled: false } }],
  ],
  // B-enableUser-1
  [
    'enableUser',
    { userId: USER_ID },
    [{ enabled: true }],
    [{ method: 'PUT', url: `${USER_API}/enabled`, data: { enabled: true } }],
  ],
  // B-listUserSessions-1
  [
    'listUserSessions',
    { userId: USER_ID },
    [{ _embedded: { sessions: [] } }],
    [{ method: 'GET', url: `${USER_API}/sessions` }],
  ],
  // B-revokeUserSessions-1
  [
    'revokeUserSessions',
    { userId: USER_ID },
    [{ _embedded: { sessions: [{ id: SESSION_ID }] } }, ''],
    [
      { method: 'GET', url: `${USER_API}/sessions` },
      { method: 'DELETE', url: `${USER_API}/sessions/${SESSION_ID}` },
    ],
  ],
  // B-forcePasswordChange-1
  [
    'forcePasswordChange',
    { userId: USER_ID },
    [{ status: 'MUST_CHANGE_PASSWORD' }],
    [
      {
        method: 'POST',
        url: `${USER_API}/password`,
        contentType: 'application/vnd.pingidentity.password.forceChange',
      },
    ],
  ],
  // B-unlockUser-1
  [
    'unlockUser',
    { userId: USER_ID },
    [{ status: 'OK' }, { account: { status: 'OK' } }],
    [
      {
        method: 'POST',
        url: `${USER_API}/password`,
        contentType: 'application/vnd.pingidentity.password.unlock',
      },
      {
        method: 'POST',
        url: USER_API,
        contentType: 'application/vnd.pingidentity.account.unlock+json',
      },
    ],
  ],
  // B-getUserGroups-1
  [
    'getUserGroups',
    { userId: USER_ID, limit: 10 },
    [{ _embedded: { groupMemberships: [] } }],
    [{ method: 'GET', url: `${USER_API}/memberOfGroups`, params: { expand: 'group', limit: 10 } }],
  ],
  // B-addUserToGroup-1
  [
    'addUserToGroup',
    { userId: USER_ID, groupId: GROUP_ID },
    [{ id: GROUP_ID }],
    [{ method: 'POST', url: `${USER_API}/memberOfGroups`, data: { id: GROUP_ID } }],
  ],
  // B-removeUserFromGroup-1
  [
    'removeUserFromGroup',
    { userId: USER_ID, groupId: GROUP_ID },
    [''],
    [{ method: 'DELETE', url: `${USER_API}/memberOfGroups/${GROUP_ID}` }],
  ],
  // B-listMfaDevices-1
  [
    'listMfaDevices',
    { userId: USER_ID },
    [{ _embedded: { devices: [] } }],
    [{ method: 'GET', url: `${USER_API}/devices`, params: { expand: 'accessingDevices' } }],
  ],
  // B-deleteMfaDevice-1
  [
    'deleteMfaDevice',
    { userId: USER_ID, deviceId: DEVICE_ID },
    [''],
    [{ method: 'DELETE', url: `${USER_API}/devices/${DEVICE_ID}` }],
  ],
  // B-searchAuditActivities-1
  [
    'searchAuditActivities',
    {
      startTime: '2026-11-01T00:00:00Z',
      endTime: '2026-11-02T00:00:00Z',
      actionType: 'USER.ACCESS_ALLOWED',
    },
    [{ _embedded: { activities: [] } }],
    [
      {
        method: 'POST',
        url: `${API}/activities`,
        data: {
          filter:
            'recordedAt ge "2026-11-01T00:00:00.000Z" and recordedAt lt "2026-11-02T00:00:00.000Z" and action.type eq "USER.ACCESS_ALLOWED"',
        },
      },
    ],
  ],
];

describe('request contract', () => {
  it.each(CONTRACT)(
    '%s sends exactly the documented requests',
    async (action, input, responses, expected) => {
      for (const data of responses) request.mockResolvedValueOnce(ok(data));
      await run(action, input);
      expect(request).toHaveBeenCalledTimes(expected.length);
      expected.forEach((want, index) => {
        const got = request.mock.calls[index][0];
        expect(got.method).toBe(want.method);
        expect(got.url).toBe(want.url);
        expect(got.maxRedirects).toBe(0);
        expect(got.data).toEqual(want.data ?? JSON_BODY);
        expect(got.headers?.['Content-Type']).toBe(want.contentType);
        if (want.params) expect(got.params).toEqual(want.params);
      });
    }
  );
});
