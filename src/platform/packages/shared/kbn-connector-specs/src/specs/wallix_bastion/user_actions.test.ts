/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { API_URL, HEADERS, NOT_THE_API, PORTAL_PAGE, responding, run } from './test_helpers';
import { userActions } from './user_actions';

const USER = {
  user_name: 'jdoe',
  display_name: 'Jane Doe',
  email: 'jdoe@example.com',
  profile: 'user',
  groups: ['linux-admins'],
  user_auths: ['local_password'],
  ip_source: '',
  is_disabled: false,
  is_locked: false,
  expiration_date: '',
};
const USER_FIELDS = Object.keys(USER).join();

describe('listUsers', () => {
  it('lists users with a fixed list of fields, none of them a secret', async () => {
    const request = responding(200, [USER]);
    await expect(run(userActions.listUsers, request, {})).resolves.toEqual({ users: [USER] });
    expect(request.mock.calls).toEqual([
      [
        {
          method: 'GET',
          url: `${API_URL}/users`,
          headers: HEADERS,
          params: { fields: USER_FIELDS, sort: 'user_name', limit: 50, offset: 0 },
        },
      ],
    ]);
  });

  it('sends the filters and the page', async () => {
    const request = responding(200, []);
    await run(userActions.listUsers, request, {
      username: 'jdoe',
      email: 'jdoe@example.com',
      limit: 5,
      offset: 5,
    });
    expect(request.mock.calls[0][0].params).toEqual({
      q: 'user_name=jdoe && email=jdoe@example.com',
      fields: USER_FIELDS,
      sort: 'user_name',
      limit: 5,
      offset: 5,
    });
  });
});

describe('getUser', () => {
  it('returns the user, with the same fields', async () => {
    const request = responding(200, USER);
    await expect(run(userActions.getUser, request, { username: 'jdoe' })).resolves.toEqual(USER);
    expect(request.mock.calls).toEqual([
      [
        {
          method: 'GET',
          url: `${API_URL}/users/jdoe`,
          headers: HEADERS,
          params: { fields: USER_FIELDS },
        },
      ],
    ]);
  });
});

describe('listUserSessionRights', () => {
  it('lists the targets of the user', async () => {
    const right = {
      type: 'device_account',
      account: 'root',
      domain: 'local',
      device: 'srv-paris',
      device_host: '198.51.100.20',
      application: null,
      service: 'SSH',
      service_protocol: 'SSH',
      authorization: 'linux-admins:linux-servers',
      authorization_approval: true,
    };
    const request = responding(200, [right]);
    await expect(
      run(userActions.listUserSessionRights, request, { username: 'jdoe' })
    ).resolves.toEqual({ sessionRights: [right] });
    expect(request.mock.calls).toEqual([
      [
        {
          method: 'GET',
          url: `${API_URL}/sessionrights/jdoe`,
          headers: HEADERS,
          params: { fields: Object.keys(right).join() },
        },
      ],
    ]);
  });
});

describe('listAuthentications', () => {
  it('lists the sign-ins, newest first', async () => {
    const authentication = {
      id: '19411a3a1b5a4d0d525400b5c5a7',
      username: 'jdoe',
      source_ip: '192.0.2.10',
      login: '2026-12-29 08:10:02',
      result: true,
    };
    const request = responding(200, [authentication]);
    await expect(
      run(userActions.listAuthentications, request, {
        username: 'jdoe',
        sourceIp: '192.0.2.10',
        fromDate: '2026-12-28',
      })
    ).resolves.toEqual({ authentications: [authentication] });
    expect(request.mock.calls).toEqual([
      [
        {
          method: 'GET',
          url: `${API_URL}/authentications`,
          headers: HEADERS,
          params: {
            q: 'username=jdoe && source_ip=192.0.2.10',
            date_field: 'login',
            from_date: '2026-12-28',
            sort: '-login,id',
            limit: 50,
            offset: 0,
          },
        },
      ],
    ]);
  });
});

describe('disableUser and enableUser', () => {
  it.each([
    ['disableUser', true, 200, {}],
    ['disableUser', true, 204, ''],
    ['enableUser', false, 200, {}],
    ['enableUser', false, 204, ''],
  ])('%s sends is_disabled %s alone, and accepts a %s', async (name, isDisabled, status, body) => {
    const request = responding(status, body);
    await expect(run(userActions[name], request, { username: 'jdoe' })).resolves.toEqual({
      username: 'jdoe',
      isDisabled,
    });
    // No other field is sent, so that no other setting is written.
    expect(request.mock.calls).toEqual([
      [
        {
          method: 'PUT',
          url: `${API_URL}/users/jdoe`,
          headers: HEADERS,
          data: { is_disabled: isDisabled },
          maxRedirects: 0,
        },
      ],
    ]);
  });
});

describe('the name of a user in the path', () => {
  it.each([
    ['getUser', '/users/'],
    ['listUserSessionRights', '/sessionrights/'],
    ['disableUser', '/users/'],
    ['enableUser', '/users/'],
  ])('is encoded by %s, so that the request reaches this user only', async (name, path) => {
    const request = responding(200, {});
    await run(userActions[name], request, { username: 'j#d?o/e@corp fr' });
    expect(request.mock.calls[0][0].url).toBe(`${API_URL}${path}j%23d%3Fo%2Fe%40corp%20fr`);
  });
});

describe('a portal that responds in place of the Bastion', () => {
  it.each([
    ['listUsers', {}],
    ['getUser', { username: 'jdoe' }],
    ['listUserSessionRights', { username: 'jdoe' }],
    ['listAuthentications', {}],
    ['disableUser', { username: 'jdoe' }],
    ['enableUser', { username: 'jdoe' }],
  ])('makes %s fail', async (name, input) => {
    await expect(run(userActions[name], responding(200, PORTAL_PAGE), input)).rejects.toThrow(
      NOT_THE_API
    );
  });
});
