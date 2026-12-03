/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { GraphRequestError, callGraph } from './graph_client';
import { appActions } from './app_actions';
import { groupActions } from './group_actions';
import { MicrosoftEntraId } from './microsoft_entra_id';
import { riskActions } from './risk_actions';
import { ListRiskyUsersInputSchema, RequestInputSchema } from './types';
import { userActions } from './user_actions';

const USER_ID = '6e7b768e-07e2-4810-8459-485f84f8f204';
const GROUP_ID = '02bd9fd6-8f93-4758-87c3-1fb73740a315';

const makeContext = (cloud = 'global', extraConfig: Record<string, unknown> = {}) => {
  const request = jest.fn();
  const ctx = {
    client: { request },
    config: { cloud, ...extraConfig },
    secrets: { authType: 'oauth_client_credentials' },
    log: { debug: jest.fn(), error: jest.fn() },
  } as unknown as ActionContext;
  return { ctx, request };
};

const graphError = (status: number, message: string) =>
  Object.assign(new Error(`status ${status}`), {
    response: { status, data: { error: { code: 'Code', message } }, headers: {} },
  });

describe('Microsoft Entra ID product edge cases', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('sends the eventual-consistency header with $count and $search on users and groups, and when following a next page', async () => {
    const { ctx, request } = makeContext();
    request.mockResolvedValue({ data: { value: [], '@odata.count': 0 } });

    await userActions.listUsers.handler(ctx, {
      search: '"displayName:Adele"',
      advancedQuery: true,
    });
    await groupActions.listGroups.handler(ctx, {
      filter: "displayName eq 'x'",
      advancedQuery: true,
    });
    await userActions.listUsers.handler(ctx, {
      advancedQuery: true,
      nextLink: 'https://graph.microsoft.com/v1.0/users?$skiptoken=abc',
    });

    for (const call of request.mock.calls) {
      expect(call[0].headers).toEqual({ ConsistencyLevel: 'eventual' });
    }
    expect(request.mock.calls[0][0].url).toContain('$count=true');
    expect(request.mock.calls[0][0].url).toContain('$search=');
  });

  it('sends no eventual-consistency header for a plain filter', async () => {
    const { ctx, request } = makeContext();
    request.mockResolvedValue({ data: { value: [] } });
    await userActions.listUsers.handler(ctx, { filter: "department eq 'Retail'" });
    expect(request.mock.calls[0][0].headers).toBeUndefined();
  });

  it.each([
    ['listUsers', 'users', '$search=%22displayName%3aTest%22&$top=1&$skiptoken=m~A'],
    ['listUsers', 'users', '$filter=startswith(displayName%2c%27T%27)&$count=true&$skiptoken=m~A'],
    ['listGroups', 'groups', '$search=%22displayName%3ademo%22&$top=2&$skiptoken=m~A'],
    ['listGroups', 'groups', '$filter=x&$count=true&$skiptoken=m~A'],
  ] as const)(
    '%s keeps the eventual-consistency header for an advanced-query nextLink passed alone',
    async (action, collection, query) => {
      const { ctx, request } = makeContext();
      request.mockResolvedValue({ data: { value: [] } });
      const nextLink = `https://graph.microsoft.com/v1.0/${collection}?${query}`;
      const handler =
        action === 'listUsers' ? userActions.listUsers.handler : groupActions.listGroups.handler;
      await handler(ctx, { nextLink });
      expect(request).toHaveBeenCalledTimes(1);
      expect(request.mock.calls[0][0].url).toBe(nextLink);
      expect(request.mock.calls[0][0].headers).toEqual({ ConsistencyLevel: 'eventual' });
    }
  );

  it('sends no eventual-consistency header for a plain nextLink passed alone', async () => {
    const { ctx, request } = makeContext();
    request.mockResolvedValue({ data: { value: [] } });
    await userActions.listUsers.handler(ctx, {
      nextLink:
        'https://graph.microsoft.com/v1.0/users?$filter=startswith(displayName%2c%27T%27)&$top=1&$skiptoken=m~A',
    });
    await groupActions.listGroups.handler(ctx, {
      nextLink: 'https://graph.microsoft.com/v1.0/groups?$top=2&$skiptoken=m~A',
    });
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[0][0].headers).toBeUndefined();
    expect(request.mock.calls[1][0].headers).toBeUndefined();
  });

  it('removes a member only through the /$ref route, never the member object', async () => {
    const { ctx, request } = makeContext();
    request.mockResolvedValue({ status: 204, data: '' });

    await groupActions.removeUserFromGroup.handler(ctx, { groupId: GROUP_ID, userId: USER_ID });

    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0]).toMatchObject({
      method: 'DELETE',
      url: `https://graph.microsoft.com/v1.0/groups/${GROUP_ID}/members/${USER_ID}/$ref`,
    });
  });

  it("sends every request to the Graph host of the chosen national cloud and surfaces Graph's own error", async () => {
    const { ctx, request } = makeContext('usGovL4');
    request.mockResolvedValueOnce({ data: { id: USER_ID } });
    await userActions.getUser.handler(ctx, { userId: USER_ID });
    expect(request.mock.calls[0][0].url.startsWith('https://graph.microsoft.us/v1.0/users/')).toBe(
      true
    );

    request.mockRejectedValueOnce(
      graphError(400, 'This operation is not available in this national cloud.')
    );
    await expect(
      userActions.resetUserPassword.handler(ctx, {
        userId: USER_ID,
      })
    ).rejects.toThrow('not available in this national cloud');
  });

  it('reports the revocation as requested and says in its description that it takes a few minutes', async () => {
    const { ctx, request } = makeContext();
    request.mockResolvedValue({ data: { value: true } });

    const result = await userActions.revokeSignInSessions.handler(ctx, { userId: USER_ID });

    expect(result).toEqual({ status: 'requested', userId: USER_ID, value: true });
    expect(userActions.revokeSignInSessions.description).toMatch(/few minutes/);
  });
  it('leaves token refresh to the auth framework: both auth types are OAuth client credentials and an action sets no Authorization header itself', async () => {
    const authTypes = (MicrosoftEntraId.auth?.types ?? []).map((t) =>
      typeof t === 'string' ? t : t.type
    );
    expect(authTypes).toEqual([
      'oauth_client_credentials',
      'oauth_client_credentials_private_key_jwt',
    ]);

    const { ctx, request } = makeContext();
    request.mockResolvedValue({ data: { id: USER_ID } });
    await userActions.getUser.handler(ctx, { userId: USER_ID });
    const config = request.mock.calls[0][0];
    expect(Object.keys(config.headers ?? {}).map((h) => h.toLowerCase())).not.toContain(
      'authorization'
    );
  });
  it('sends a raw request to v1.0 by default and to beta only when useBeta is true', async () => {
    const stable = makeContext();
    stable.request.mockResolvedValue({ status: 200, data: {} });
    await appActions.request.handler(stable.ctx, { method: 'GET', path: '/users' });
    expect(stable.request.mock.calls[0][0].url).toBe('https://graph.microsoft.com/v1.0/users');

    const beta = makeContext('global', { useBeta: 'true' });
    beta.request.mockResolvedValue({ status: 200, data: {} });
    await appActions.request.handler(beta.ctx, { method: 'GET', path: '/users' });
    expect(beta.request.mock.calls[0][0].url).toBe('https://graph.microsoft.com/beta/users');
  });

  describe('shared HTTP client policy', () => {
    const failure = (status: number, headers: Record<string, string> = {}) =>
      Object.assign(new Error(`status ${status}`), {
        response: { status, data: { error: { code: 'Code', message: 'm' } }, headers },
      });

    it.each([400, 401, 403, 404, 409, 429, 500, 503, 504])(
      'sends one request on a %s, without retry, and keeps the response on the error',
      async (status) => {
        const { ctx, request } = makeContext();
        request.mockRejectedValue(failure(status, { 'retry-after': '7' }));
        const error = await callGraph(ctx, 'listUsers', { method: 'GET', url: 'u' }).catch(
          (e) => e
        );
        expect(request).toHaveBeenCalledTimes(1);
        expect(error).toBeInstanceOf(GraphRequestError);
        expect(error.status).toBe(status);
        expect(error.response).toMatchObject({ status, headers: { 'retry-after': '7' } });
      }
    );

    it('sends the request config as given, with no timeout of its own', async () => {
      const { ctx, request } = makeContext();
      request.mockResolvedValue({ status: 200, data: {} });
      await callGraph(ctx, 'listUsers', { method: 'GET', url: 'u' });
      expect(request).toHaveBeenCalledWith({ method: 'GET', url: 'u', maxRedirects: 0 });
    });

    it('does not follow a redirect: a 302 fails the action', async () => {
      const { ctx, request } = makeContext();
      request.mockRejectedValue(
        Object.assign(new Error('status 302'), {
          response: { status: 302, data: '', headers: { location: 'https://evil.example/x' } },
        })
      );
      await expect(
        callGraph(ctx, 'getUser', { method: 'GET', url: 'https://graph.microsoft.com/v1.0/me' })
      ).rejects.toThrow(/HTTP 302/);
      expect(request).toHaveBeenCalledTimes(1);
      expect(request.mock.calls[0][0].maxRedirects).toBe(0);
    });
  });

  describe('limits and risky-user calls that earlier tests left unchecked', () => {
    it('accepts exactly 30 query entries in a raw request and rejects 31', () => {
      const query = (n: number) =>
        Object.fromEntries(Array.from({ length: n }, (_, i) => [`$p${i}`, 'v']));
      const base = { method: 'GET', path: '/users' };
      expect(RequestInputSchema.safeParse({ ...base, query: query(30) }).success).toBe(true);
      expect(RequestInputSchema.safeParse({ ...base, query: query(31) }).success).toBe(false);
    });

    it('accepts a risky-user page size of 500 and rejects 501', () => {
      expect(ListRiskyUsersInputSchema.safeParse({ top: 500 }).success).toBe(true);
      expect(ListRiskyUsersInputSchema.safeParse({ top: 501 }).success).toBe(false);
    });

    it.each(['confirmCompromisedUser', 'dismissRiskyUser'] as const)(
      '%s sends one POST, with no user lookup before it',
      async (action) => {
        const { ctx, request } = makeContext();
        request.mockResolvedValue({ status: 204 });
        const result = await riskActions[action].handler(ctx, {
          userIds: [USER_ID, USER_ID.toUpperCase()],
        });
        expect(result).toEqual({ status: 'requested', userIds: [USER_ID] });
        expect(request).toHaveBeenCalledTimes(1);
        expect(request.mock.calls[0][0]).toMatchObject({
          method: 'POST',
          data: { userIds: [USER_ID] },
        });
      }
    );

    it.each(['confirmCompromisedUser', 'dismissRiskyUser'] as const)(
      '%s fails with the status of the error Graph returns, after one request',
      async (action) => {
        const { ctx, request } = makeContext();
        request.mockRejectedValue(graphError(503, 'unavailable'));
        await expect(
          riskActions[action].handler(ctx, { userIds: [USER_ID] })
        ).rejects.toMatchObject({
          status: 503,
          response: { status: 503 },
          message: expect.stringContaining('temporarily unavailable'),
        });
        expect(request).toHaveBeenCalledTimes(1);
      }
    );
  });

  describe('ids that go into a URL path', () => {
    const parse = (action: string, input: Record<string, unknown>) =>
      MicrosoftEntraId.actions[action].input.safeParse(input);
    const USER_ID_ACTIONS = [
      'deleteUser',
      'disableUser',
      'revokeSignInSessions',
      'getUserGroups',
      'listUserAppRoleAssignments',
    ];
    const UNSAFE = ['..', '.', ' .. ', '%2e%2e', '%2E', '..%2Fgroups', 'a/b', 'a\\b', '%2f', '%5C'];

    it.each(USER_ID_ACTIONS)(
      '%s refuses a dot segment, a slash and their encoded forms as userId',
      (action) => {
        for (const userId of UNSAFE) {
          const result = parse(action, { userId });
          expect(result.success).toBe(false);
          expect(JSON.stringify(result.error?.issues)).toContain('Must be an id, not a path');
        }
      }
    );

    it('getUser refuses a dot segment and a path as userId, but accepts an email with a slash', () => {
      for (const userId of UNSAFE) {
        expect(parse('getUser', { userId }).success).toBe(false);
      }
      expect(parse('getUser', { userId: 'first/last@contoso.com' }).success).toBe(true);
      expect(parse('deleteUser', { userId: 'first/last@contoso.com' }).success).toBe(false);
    });

    it('deleteAuthMethod refuses a dot segment, a slash and their encoded forms as methodId and userId', () => {
      for (const methodId of UNSAFE) {
        const result = parse('deleteAuthMethod', {
          userId: USER_ID,
          methodType: 'fido2',
          methodId,
        });
        expect(result.success).toBe(false);
        expect(JSON.stringify(result.error?.issues)).toContain('Must be an id, not a path');
      }
      for (const userId of ['..', '.', '%2e%2e']) {
        expect(
          parse('deleteAuthMethod', { userId, methodType: 'fido2', methodId: 'abc' }).success
        ).toBe(false);
      }
    });

    it.each([
      USER_ID,
      'adele.vance@contoso.onmicrosoft.com',
      'first.last_ext-1@contoso.com',
      '$svc@contoso.com',
      "o'brien@contoso.com",
      'jane_fabrikam.com#EXT#@contoso.onmicrosoft.com',
    ])('accepts the user id %s', (userId) => {
      for (const action of USER_ID_ACTIONS) {
        expect(parse(action, { userId }).success).toBe(true);
      }
    });

    it.each([
      '...a',
      'jdoe',
      'not-a-guid-0000',
      '6e7b768e-07e2-4810-8459-485f84f8f20',
      'jdoe@contoso',
      'jdoe@@contoso.com',
      'j doe@contoso.com',
      'users?$filter=x',
    ])('refuses %s: neither a GUID nor a userPrincipalName', (userId) => {
      for (const action of USER_ID_ACTIONS) {
        const result = parse(action, { userId });
        expect(result.success).toBe(false);
        expect(JSON.stringify(result.error?.issues)).toContain(
          'Must be an object id (GUID) or a userPrincipalName'
        );
      }
    });

    it('accepts the method ids Microsoft Graph returns', () => {
      for (const methodId of [USER_ID, '-2_GRUg2-HYz6_1YG4YRAQ2', '_jpuR-TGZgk6aQCLF3BQjA2']) {
        expect(
          parse('deleteAuthMethod', { userId: USER_ID, methodType: 'fido2', methodId }).success
        ).toBe(true);
      }
    });
  });
});
