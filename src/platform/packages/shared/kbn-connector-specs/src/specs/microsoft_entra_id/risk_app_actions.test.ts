/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { appActions } from './app_actions';
import { riskActions } from './risk_actions';
import { isAllowedRawPath } from './graph_client';
import {
  RequestInputSchema,
  RevokeUserAppAssignmentInputSchema,
  RiskyUserIdsInputSchema,
} from './types';

const GRAPH = 'https://graph.microsoft.com/v1.0';
const USER_ID = '6e7b768e-07e2-4810-8459-485f84f8f204';
const APP_ID = '0bdbc3c6-8bc2-4c2c-8a42-0e0d9e6a4c2f';
const OTHER_APP_ID = '11111111-2222-3333-4444-555555555555';

const graphError = (status: number, message = 'Graph error') =>
  Object.assign(new Error(`status ${status}`), {
    response: { status, data: { error: { code: 'Code', message } }, headers: {} },
  });

const makeContext = (config: Record<string, unknown> = {}) => {
  const request = jest.fn();
  const ctx = {
    client: { request },
    config,
    secrets: { authType: 'oauth_client_credentials_private_key_jwt' },
    log: { debug: jest.fn(), error: jest.fn() },
  } as unknown as ActionContext;
  return { ctx, request };
};

