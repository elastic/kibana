/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AxiosInstance } from 'axios';
import type { z } from '@kbn/zod/v4';
import type { ActionContext } from '../../connector_spec';
import { OneLogin } from './onelogin';
import {
  GetEventsInputSchema,
  ListUsersInputSchema,
  LockUserInputSchema,
  SetPasswordCleartextInputSchema,
} from './types';

const BASE = 'https://acme.onelogin.com';

const httpError = (status: number, data: unknown = {}) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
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

const tokenUrlSchema = () => {
  const [authType] = (OneLogin.auth?.types ?? []) as unknown as Array<{
    overrides: { fields: { tokenUrl: z.ZodType } };
  }>;
  return authType.overrides.fields.tokenUrl;
};

describe('OneLogin connector', () => {
  const get = jest.fn();
  const put = jest.fn();
  const post = jest.fn();
  const del = jest.fn();
  const ctx = {
    client: { get, put, post, delete: del } as unknown as AxiosInstance,
    config: { subdomain: 'acme' },
    log: { debug: jest.fn() },
  } as unknown as ActionContext;

  beforeEach(() => {
    get.mockReset();
    put.mockReset();
    post.mockReset();
    del.mockReset();
  });

  describe('metadata and auth', () => {
    it('supports Agent Builder and Workflows', () => {
      expect(OneLogin.metadata.id).toBe('.onelogin');
      expect(OneLogin.metadata.minimumLicense).toBe('enterprise');
      expect(OneLogin.metadata.isTechnicalPreview).toBe(true);
      expect(OneLogin.metadata.supportedFeatureIds).toEqual(['agentBuilder', 'workflows']);
    });

    it('offers only the read actions to agents', () => {
      const tools = Object.entries(OneLogin.actions)
        .filter(([, action]) => action.isTool)
        .map(([name]) => name)
        .sort();
      expect(tools).toEqual(['getEvents', 'getUser', 'getUserApps', 'getUserRoles', 'listUsers']);
      for (const name of [
        'lockUser',
        'unlockUser',
        'logUserOut',
        'setPasswordCleartext',
        'deleteUser',
      ]) {
        expect(OneLogin.actions[name].isTool).toBe(false);
      }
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
    });

    it.each([
      'https://acme.onelogin.com/auth/oauth2/v2/token',
      'https://Acme-Corp.onelogin.com/auth/oauth2/v2/token',
    ])('accepts the OneLogin token URL %s', (tokenUrl) => {
      expect(tokenUrlSchema().safeParse(tokenUrl).success).toBe(true);
    });

    it.each([
      'http://acme.onelogin.com/auth/oauth2/v2/token',
      'https://acme.onelogin.com.evil.com/auth/oauth2/v2/token',
      'https://evil.com/auth/oauth2/v2/token',
      'https://a.b.onelogin.com/auth/oauth2/v2/token',
      'https://acme.onelogin.com:8443/auth/oauth2/v2/token',
      'https://acme.onelogin.com/auth/oauth2/token',
      'https://acme.onelogin.com/auth/oauth2/v2/token?x=1',
      'https://user:pass@acme.onelogin.com/auth/oauth2/v2/token',
      'http://localhost/auth/oauth2/v2/token',
    ])('rejects the token URL %s', (tokenUrl) => {
      const result = tokenUrlSchema().safeParse(tokenUrl);
      expect(result.success).toBe(false);
      expect(JSON.stringify(result.error?.issues)).toContain('The token URL must look like');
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
    it('listUsers checks userIds, limit and the status codes', () => {
      expect(ListUsersInputSchema.safeParse({ userIds: '12345678,23456789' }).success).toBe(true);
      expect(ListUsersInputSchema.safeParse({ userIds: '1, 2' }).success).toBe(false);
      expect(ListUsersInputSchema.safeParse({ userIds: '1&email=x' }).success).toBe(false);
      expect(ListUsersInputSchema.safeParse({ limit: 51 }).success).toBe(false);
      expect(ListUsersInputSchema.safeParse({ status: 6 }).success).toBe(false);
    });

    it('getEvents checks the event type ids and the time window', () => {
      const ids = (n: number) => Array.from({ length: n }, (_, i) => i + 1).join(',');
      const parse = (input: unknown) => GetEventsInputSchema.safeParse(input).success;
      expect(parse({ eventTypeId: ids(100) })).toBe(true);
      expect(parse({ eventTypeId: ids(101) })).toBe(false);
      expect(parse({ since: '2026-01-01T00:00:00Z', until: '2026-12-31T00:00:00Z' })).toBe(true);
      expect(parse({ since: '2026-01-02T00:00:00Z', until: '2026-01-01T00:00:00Z' })).toBe(false);
      expect(parse({ since: '2025-01-01T00:00:00Z', until: '2026-01-02T00:00:00Z' })).toBe(false);
    });

    it('lockUser bounds lockedUntil to 0..525600 minutes', () => {
      expect(LockUserInputSchema.safeParse({ userId: 1, lockedUntil: 525600 }).success).toBe(true);
      expect(LockUserInputSchema.safeParse({ userId: 1, lockedUntil: 525601 }).success).toBe(false);
    });

    it('setPasswordCleartext rejects a mismatch without echoing either value', () => {
      const result = SetPasswordCleartextInputSchema.safeParse({
        userId: 1,
        password: 'Secret-One-1!',
        passwordConfirmation: 'Secret-Two-2!',
      });
      const text = JSON.stringify(result.error?.issues);
      expect(text).toContain('passwordConfirmation does not match password');
      expect(text).not.toContain('Secret-One-1!');
      expect(text).not.toContain('Secret-Two-2!');
    });
  });

  describe('read actions', () => {
    it('getUser returns the OneLogin user', async () => {
      const user = { id: 42, email: 'jane@example.com', status: 1, role_ids: [7] };
      get.mockResolvedValue(ok(user));

      await expect(runAction('getUser', ctx, { userId: 42 })).resolves.toEqual(user);
      expect(get).toHaveBeenCalledWith(`${BASE}/api/2/users/42`);
    });

    it("getUser throws the error with the status and OneLogin's message for an unknown user", async () => {
      get.mockRejectedValue(
        httpError(404, {
          name: 'NotFoundError',
          message: 'The resource with the given id could not be found',
          statusCode: 404,
        })
      );
      await expect(runAction('getUser', ctx, { userId: 42 })).rejects.toMatchObject({
        message:
          'Request failed with status code 404: The resource with the given id could not be found',
        response: { status: 404 },
      });
    });

    it('listUsers sends the filters and returns the users, the decoded cursor and the count', async () => {
      get.mockResolvedValue(
        ok([{ id: 1 }, { id: 2 }], {
          'after-cursor': 'bGltaXQ9MSZwYWdlPTI%3D',
          'total-count': '120',
        })
      );

      const result = await runAction('listUsers', ctx, {
        email: 'jane*',
        userIds: '1,2',
        limit: 2,
        cursor: 'prev-token',
      });

      expect(get).toHaveBeenCalledWith(`${BASE}/api/2/users`, {
        params: { email: 'jane*', user_ids: '1,2', limit: 2, cursor: 'prev-token' },
      });
      expect(result).toEqual({
        users: [{ id: 1 }, { id: 2 }],
        nextCursor: 'bGltaXQ9MSZwYWdlPTI=',
        totalCount: 120,
      });
    });

    it('listUsers keeps only the requested status and returns null on the last page', async () => {
      get.mockResolvedValue(
        ok([
          { id: 1, status: 1 },
          { id: 2, status: 3 },
        ])
      );

      await expect(runAction('listUsers', ctx, { status: 3 })).resolves.toEqual({
        users: [{ id: 2, status: 3 }],
        nextCursor: null,
        totalCount: null,
      });
    });

    it('getUserApps sends ignore_visibility and returns the list', async () => {
      const apps = [{ id: 9, name: 'Slack' }];
      get.mockResolvedValue(ok(apps));

      await expect(
        runAction('getUserApps', ctx, { userId: 42, ignoreVisibility: true })
      ).resolves.toEqual(apps);
      expect(get).toHaveBeenCalledWith(`${BASE}/api/2/users/42/apps`, {
        params: { ignore_visibility: true },
      });
    });

    it('getUserRoles returns only the id and role ids, defaulting to an empty list', async () => {
      get.mockResolvedValueOnce(ok({ id: 42, email: 'jane@example.com', role_ids: [3, 4] }));
      get.mockResolvedValueOnce(ok({ id: 43, role_ids: null }));

      await expect(runAction('getUserRoles', ctx, { userId: 42 })).resolves.toEqual({
        id: 42,
        role_ids: [3, 4],
      });
      await expect(runAction('getUserRoles', ctx, { userId: 43 })).resolves.toEqual({
        id: 43,
        role_ids: [],
      });
    });

    it('getEvents sends the filters and the after cursor', async () => {
      const body = { data: [{ id: 1 }], pagination: { next_cursor: 'c2', has_more: true } };
      get.mockResolvedValue(ok(body));

      await expect(
        runAction('getEvents', ctx, {
          userId: 42,
          eventTypeId: '5,13',
          since: '2026-11-01T00:00:00Z',
          limit: 100,
          afterCursor: 'c1',
        })
      ).resolves.toEqual(body);
      expect(get).toHaveBeenCalledWith(`${BASE}/api/2/events`, {
        params: {
          user_id: 42,
          event_type_id: '5,13',
          since: '2026-11-01T00:00:00Z',
          limit: 100,
          after_cursor: 'c1',
        },
      });
    });
  });

  describe('state-changing actions', () => {
    const v1Success = { status: { type: 'success', code: 200, message: 'Success', error: false } };

    it('lockUser sends locked_until to the v1 lock route', async () => {
      put.mockResolvedValue(ok(v1Success));

      await expect(runAction('lockUser', ctx, { userId: 42, lockedUntil: 30 })).resolves.toEqual({
        userId: 42,
        lockedUntil: 30,
        success: true,
        message: 'Success',
      });
      expect(put).toHaveBeenCalledWith(`${BASE}/api/1/users/42/lock_user`, { locked_until: 30 });
    });

    it('unlockUser calls the v2 unlock route and returns the message', async () => {
      post.mockResolvedValue(ok({ message: 'User unlocked' }));

      await expect(runAction('unlockUser', ctx, { userId: 42 })).resolves.toEqual({
        userId: 42,
        unlocked: true,
        message: 'User unlocked',
      });
      expect(post).toHaveBeenCalledWith(`${BASE}/api/2/users/42/unlock`);
    });

    it('unlockUser throws the error with the status when OneLogin cannot unlock the user', async () => {
      post.mockRejectedValue(httpError(422, { message: 'User cannot be unlocked' }));
      await expect(runAction('unlockUser', ctx, { userId: 42 })).rejects.toThrow(
        'Request failed with status code 422: User cannot be unlocked'
      );
    });

    it('logUserOut calls the v1 logout route', async () => {
      put.mockResolvedValue(ok(v1Success));

      await expect(runAction('logUserOut', ctx, { userId: 42 })).resolves.toEqual({
        userId: 42,
        success: true,
        message: 'Success',
      });
      expect(put).toHaveBeenCalledWith(`${BASE}/api/1/users/42/logout`);
    });

    it('logUserOut fails when the v1 answer reports an error', async () => {
      put.mockResolvedValue(
        ok({ status: { type: 'bad request', code: 400, message: 'Bad user', error: true } })
      );
      await expect(runAction('logUserOut', ctx, { userId: 42 })).rejects.toThrow(
        'OneLogin rejected the request (400): Bad user'
      );
    });

    it('setPasswordCleartext sends the password fields and returns no secret', async () => {
      put.mockResolvedValue(
        ok({ id: 42, status: 1, password_changed_at: '2026-11-25T10:00:00Z', email: 'x' })
      );

      const result = await runAction('setPasswordCleartext', ctx, {
        userId: 42,
        password: 'New-Secret-1!',
        passwordConfirmation: 'New-Secret-1!',
      });

      expect(put).toHaveBeenCalledWith(`${BASE}/api/2/users/42`, {
        password: 'New-Secret-1!',
        password_confirmation: 'New-Secret-1!',
      });
      expect(result).toEqual({ id: 42, status: 1, password_changed_at: '2026-11-25T10:00:00Z' });
      expect(JSON.stringify(result)).not.toContain('New-Secret-1!');
    });

    it('deleteUser reports a deleted user', async () => {
      del.mockResolvedValue({ status: 204, data: '', headers: {} });

      await expect(runAction('deleteUser', ctx, { userId: 42 })).resolves.toEqual({
        userId: 42,
        deleted: true,
        notFound: false,
      });
      expect(del).toHaveBeenCalledWith(`${BASE}/api/2/users/42`);
    });

    it('deleteUser returns notFound for an unknown user and throws other errors', async () => {
      del.mockRejectedValueOnce(httpError(404));
      await expect(runAction('deleteUser', ctx, { userId: 42 })).resolves.toEqual({
        userId: 42,
        deleted: false,
        notFound: true,
      });

      del.mockRejectedValueOnce(httpError(403));
      await expect(runAction('deleteUser', ctx, { userId: 42 })).rejects.toThrow(
        'Request failed with status code 403'
      );
    });
  });

  describe('test handler', () => {
    it('reads one user', async () => {
      get.mockResolvedValue(ok([{ id: 1 }]));

      await expect(OneLogin.test?.handler(ctx)).resolves.toEqual({
        message: `Connected to OneLogin at ${BASE}`,
      });
      expect(get).toHaveBeenCalledWith(`${BASE}/api/2/users`, { params: { limit: 1 } });
    });

    it('fails when the credential is rejected', async () => {
      get.mockRejectedValue(httpError(401));
      await expect(OneLogin.test?.handler(ctx)).rejects.toThrow(
        'Request failed with status code 401'
      );
    });
  });
});
