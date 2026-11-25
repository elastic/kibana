/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AxiosInstance } from 'axios';
import type { ActionContext, AuthContext } from '../../connector_spec';
import { OAuth } from '../../auth_types/oauth';
import { clock } from './client';
import { OneLogin } from './onelogin';
import {
  GetEventsInputSchema,
  ListUsersInputSchema,
  LockUserInputSchema,
  SetPasswordCleartextInputSchema,
} from './types';

const BASE = 'https://acme.onelogin.com';

const httpError = (status: number, data?: unknown) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    response: { status, data, headers: {} },
  });

const ok = (data: unknown, headers: Record<string, string> = {}) => ({
  status: 200,
  data,
  headers,
});

const runAction = (name: string, ctx: ActionContext, input: unknown) => {
  const action = OneLogin.actions[name];
  if (!action) {
    throw new Error(`missing action ${name}`);
  }
  return action.handler(ctx, input);
};

describe('OneLogin connector', () => {
  const request = jest.fn();
  const ctx = {
    client: { request } as unknown as AxiosInstance,
    config: { subdomain: 'acme' },
    log: { debug: jest.fn() },
  } as unknown as ActionContext;

  beforeEach(() => {
    request.mockReset();
    jest.spyOn(clock, 'sleep').mockResolvedValue(undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  describe('metadata and auth', () => {
    it('ships for Agent Builder only', () => {
      expect(OneLogin.metadata.id).toBe('.onelogin');
      expect(OneLogin.metadata.displayName).toBe('OneLogin');
      expect(OneLogin.metadata.minimumLicense).toBe('enterprise');
      expect(OneLogin.metadata.supportedFeatureIds).toEqual(['agentBuilder']);
    });

    it('uses OAuth client credentials posted in the form body, with no scope', () => {
      const [authType] = (OneLogin.auth?.types ?? []) as Array<{
        type: string;
        defaults: Record<string, unknown>;
        overrides: { meta: Record<string, Record<string, unknown>> };
      }>;
      expect(authType.type).toBe('oauth_client_credentials');
      expect(authType.defaults).toEqual({ tokenEndpointAuthMethod: 'client_secret_post' });
      expect(authType.overrides.meta.scope).toEqual({ hidden: true });
      expect(authType.overrides.meta.tokenUrl.placeholder).toBe(
        'https://your-subdomain.onelogin.com/auth/oauth2/v2/token'
      );
    });

    it('marks only deleteUser as unavailable to agents, and scopes every tool', () => {
      const tools = Object.entries(OneLogin.actions).filter(([, action]) => action.isTool);
      expect(tools.map(([name]) => name).sort()).toEqual(
        [
          'getEvents',
          'getUser',
          'getUserApps',
          'getUserRoles',
          'listUsers',
          'lockUser',
          'logUserOut',
          'setPasswordCleartext',
        ].sort()
      );
      expect(OneLogin.actions.deleteUser.isTool).toBe(false);
      for (const [, action] of tools) {
        expect(action.scope).toBeDefined();
      }
    });

    it('keeps the test button enabled', () => {
      expect(OneLogin.test?.enabled).toBe(true);
    });

    it('fails a rejected token request (deleted credential owner, HTTP 500) once, before any OneLogin call', async () => {
      const [authType] = (OneLogin.auth?.types ?? []) as Array<{ type: string }>;
      expect(authType.type).toBe(OAuth.id);
      const getToken = jest
        .fn()
        .mockRejectedValue(new Error('Request failed with status code 500'));
      const authCtx = { getToken } as unknown as AuthContext;
      const axiosInstance = { defaults: { headers: { common: {} } } } as unknown as AxiosInstance;

      await expect(
        OAuth.configure(authCtx, axiosInstance, {
          tokenUrl: `${BASE}/auth/oauth2/v2/token`,
          clientId: 'client-id',
          clientSecret: 'client-secret',
          tokenEndpointAuthMethod: 'client_secret_post',
        })
      ).rejects.toThrow(
        'Unable to retrieve/refresh the access token: Request failed with status code 500'
      );
      expect(getToken).toHaveBeenCalledTimes(1);
      expect(request).not.toHaveBeenCalled();
    });
  });

  describe('config schema', () => {
    it.each(['acme', 'Acme-Corp', 'a1'])('accepts the subdomain %s', (subdomain) => {
      expect(OneLogin.schema?.safeParse({ subdomain }).success).toBe(true);
    });

    it.each(['', '-acme', 'acme.evil.com', 'acme/x', 'a'.repeat(64)])(
      'rejects the subdomain %j',
      (subdomain) => {
        expect(OneLogin.schema?.safeParse({ subdomain }).success).toBe(false);
      }
    );
  });

  describe('input schemas', () => {
    it.each(['1', '12345678,23456789'])('listUsers accepts userIds %s', (userIds) => {
      expect(ListUsersInputSchema.safeParse({ userIds }).success).toBe(true);
    });

    it.each(['', '1,', '1, 2', 'a,b', '1;2', '1&email=x'])(
      'listUsers rejects userIds %j',
      (userIds) => {
        expect(ListUsersInputSchema.safeParse({ userIds }).success).toBe(false);
      }
    );

    it('listUsers bounds limit, email and the status codes', () => {
      expect(ListUsersInputSchema.safeParse({ limit: 50 }).success).toBe(true);
      expect(ListUsersInputSchema.safeParse({ limit: 51 }).success).toBe(false);
      expect(ListUsersInputSchema.safeParse({ email: 'a'.repeat(321) }).success).toBe(false);
      expect(ListUsersInputSchema.safeParse({ status: 6 }).success).toBe(false);
      expect(ListUsersInputSchema.safeParse({ status: 8 }).success).toBe(true);
    });

    it('getEvents caps event type ids at 100', () => {
      const ids = (n: number) => Array.from({ length: n }, (_, i) => i + 1).join(',');
      expect(GetEventsInputSchema.safeParse({ eventTypeId: ids(100) }).success).toBe(true);
      expect(GetEventsInputSchema.safeParse({ eventTypeId: ids(101) }).success).toBe(false);
      expect(GetEventsInputSchema.safeParse({ eventTypeId: '5, 13' }).success).toBe(false);
    });

    it('getEvents checks the time window', () => {
      const parse = (since: string, until: string) =>
        GetEventsInputSchema.safeParse({ since, until }).success;
      expect(parse('2026-01-01T00:00:00Z', '2026-12-31T00:00:00Z')).toBe(true);
      expect(parse('2026-01-02T00:00:00Z', '2026-01-01T00:00:00Z')).toBe(false);
      expect(parse('2025-01-01T00:00:00Z', '2026-01-02T00:00:00Z')).toBe(false);
      expect(GetEventsInputSchema.safeParse({ since: 'yesterday' }).success).toBe(false);
      expect(GetEventsInputSchema.safeParse({ limit: 101 }).success).toBe(false);
    });

    it('lockUser bounds lockedUntil to 0..525600 minutes', () => {
      expect(LockUserInputSchema.safeParse({ userId: 1, lockedUntil: 0 }).success).toBe(true);
      expect(LockUserInputSchema.safeParse({ userId: 1, lockedUntil: 525600 }).success).toBe(true);
      expect(LockUserInputSchema.safeParse({ userId: 1, lockedUntil: 525601 }).success).toBe(false);
      expect(LockUserInputSchema.safeParse({ userId: 0, lockedUntil: 5 }).success).toBe(false);
    });

    it('setPasswordCleartext rejects a mismatch without echoing either value', () => {
      const result = SetPasswordCleartextInputSchema.safeParse({
        userId: 1,
        password: 'Secret-One-1!',
        passwordConfirmation: 'Secret-Two-2!',
      });
      expect(result.success).toBe(false);
      const text = JSON.stringify(result.error?.issues);
      expect(text).toContain('passwordConfirmation does not match password');
      expect(text).not.toContain('Secret-One-1!');
      expect(text).not.toContain('Secret-Two-2!');
    });
  });

  describe('read actions', () => {
    it('getUser returns the OneLogin user', async () => {
      const user = { id: 42, email: 'jane@example.com', status: 1, role_ids: [7] };
      request.mockResolvedValue(ok(user));

      await expect(runAction('getUser', ctx, { userId: 42 })).resolves.toEqual(user);
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({ method: 'GET', url: `${BASE}/api/2/users/42` })
      );
    });

    it('getUser names the user on a 404', async () => {
      request.mockRejectedValue(httpError(404, { statusCode: 404, message: 'Not Found' }));
      await expect(runAction('getUser', ctx, { userId: 42 })).rejects.toThrow(
        'User 42 was not found in OneLogin (404)'
      );
    });

    it('listUsers sends filters as query params and returns the header cursor', async () => {
      request.mockResolvedValue(
        ok([{ id: 1 }, { id: 2 }], { 'after-cursor': 'next-token', 'total-count': '120' })
      );

      const result = await runAction('listUsers', ctx, {
        email: 'jane*',
        username: 'jane',
        userIds: '1,2',
        limit: 2,
        cursor: 'prev-token',
      });

      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          method: 'GET',
          url: `${BASE}/api/2/users`,
          params: {
            email: 'jane*',
            username: 'jane',
            user_ids: '1,2',
            limit: 2,
            cursor: 'prev-token',
          },
        })
      );
      expect(result).toEqual({
        users: [{ id: 1 }, { id: 2 }],
        nextCursor: 'next-token',
        totalCount: 120,
      });
    });

    it('listUsers filters the page by status locally and returns null on the last page', async () => {
      request.mockResolvedValue(
        ok([
          { id: 1, status: 1 },
          { id: 2, status: 3 },
        ])
      );

      const result = await runAction('listUsers', ctx, { status: 3 });

      expect(request.mock.calls[0][0]).not.toHaveProperty('params.status');
      expect(result).toEqual({ users: [{ id: 2, status: 3 }], nextCursor: null, totalCount: null });
    });

    it('listUsers decodes the URL-encoded After-Cursor header so the next page request encodes it only once', async () => {
      request.mockResolvedValueOnce(ok([{ id: 1 }], { 'after-cursor': 'bGltaXQ9MSZwYWdlPTI%3D' }));

      const first = await runAction('listUsers', ctx, { limit: 1 });
      expect(first).toMatchObject({ nextCursor: 'bGltaXQ9MSZwYWdlPTI=' });

      request.mockResolvedValueOnce(ok([{ id: 2 }]));
      await runAction('listUsers', ctx, {
        limit: 1,
        cursor: (first as { nextCursor: string }).nextCursor,
      });
      expect(request.mock.calls[1][0].params).toEqual({ limit: 1, cursor: 'bGltaXQ9MSZwYWdlPTI=' });
    });

    it('listUsers returns an After-Cursor header that is not valid percent-encoding unchanged', async () => {
      request.mockResolvedValue(ok([], { 'after-cursor': 'abc%E0%A4%A' }));

      await expect(runAction('listUsers', ctx, {})).resolves.toMatchObject({
        nextCursor: 'abc%E0%A4%A',
      });
    });

    it('getUserApps sends ignore_visibility in the query and returns the list', async () => {
      const apps = [{ id: 9, name: 'Slack', login_id: 'jane', provisioning_status: 'Provisioned' }];
      request.mockResolvedValue(ok(apps));

      await expect(
        runAction('getUserApps', ctx, { userId: 42, ignoreVisibility: true })
      ).resolves.toEqual(apps);
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: `${BASE}/api/2/users/42/apps`,
          params: { ignore_visibility: true },
        })
      );
    });

    it('getUserRoles returns only the id and role ids, defaulting to an empty list', async () => {
      request.mockResolvedValueOnce(ok({ id: 42, email: 'jane@example.com', role_ids: [3, 4] }));
      request.mockResolvedValueOnce(ok({ id: 43, role_ids: null }));

      await expect(runAction('getUserRoles', ctx, { userId: 42 })).resolves.toEqual({
        id: 42,
        role_ids: [3, 4],
      });
      await expect(runAction('getUserRoles', ctx, { userId: 43 })).resolves.toEqual({
        id: 43,
        role_ids: [],
      });
    });

    it('getEvents sends the comma-separated event type ids and the after cursor', async () => {
      const body = { data: [{ id: 1 }], pagination: { next_cursor: 'c2', has_more: true } };
      request.mockResolvedValue(ok(body));

      const result = await runAction('getEvents', ctx, {
        userId: 42,
        eventTypeId: '5,13',
        since: '2026-11-01T00:00:00Z',
        until: '2026-11-02T00:00:00Z',
        limit: 100,
        afterCursor: 'c1',
      });

      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: `${BASE}/api/2/events`,
          params: {
            user_id: 42,
            event_type_id: '5,13',
            since: '2026-11-01T00:00:00Z',
            until: '2026-11-02T00:00:00Z',
            limit: 100,
            after_cursor: 'c1',
          },
        })
      );
      expect(result).toEqual(body);
    });
  });

  describe('state-changing actions', () => {
    const v1Success = { status: { type: 'success', code: 200, message: 'Success', error: false } };

    it('lockUser sends only locked_until to the v1 lock route', async () => {
      request.mockResolvedValue(ok(v1Success));

      const result = await runAction('lockUser', ctx, { userId: 42, lockedUntil: 30 });

      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          method: 'PUT',
          url: `${BASE}/api/1/users/42/lock_user`,
          data: { locked_until: 30 },
        })
      );
      expect(result).toEqual({ userId: 42, lockedUntil: 30, success: true, message: 'Success' });
    });

    it('lockUser names the Manage All scope on an insufficient-permission 401', async () => {
      request.mockRejectedValue(
        httpError(401, { status: { error: true, code: 401, message: 'Insufficient Permission' } })
      );
      await expect(runAction('lockUser', ctx, { userId: 42, lockedUntil: 0 })).rejects.toThrow(
        'This action needs the Manage All scope.'
      );
      expect(request).toHaveBeenCalledTimes(1);
    });

    it('lockUser and logUserOut return the vendor answer after one request, without polling, and the delay is described', async () => {
      request.mockResolvedValue(ok(v1Success));

      await runAction('lockUser', ctx, { userId: 42, lockedUntil: 30 });
      await runAction('logUserOut', ctx, { userId: 42 });

      expect(request).toHaveBeenCalledTimes(2);
      expect(OneLogin.actions.lockUser.description).toContain(
        'The lock can take a few minutes to show as status 3 in getUser.'
      );
      expect(OneLogin.skill).toContain(
        'Locks and password changes can take a few minutes to show in getUser.'
      );
    });

    it('logUserOut sends no body to the v1 logout route', async () => {
      request.mockResolvedValue(ok(v1Success));

      await expect(runAction('logUserOut', ctx, { userId: 42 })).resolves.toEqual({
        userId: 42,
        success: true,
        message: 'Success',
      });
      const sent = request.mock.calls[0][0];
      expect(sent).toMatchObject({ method: 'PUT', url: `${BASE}/api/1/users/42/logout` });
      expect(sent).not.toHaveProperty('data');
    });

    it('logUserOut fails when the v1 envelope reports an error', async () => {
      request.mockResolvedValue(
        ok({ status: { error: true, code: 400, type: 'bad request', message: 'Id is incorrect' } })
      );
      await expect(runAction('logUserOut', ctx, { userId: 42 })).rejects.toThrow(
        'OneLogin rejected the request (400): Id is incorrect'
      );
    });

    it('setPasswordCleartext sends only the password fields and returns no secret', async () => {
      request.mockResolvedValue(
        ok({
          id: 42,
          email: 'jane@example.com',
          status: 1,
          password_changed_at: '2026-11-25T10:00:00Z',
        })
      );

      const result = await runAction('setPasswordCleartext', ctx, {
        userId: 42,
        password: 'N3w-Passw0rd!',
        passwordConfirmation: 'N3w-Passw0rd!',
      });

      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          method: 'PUT',
          url: `${BASE}/api/2/users/42`,
          data: { password: 'N3w-Passw0rd!', password_confirmation: 'N3w-Passw0rd!' },
        })
      );
      expect(result).toEqual({ id: 42, status: 1, password_changed_at: '2026-11-25T10:00:00Z' });
      expect(JSON.stringify(result)).not.toContain('N3w-Passw0rd!');
    });

    it('setPasswordCleartext redacts the password from a policy error', async () => {
      request.mockRejectedValue(
        httpError(422, { message: 'Validation failed: N3w-Passw0rd! was used recently' })
      );

      await expect(
        runAction('setPasswordCleartext', ctx, {
          userId: 42,
          password: 'N3w-Passw0rd!',
          passwordConfirmation: 'N3w-Passw0rd!',
        })
      ).rejects.toThrow(
        'OneLogin could not apply the change (422): Validation failed: [REDACTED] was used recently'
      );
    });

    it('setPasswordCleartext is not retried on a server error', async () => {
      request.mockRejectedValue(httpError(500));
      await expect(
        runAction('setPasswordCleartext', ctx, {
          userId: 42,
          password: 'a',
          passwordConfirmation: 'a',
        })
      ).rejects.toThrow(/may or may not have been applied/);
      expect(request).toHaveBeenCalledTimes(1);
    });

    it('deleteUser reports a deleted user', async () => {
      request.mockResolvedValue({ status: 204, data: '', headers: {} });

      await expect(runAction('deleteUser', ctx, { userId: 42 })).resolves.toEqual({
        userId: 42,
        deleted: true,
        notFound: false,
      });
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({ method: 'DELETE', url: `${BASE}/api/2/users/42` })
      );
    });

    it('deleteUser returns notFound instead of failing for an unknown user', async () => {
      request.mockRejectedValue(httpError(404, { message: 'Not Found' }));
      await expect(runAction('deleteUser', ctx, { userId: 42 })).resolves.toEqual({
        userId: 42,
        deleted: false,
        notFound: true,
      });
    });

    it('deleteUser still fails on other errors', async () => {
      request.mockRejectedValue(httpError(403, { message: 'Not authorized' }));
      await expect(runAction('deleteUser', ctx, { userId: 42 })).rejects.toThrow(
        'OneLogin denied access to this user (403): Not authorized'
      );
    });
  });

  describe('repeat calls', () => {
    const v1Success = { status: { type: 'success', code: 200, message: 'Success', error: false } };

    it.each([
      ['lockUser', { userId: 42, lockedUntil: 30 }, v1Success],
      ['logUserOut', { userId: 42 }, v1Success],
      [
        'setPasswordCleartext',
        { userId: 42, password: 'N3w-Passw0rd!', passwordConfirmation: 'N3w-Passw0rd!' },
        { id: 42, status: 1, password_changed_at: '2026-11-25T10:00:00Z' },
      ],
    ])(
      '%s called twice sends the same request again and succeeds both times',
      async (name, input, body) => {
        request.mockResolvedValue(ok(body));

        const first = await runAction(name, ctx, input);
        const second = await runAction(name, ctx, input);

        expect(second).toEqual(first);
        expect(request).toHaveBeenCalledTimes(2);
        expect(request.mock.calls[1][0]).toEqual(request.mock.calls[0][0]);
      }
    );

    it('deleteUser called twice reports the user as not found the second time', async () => {
      request
        .mockResolvedValueOnce({ status: 204, data: '', headers: {} })
        .mockRejectedValueOnce(httpError(404, { message: 'Not Found' }));

      await expect(runAction('deleteUser', ctx, { userId: 42 })).resolves.toEqual({
        userId: 42,
        deleted: true,
        notFound: false,
      });
      await expect(runAction('deleteUser', ctx, { userId: 42 })).resolves.toEqual({
        userId: 42,
        deleted: false,
        notFound: true,
      });
    });
  });

  describe('token and timing behaviour', () => {
    it('getUser reports a rejected token once and says the next run requests a new one', async () => {
      request.mockRejectedValue(httpError(401, { message: 'Unauthorized' }));
      await expect(runAction('getUser', ctx, { userId: 42 })).rejects.toThrow(
        'An expired access token is discarded, so running the action again requests a new one.'
      );
      expect(request).toHaveBeenCalledTimes(1);
    });

    it('tells the agent that locks and password changes can take a few minutes to show', () => {
      expect(OneLogin.actions.lockUser.description).toContain('a few minutes');
      expect(OneLogin.skill).toContain('Locks and password changes can take a few minutes');
    });
  });

  describe('test handler', () => {
    it('reads one user', async () => {
      request.mockResolvedValue(ok([{ id: 1 }]));
      await expect(OneLogin.test?.handler(ctx)).resolves.toEqual({});
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({ url: `${BASE}/api/2/users`, params: { limit: 1 } })
      );
    });

    it('fails when the credential is rejected', async () => {
      request.mockRejectedValue(httpError(401, { message: 'Authentication Failure' }));
      await expect(OneLogin.test?.handler(ctx)).rejects.toThrow(/authentication failed \(401\)/);
    });
  });
});