describe('Microsoft Entra ID risk and application actions', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('listRiskyUsers', () => {
    it('sends the filter and page size', async () => {
      const { ctx, request } = makeContext();
      request.mockResolvedValue({ data: { value: [{ id: USER_ID, riskLevel: 'high' }] } });
      const result = await riskActions.listRiskyUsers.handler(ctx, {
        filter: "riskLevel eq 'high'",
        top: 500,
      });
      expect(request.mock.calls[0][0].url).toBe(
        `${GRAPH}/identityProtection/riskyUsers?$filter=${encodeURIComponent(
          "riskLevel eq 'high'"
        )}&$top=500`
      );
      expect(result).toEqual({ value: [{ id: USER_ID, riskLevel: 'high' }] });
    });

    it('fails with the Graph status and message when the tenant is not licensed', async () => {
      const { ctx, request } = makeContext();
      request.mockRejectedValue(graphError(403, 'tenant is not licensed'));
      await expect(riskActions.listRiskyUsers.handler(ctx, {})).rejects.toThrow(
        /\(HTTP 403, Code\): tenant is not licensed/
      );
    });
  });

  describe.each([
    ['confirmCompromisedUser', 'confirmCompromised'],
    ['dismissRiskyUser', 'dismiss'],
  ] as const)('%s', (action, operation) => {
    it('posts the user ids in one request, with no lookup, and returns them', async () => {
      const { ctx, request } = makeContext();
      request.mockResolvedValueOnce({ status: 204 });
      const result = await riskActions[action].handler(ctx, { userIds: [USER_ID] });
      expect(request).toHaveBeenCalledTimes(1);
      expect(request.mock.calls[0][0]).toEqual({
        method: 'POST',
        url: `${GRAPH}/identityProtection/riskyUsers/${operation}`,
        data: { userIds: [USER_ID] },
        maxRedirects: 0,
      });
      expect(result).toEqual({ status: 'requested', userIds: [USER_ID] });
    });

    it('succeeds again on a repeat call with the same ids', async () => {
      const { ctx, request } = makeContext();
      request.mockResolvedValue({ status: 204 });
      await riskActions[action].handler(ctx, { userIds: [USER_ID] });
      await expect(riskActions[action].handler(ctx, { userIds: [USER_ID] })).resolves.toEqual({
        status: 'requested',
        userIds: [USER_ID],
      });
      expect(request).toHaveBeenCalledTimes(2);
      expect(request.mock.calls[1][0]).toEqual(request.mock.calls[0][0]);
    });

    it('sends known and unknown ids together, once each: Graph does not report unknown ids', async () => {
      const { ctx, request } = makeContext();
      request.mockResolvedValue({ status: 204 });
      const result = await riskActions[action].handler(ctx, {
        userIds: [USER_ID, OTHER_APP_ID, USER_ID.toUpperCase()],
      });
      expect(request).toHaveBeenCalledTimes(1);
      expect(request.mock.calls[0][0].data).toEqual({ userIds: [USER_ID, OTHER_APP_ID] });
      expect(result).toEqual({ status: 'requested', userIds: [USER_ID, OTHER_APP_ID] });
    });

    it('fails with the Graph message when the request is refused', async () => {
      const { ctx, request } = makeContext();
      request.mockRejectedValue(graphError(403, 'Insufficient privileges'));
      await expect(riskActions[action].handler(ctx, { userIds: [USER_ID] })).rejects.toThrow(
        /\(HTTP 403, Code\): Insufficient privileges/
      );
      expect(request).toHaveBeenCalledTimes(1);
    });

    it('fails on a 404 from the risk operation instead of reporting success', async () => {
      const { ctx, request } = makeContext();
      request.mockRejectedValueOnce(graphError(404));
      await expect(riskActions[action].handler(ctx, { userIds: [USER_ID] })).rejects.toMatchObject({
        message: expect.stringMatching(/\(HTTP 404/),
        response: { status: 404 },
      });
      expect(request).toHaveBeenCalledTimes(1);
    });
  });

  it('bounds risky user ids to 1..60 GUIDs', () => {
    const ids = (n: number) => Array.from({ length: n }, () => USER_ID);
    expect(RiskyUserIdsInputSchema.safeParse({ userIds: ids(60) }).success).toBe(true);
    expect(RiskyUserIdsInputSchema.safeParse({ userIds: ids(61) }).success).toBe(false);
    expect(RiskyUserIdsInputSchema.safeParse({ userIds: [] }).success).toBe(false);
    expect(RiskyUserIdsInputSchema.safeParse({ userIds: ['jane@contoso.com'] }).success).toBe(
      false
    );
  });

  describe('listUserAppRoleAssignments', () => {
    it('follows a nextLink on the same collection', async () => {
      const { ctx, request } = makeContext();
      request.mockResolvedValue({ data: { value: [] } });
      const nextLink = `${GRAPH}/users/${USER_ID}/appRoleAssignments?$skiptoken=a`;
      await appActions.listUserAppRoleAssignments.handler(ctx, { userId: USER_ID, nextLink });
      expect(request.mock.calls[0][0].url).toBe(nextLink);
    });

    it('uses a page size of 100 by default and returns found false for an unknown user', async () => {
      const { ctx, request } = makeContext();
      request.mockResolvedValueOnce({ data: { value: [{ id: 'a1', resourceId: APP_ID }] } });
      await expect(
        appActions.listUserAppRoleAssignments.handler(ctx, { userId: USER_ID })
      ).resolves.toEqual({ found: true, value: [{ id: 'a1', resourceId: APP_ID }] });
      expect(request.mock.calls[0][0].url).toBe(
        `${GRAPH}/users/${USER_ID}/appRoleAssignments?$top=100`
      );
      request.mockRejectedValueOnce(graphError(404));
      await expect(
        appActions.listUserAppRoleAssignments.handler(ctx, { userId: USER_ID })
      ).resolves.toMatchObject({ found: false });
    });
  });

  describe('revokeUserAppAssignment', () => {
    it('needs userId and appRoleAssignmentId', () => {
      const parse = (v: object) => RevokeUserAppAssignmentInputSchema.safeParse(v).success;
      expect(parse({ userId: USER_ID, appRoleAssignmentId: 'abc_DEF-1' })).toBe(true);
      expect(parse({ userId: USER_ID })).toBe(false);
      expect(parse({ appRoleAssignmentId: 'abc_DEF-1' })).toBe(false);
      expect(parse({ userId: USER_ID, appRoleAssignmentId: '' })).toBe(false);
      expect(parse({ userId: USER_ID, appRoleAssignmentId: '../x' })).toBe(false);
      expect(parse({ userId: USER_ID, appRoleAssignmentId: 'a'.repeat(128) })).toBe(true);
      expect(parse({ userId: USER_ID, appRoleAssignmentId: 'a'.repeat(129) })).toBe(false);
    });

    it('drops a resourceId: there is no search by application', () => {
      const parsed = RevokeUserAppAssignmentInputSchema.parse({
        userId: USER_ID,
        appRoleAssignmentId: 'abc_DEF-1',
        resourceId: APP_ID,
      });
      expect(parsed).toEqual({ userId: USER_ID, appRoleAssignmentId: 'abc_DEF-1' });
      expect(
        RevokeUserAppAssignmentInputSchema.safeParse({ userId: USER_ID, resourceId: APP_ID })
          .success
      ).toBe(false);
    });

    it('removes one assignment with one DELETE', async () => {
      const { ctx, request } = makeContext();
      request.mockResolvedValue({ status: 204 });
      const result = await appActions.revokeUserAppAssignment.handler(ctx, {
        userId: USER_ID,
        appRoleAssignmentId: 'abc_DEF-1',
      });
      expect(request).toHaveBeenCalledTimes(1);
      expect(request.mock.calls[0][0]).toEqual({
        method: 'DELETE',
        url: `${GRAPH}/users/${USER_ID}/appRoleAssignments/abc_DEF-1`,
        maxRedirects: 0,
      });
      expect(result).toEqual({
        status: 'requested',
        userId: USER_ID,
        appRoleAssignmentId: 'abc_DEF-1',
      });
    });

    it('returns notFound with Graph message when the user or the assignment is unknown', async () => {
      const { ctx, request } = makeContext();
      request.mockRejectedValue(graphError(404, 'Resource does not exist'));
      const result = await appActions.revokeUserAppAssignment.handler(ctx, {
        userId: USER_ID,
        appRoleAssignmentId: 'abc_DEF-1',
      });
      expect(result).toEqual({
        status: 'notFound',
        userId: USER_ID,
        appRoleAssignmentId: 'abc_DEF-1',
        message: 'Resource does not exist',
      });
      expect(request).toHaveBeenCalledTimes(1);
    });

    it('fails with the Graph message and status when the deletion is refused', async () => {
      const { ctx, request } = makeContext();
      request.mockRejectedValue(graphError(403, 'Insufficient privileges'));
      await expect(
        appActions.revokeUserAppAssignment.handler(ctx, {
          userId: USER_ID,
          appRoleAssignmentId: 'abc_DEF-1',
        })
      ).rejects.toMatchObject({
        message: expect.stringMatching(/\(HTTP 403, Code\): Insufficient privileges/),
        response: { status: 403 },
      });
      expect(request).toHaveBeenCalledTimes(1);
    });
  });

  describe('request', () => {
    it.each([
      ['/users/abc/authentication/temporaryAccessPassMethods', true],
      ["/users('%24svc%40contoso.com')", true],
      ['/groups/abc/members/$ref', true],
      ['/users/alice%40contoso.com', true],
      ['users', false],
      ['//evil.example/x', false],
      ['/users//x', false],
      ['/users/../me', false],
      ['/./users', false],
      ['/v1.0/users', false],
      ['/beta/users', false],
      ['/http://evil.example', false],
      ['/users?$top=1', false],
      ['/users#x', false],
      ['/users/a b', false],
      ['/users/%2e%2e/me', false],
      ['/users/%2E/me', false],
      ['/users/.%2e/me', false],
      ['/users/a%2Fb', false],
      ['/users/a%5cb', false],
      ['/%62eta/users', false],
      ['/v1%2E0/users', false],
      ['/users/%C0', false],
      ['/users/a%2eb', true],
      ['/users/version/beta', true],
    ])('path %s accepted: %s', (path, ok) => {
      expect(isAllowedRawPath(path)).toBe(ok);
      expect(RequestInputSchema.safeParse({ method: 'GET', path }).success).toBe(ok);
    });

    it.each([
      ['POST', `/users/${USER_ID}/authentication/temporaryAccessPassMethods`, undefined],
      ['POST', `/users/${USER_ID}/authentication/TemporaryAccessPassMethods`, undefined],
      ['POST', '/applications/abc/addPassword', undefined],
      ['POST', '/servicePrincipals/abc/addPassword', undefined],
      ['POST', `/users/${USER_ID}/authentication/methods/abc/resetPassword`, undefined],
      ['POST', `/users/${USER_ID}/changePassword`, undefined],
      ['PATCH', `/users/${USER_ID}`, { passwordProfile: { password: 'x' } }],
      ['PATCH', `/users/${USER_ID}`, { PasswordProfile: { forceChangePasswordNextSignIn: true } }],
      ['POST', '/users', { accountEnabled: false, nested: [{ password: 'x' }] }],
      ['PATCH', '/applications/abc', { passwordCredentials: [] }],
      ['POST', '/x', { secretText: 'x' }],
      ['POST', '/applications/abc/microsoft.graph.addPassword', undefined],
      ['POST', '/applications/abc/Microsoft.Graph.AddPassword', undefined],
      ['POST', '/applications/abc/microsoft.graph.addPassword()', undefined],
      ['POST', '/applications/abc/%6dicrosoft.graph.addPassword', undefined],
      [
        'POST',
        `/users/${USER_ID}/authentication/methods/abc/microsoft.graph.resetPassword`,
        undefined,
      ],
      [
        'POST',
        `/users/${USER_ID}/authentication/microsoft.graph.temporaryAccessPassMethods`,
        undefined,
      ],
      ['POST', '/servicePrincipals/abc/getPasswordSingleSignOnCredentials', undefined],
      ['POST', '/applications/abc/addPassword', { passwordCredential: { displayName: 'x' } }],
      ['POST', '/$batch', { requests: [] }],
      ['POST', '/%24batch', { requests: [] }],
      [
        'POST',
        '/$batch',
        {
          requests: [
            {
              id: '1',
              method: 'POST',
              url: `/users/${USER_ID}/authentication/temporaryAccessPassMethods`,
            },
          ],
        },
      ],
    ] as const)('refuses the credential operation %s %s %j', (method, path, body) => {
      const result = RequestInputSchema.safeParse({ method, path, ...(body ? { body } : {}) });
      expect(result.success).toBe(false);
      expect(JSON.stringify(result.error?.issues)).toContain('create or return a credential');
    });

    it.each([
      ['GET', `/users/${USER_ID}/authentication/temporaryAccessPassMethods`, undefined],
      ['DELETE', `/users/${USER_ID}/authentication/temporaryAccessPassMethods/abc`, undefined],
      ['GET', '/users', undefined],
      ['POST', '/groups', { displayName: 'g', mailEnabled: false, securityEnabled: true }],
      ['PATCH', `/users/${USER_ID}`, { department: 'Finance' }],
      ['DELETE', '/groups/abc', undefined],
    ] as const)('still accepts %s %s', (method, path, body) => {
      expect(
        RequestInputSchema.safeParse({ method, path, ...(body ? { body } : {}) }).success
      ).toBe(true);
    });

    it('takes a body only with POST, PATCH and PUT', () => {
      expect(RequestInputSchema.safeParse({ method: 'GET', path: '/x', body: {} }).success).toBe(
        false
      );
      expect(RequestInputSchema.safeParse({ method: 'PUT', path: '/x', body: {} }).success).toBe(
        true
      );
    });

    it('bounds the body in UTF-8 bytes', () => {
      const ascii = { note: 'a'.repeat(200_000) };
      const multibyte = { note: 'é'.repeat(140_000) };
      expect(
        RequestInputSchema.safeParse({ method: 'POST', path: '/x', body: ascii }).success
      ).toBe(true);
      expect(
        RequestInputSchema.safeParse({ method: 'POST', path: '/x', body: multibyte }).success
      ).toBe(false);
    });

    it('calls v1.0 by default and beta when useBeta is true, with query and body', async () => {
      const { ctx, request } = makeContext();
      request.mockResolvedValue({ status: 201, data: { id: 'tap' } });
      await expect(
        appActions.request.handler(ctx, {
          method: 'POST',
          path: `/groups/${USER_ID}/members/$ref`,
          query: { $select: 'id' },
          body: { lifetimeInMinutes: 60 },
        })
      ).resolves.toEqual({ status: 201, data: { id: 'tap' } });
      expect(request.mock.calls[0][0]).toMatchObject({
        method: 'POST',
        url: `${GRAPH}/groups/${USER_ID}/members/$ref?$select=id`,
        data: { lifetimeInMinutes: 60 },
      });

      const off = makeContext({ useBeta: 'false' });
      off.request.mockResolvedValue({ status: 200, data: {} });
      await appActions.request.handler(off.ctx, { method: 'GET', path: '/me' });
      expect(off.request.mock.calls[0][0].url).toBe('https://graph.microsoft.com/v1.0/me');

      const beta = makeContext({ useBeta: 'true' });
      beta.request.mockResolvedValue({ status: 200, data: {} });
      await appActions.request.handler(beta.ctx, { method: 'GET', path: '/me' });
      expect(beta.request.mock.calls[0][0].url).toBe('https://graph.microsoft.com/beta/me');
    });

    it('sends POST, PATCH and PUT as application/json even without a body (a form type gets 415)', async () => {
      for (const method of ['POST', 'PATCH', 'PUT'] as const) {
        const { ctx, request } = makeContext();
        request.mockResolvedValue({ status: 200, data: { value: true } });
        await appActions.request.handler(ctx, {
          method,
          path: `/users/${USER_ID}/revokeSignInSessions`,
        });
        expect(request.mock.calls[0][0].headers).toEqual({ 'Content-Type': 'application/json' });
        expect(request.mock.calls[0][0]).not.toHaveProperty('data');
      }
      for (const method of ['GET', 'DELETE'] as const) {
        const { ctx, request } = makeContext();
        request.mockResolvedValue({ status: 204, data: undefined });
        await appActions.request.handler(ctx, { method, path: `/users/${USER_ID}` });
        expect(request.mock.calls[0][0]).not.toHaveProperty('headers');
      }
    });

    it.each([400, 403, 404, 409, 429, 500, 503])(
      'fails on a %s answer with Graph status and message, after one request',
      async (status) => {
        const { ctx, request } = makeContext();
        request.mockRejectedValue(graphError(status, 'denied'));
        await expect(
          appActions.request.handler(ctx, { method: 'DELETE', path: '/users/x' })
        ).rejects.toMatchObject({
          message: `request failed (HTTP ${status}, Code): denied`,
          status,
          response: { status, data: { error: { code: 'Code', message: 'denied' } } },
        });
        expect(request).toHaveBeenCalledTimes(1);
      }
    );

    it('throws on a transport failure with no HTTP answer', async () => {
      const { ctx, request } = makeContext();
      request.mockRejectedValue(new Error('ECONNRESET'));
      await expect(
        appActions.request.handler(ctx, { method: 'GET', path: '/users' })
      ).rejects.toThrow('request failed: ECONNRESET');
    });
  });
});
