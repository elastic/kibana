/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import axios from 'axios';
import type { AuthTypeDef } from '../../connector_spec';
import { getSchemaForAuthType } from '../../lib/get_schema_for_auth_type';
import { Keycloak } from './keycloak';
import {
  answer,
  BRIEF_USER,
  CREDENTIAL,
  CREDENTIAL_ID,
  EVENT,
  GROUP,
  httpError,
  KEYCLOAK_URL,
  mockCtx,
  NO_CONTENT,
  REALM_URL,
  SESSION,
  SESSION_ID,
  USER,
  USER_ID,
} from './test_helpers';

/** Runs an action the way the framework does: input through the schema, then the handler. */
const run = async (name: string, request: jest.Mock, input: unknown) => {
  const action = Keycloak.actions[name];
  return action.handler(mockCtx(request), action.input.parse(input));
};

/** The method, the final address and the body of each request. */
const sent = (request: jest.Mock) =>
  request.mock.calls.map(([config]) => [config.method, axios.getUri(config), config.data]);

const USER_URL = `${REALM_URL}/users/${USER_ID}`;
const user = { userId: USER_ID };

describe('Keycloak', () => {
  it('lets agents read and keeps every change for workflows', () => {
    const rows = Object.entries(Keycloak.actions).map(([name, action]) => [
      name,
      action.isTool,
      action.scope,
    ]);
    expect(rows).toEqual([
      ['listUsers', true, 'read'],
      ['getUser', true, 'read'],
      ['getUserGroups', true, 'read'],
      ['listUserSessions', true, 'read'],
      ['listUserCredentials', true, 'read'],
      ['searchEvents', true, 'read'],
      ['disableUser', false, 'destroy'],
      ['enableUser', false, 'destroy'],
      ['revokeUserSessions', false, 'destroy'],
      ['revokeSession', false, 'destroy'],
      ['deleteUserCredential', false, 'destroy'],
      ['setRequiredActions', false, 'destroy'],
    ]);
    expect(Keycloak.metadata).toMatchObject({
      id: '.keycloak',
      minimumLicense: 'enterprise',
      isTechnicalPreview: true,
      supportedFeatureIds: ['agentBuilder', 'workflows'],
    });
  });

  describe('configuration', () => {
    const urlMessages = (url: string) =>
      Keycloak.schema
        ?.safeParse({ url, realm: 'kbn-test' })
        .error?.issues.map(({ message }) => message) ?? [];

    it.each([
      'https://keycloak.example.com',
      'https://keycloak.example.com:8443/auth/',
      'https://example.com/administration',
    ])('accepts the address %s', (url) => {
      expect(urlMessages(url)).toEqual([]);
    });

    it.each([
      ['http://keycloak.example.com', 'Use an https:// URL.'],
      ['keycloak.example.com', 'Use an https:// URL.'],
      [
        'https://admin:secret@keycloak.example.com',
        'Leave out credentials, query parameters and fragments.',
      ],
      [
        'https://keycloak.example.com/?a=1',
        'Leave out credentials, query parameters and fragments.',
      ],
      ['https://keycloak.example.com/#/', 'Leave out credentials, query parameters and fragments.'],
      [
        'https://keycloak.example.com/realms/kbn-test',
        'Give the address of the server, without /realms or /admin.',
      ],
      [
        'https://keycloak.example.com/auth/admin/',
        'Give the address of the server, without /realms or /admin.',
      ],
    ])('refuses the address %s', (url, message) => {
      expect(urlMessages(url)).toEqual([message]);
    });

    it('checks the address against the allowed hosts', () => {
      expect(Keycloak.validateUrls).toEqual({ fields: ['url'] });
    });

    it.each([
      ['Test Realm é', true],
      ['a'.repeat(255), true],
      ['a'.repeat(256), false],
      ['', false],
      ['.', false],
      ['..', false],
    ])('checks the realm %s', (realm, valid) => {
      expect(Keycloak.schema?.safeParse({ url: KEYCLOAK_URL, realm }).success).toBe(valid);
    });
  });

  describe('authentication', () => {
    const [authType] = Keycloak.auth?.types as AuthTypeDef[];
    const { schema } = getSchemaForAuthType(authType);
    const secrets = {
      authType: 'oauth_client_credentials',
      tokenUrl: `${KEYCLOAK_URL}/realms/kbn-test/protocol/openid-connect/token`,
      clientId: 'kbn-svc',
      clientSecret: 'secret',
    };

    it('sends the client secret in the body and hides the scope', () => {
      expect(authType).toMatchObject({
        type: 'oauth_client_credentials',
        defaults: { tokenEndpointAuthMethod: 'client_secret_post' },
        overrides: { meta: { scope: { hidden: true } } },
      });
    });

    it.each([
      secrets.tokenUrl,
      `${KEYCLOAK_URL}/auth/realms/Test%20Realm%20%C3%A9/protocol/openid-connect/token`,
    ])('accepts the token URL %s', (tokenUrl) => {
      expect(schema.safeParse({ ...secrets, tokenUrl }).success).toBe(true);
    });

    it.each([
      'http://keycloak.example.com/realms/kbn-test/protocol/openid-connect/token',
      'https://a:b@keycloak.example.com/realms/kbn-test/protocol/openid-connect/token',
      `${secrets.tokenUrl}?a=1`,
      `${secrets.tokenUrl}/`,
      `${KEYCLOAK_URL}/realms/protocol/openid-connect/token`,
      KEYCLOAK_URL,
      'keycloak',
    ])('refuses the token URL %s', (tokenUrl) => {
      expect(schema.safeParse({ ...secrets, tokenUrl }).success).toBe(false);
    });
  });

  describe('reads', () => {
    it.each([
      [
        'listUsers',
        { username: 'alice' },
        '/users?username=alice&exact=true&max=20&briefRepresentation=true',
        [BRIEF_USER],
        { users: [BRIEF_USER] },
      ],
      [
        'listUsers',
        { email: 'zoe+test@example.com', offset: 1, limit: 1 },
        '/users?email=zoe%2Btest%40example.com&exact=true&first=1&max=1&briefRepresentation=true',
        [],
        { users: [] },
      ],
      [
        'listUsers',
        { search: '*lic*' },
        '/users?search=*lic*&max=20&briefRepresentation=true',
        [BRIEF_USER],
        { users: [BRIEF_USER] },
      ],
      ['getUser', user, `/users/${USER_ID}`, USER, USER],
      [
        'getUserGroups',
        { ...user, offset: 100 },
        `/users/${USER_ID}/groups?first=100&max=100`,
        [GROUP],
        { groups: [GROUP] },
      ],
      ['listUserSessions', user, `/users/${USER_ID}/sessions`, [SESSION], { sessions: [SESSION] }],
      [
        'listUserCredentials',
        user,
        `/users/${USER_ID}/credentials`,
        [CREDENTIAL],
        { credentials: [CREDENTIAL] },
      ],
      ['searchEvents', {}, '/events?max=50', [EVENT], { events: [EVENT] }],
      [
        'searchEvents',
        {
          ...user,
          clientId: 'demo-app',
          ipAddress: '172.22.0.1',
          types: ['LOGIN', 'LOGIN_ERROR'],
          dateFrom: '2026-12-27T20:45:43.864Z',
          dateTo: '2026-12-27T21:46:43.864+01:00',
          offset: 1,
          limit: 2,
        },
        `/events?user=${USER_ID}&client=demo-app&ipAddress=172.22.0.1&type=LOGIN&type=LOGIN_ERROR&dateFrom=1798404343864&dateTo=1798404403864&first=1&max=2`,
        [EVENT],
        { events: [EVENT] },
      ],
    ])('%s with %j', async (action, input, path, data, result) => {
      const request = jest.fn().mockResolvedValue(answer(data));
      await expect(run(action, request, input)).resolves.toEqual(result);
      expect(sent(request)).toEqual([['GET', `${REALM_URL}${path}`, undefined]]);
    });
  });

  describe('changes', () => {
    it.each([
      [
        'disableUser',
        user,
        ['PUT', USER_URL, { enabled: false }],
        { userId: USER_ID, enabled: false },
      ],
      [
        'enableUser',
        user,
        ['PUT', USER_URL, { enabled: true }],
        { userId: USER_ID, enabled: true },
      ],
      [
        'revokeUserSessions',
        user,
        ['POST', `${USER_URL}/logout`, undefined],
        { userId: USER_ID, sessionsRevoked: true },
      ],
      [
        'revokeSession',
        { sessionId: SESSION_ID },
        ['DELETE', `${REALM_URL}/sessions/${SESSION_ID}`, undefined],
        { sessionId: SESSION_ID, revoked: true },
      ],
      [
        'deleteUserCredential',
        { ...user, credentialId: CREDENTIAL_ID },
        ['DELETE', `${USER_URL}/credentials/${CREDENTIAL_ID}`, undefined],
        { userId: USER_ID, credentialId: CREDENTIAL_ID, deleted: true },
      ],
      [
        'setRequiredActions',
        { ...user, requiredActions: ['UPDATE_PASSWORD'] },
        ['PUT', USER_URL, { requiredActions: ['UPDATE_PASSWORD'] }],
        { userId: USER_ID, requiredActions: ['UPDATE_PASSWORD'] },
      ],
      [
        'setRequiredActions',
        { ...user, requiredActions: [] },
        ['PUT', USER_URL, { requiredActions: [] }],
        { userId: USER_ID, requiredActions: [] },
      ],
    ])('%s with %j', async (action, input, call, result) => {
      const request = jest.fn().mockResolvedValue(NO_CONTENT);
      await expect(run(action, request, input)).resolves.toEqual(result);
      expect(sent(request)).toEqual([call]);
    });
  });

  it.each([
    ['getUser', { userId: 'a/b?c' }, `${REALM_URL}/users/a%2Fb%3Fc`],
    ['getUserGroups', { userId: 'a/b?c' }, `${REALM_URL}/users/a%2Fb%3Fc/groups?max=100`],
    ['revokeSession', { sessionId: 'a/b?c' }, `${REALM_URL}/sessions/a%2Fb%3Fc`],
    [
      'deleteUserCredential',
      { userId: 'a/b', credentialId: 'c/d' },
      `${REALM_URL}/users/a%2Fb/credentials/c%2Fd`,
    ],
  ])('keeps each ID of %s in one path segment', async (action, input, url) => {
    const request = jest.fn().mockResolvedValue(answer([]));
    await run(action, request, input);
    expect(sent(request)[0][1]).toBe(url);
  });

  it('fails when Keycloak refuses to disable a user with an incomplete profile', async () => {
    const request = jest.fn().mockRejectedValue(
      httpError(400, {
        field: 'department',
        errorMessage: 'error-user-attribute-required',
        params: ['department'],
      })
    );
    await expect(run('disableUser', request, user)).rejects.toThrow(
      'Request failed with status code 400: department: error-user-attribute-required'
    );
  });

  describe('connection test', () => {
    it('reads one user of the realm', async () => {
      const request = jest.fn().mockResolvedValue(answer([BRIEF_USER]));
      await expect(Keycloak.test?.handler(mockCtx(request))).resolves.toEqual({
        message: 'Connected to Keycloak realm kbn-test',
      });
      expect(sent(request)).toEqual([
        ['GET', `${REALM_URL}/users?max=1&briefRepresentation=true`, undefined],
      ]);
      expect(Keycloak.test?.enabled).toBe(true);
    });

    it('fails when the client has no role', async () => {
      const request = jest.fn().mockRejectedValue(httpError(403, { error: 'HTTP 403 Forbidden' }));
      await expect(Keycloak.test?.handler(mockCtx(request))).rejects.toThrow(
        'Request failed with status code 403: HTTP 403 Forbidden'
      );
    });
  });
});
