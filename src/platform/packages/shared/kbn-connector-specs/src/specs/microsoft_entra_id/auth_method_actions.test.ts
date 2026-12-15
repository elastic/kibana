/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { authMethodActions, methodTypeOf } from './auth_method_actions';
import { DeleteAuthMethodInputSchema } from './types';

const GRAPH = 'https://graph.microsoft.com/v1.0';
const USER_ID = '6e7b768e-07e2-4810-8459-485f84f8f204';
const BASE = `${GRAPH}/users/${USER_ID}/authentication`;

const graphError = (status: number, message = 'Graph error') =>
  Object.assign(new Error(`status ${status}`), {
    response: { status, data: { error: { code: 'Code', message } }, headers: {} },
  });

const method = (type: string, id: string) => ({
  '@odata.type': `#microsoft.graph.${type}AuthenticationMethod`,
  id,
});

const makeContext = () => {
  const request = jest.fn();
  const ctx = {
    client: { request },
    config: {},
    secrets: { authType: 'oauth_client_credentials' },
    log: { debug: jest.fn(), error: jest.fn() },
  } as unknown as ActionContext;
  return { ctx, request };
};

describe('Microsoft Entra ID authentication method actions', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([
    ['#microsoft.graph.fido2AuthenticationMethod', 'fido2'],
    ['#microsoft.graph.passwordAuthenticationMethod', 'password'],
    ['#microsoft.graph.microsoftAuthenticatorAuthenticationMethod', 'microsoftAuthenticator'],
    ['#microsoft.graph.temporaryAccessPassAuthenticationMethod', 'temporaryAccessPass'],
    [undefined, 'unknown'],
  ])('derives methodType from %s', (odataType, expected) => {
    expect(methodTypeOf(odataType)).toBe(expected);
  });

  describe('getUserAuthMethods', () => {
    it('lists the methods with their methodType', async () => {
      const { ctx, request } = makeContext();
      request.mockResolvedValue({
        data: {
          value: [method('password', 'p1'), { ...method('phone', 'ph1'), phoneType: 'mobile' }],
        },
      });
      const result = await authMethodActions.getUserAuthMethods.handler(ctx, { userId: USER_ID });
      expect(request.mock.calls[0][0]).toMatchObject({ method: 'GET', url: `${BASE}/methods` });
      expect(result).toEqual({
        found: true,
        userId: USER_ID,
        value: [
          { ...method('password', 'p1'), methodType: 'password' },
          { ...method('phone', 'ph1'), phoneType: 'mobile', methodType: 'phone' },
        ],
      });
    });

    it('returns found false for an unknown user', async () => {
      const { ctx, request } = makeContext();
      request.mockRejectedValue(graphError(404));
      await expect(
        authMethodActions.getUserAuthMethods.handler(ctx, { userId: USER_ID })
      ).resolves.toEqual({ found: false, userId: USER_ID, value: [] });
    });

    it('fails with the 400 Graph sends for an id it cannot resolve, with no text matching', async () => {
      const { ctx, request } = makeContext();
      const message =
        "Unsupported or invalid query filter clause specified for property 'userPrincipalName' of resource 'User'.";
      request.mockRejectedValue(graphError(400, message));
      await expect(
        authMethodActions.getUserAuthMethods.handler(ctx, {
          userId: '00000000-0000-0000-0000-000000000000',
        })
      ).rejects.toMatchObject({
        message: `getUserAuthMethods failed (HTTP 400, Code): ${message}`,
        response: { status: 400 },
      });
      expect(request).toHaveBeenCalledTimes(1);
    });

    it('fails with the Graph message for any other 400', async () => {
      const { ctx, request } = makeContext();
      request.mockRejectedValue(graphError(400, 'Invalid request'));
      await expect(
        authMethodActions.getUserAuthMethods.handler(ctx, { userId: USER_ID })
      ).rejects.toThrow(/getUserAuthMethods failed \(HTTP 400, Code\): Invalid request/);
    });
  });

  describe('deleteAuthMethod', () => {
    it.each([
      ['fido2', 'fido2Methods'],
      ['microsoftAuthenticator', 'microsoftAuthenticatorMethods'],
      ['temporaryAccessPass', 'temporaryAccessPassMethods'],
      ['windowsHelloForBusiness', 'windowsHelloForBusinessMethods'],
    ] as const)('deletes a %s method from its collection', async (methodType, collection) => {
      const { ctx, request } = makeContext();
      request.mockResolvedValue({ status: 204 });
      const result = await authMethodActions.deleteAuthMethod.handler(ctx, {
        userId: USER_ID,
        methodType,
        methodId: 'abc/def==',
      });
      expect(request.mock.calls[0][0]).toMatchObject({
        method: 'DELETE',
        url: `${BASE}/${collection}/abc%2Fdef%3D%3D`,
      });
      expect(result).toEqual({
        status: 'requested',
        userId: USER_ID,
        methodType,
        methodId: 'abc/def==',
      });
    });

    it('refuses the password method type at the schema', () => {
      expect(
        DeleteAuthMethodInputSchema.safeParse({
          userId: USER_ID,
          methodType: 'password',
          methodId: 'x',
        }).success
      ).toBe(false);
    });

    it('returns notFound for a method that is gone', async () => {
      const { ctx, request } = makeContext();
      request.mockRejectedValue(graphError(404, 'not found'));
      await expect(
        authMethodActions.deleteAuthMethod.handler(ctx, {
          userId: USER_ID,
          methodType: 'phone',
          methodId: 'x',
        })
      ).resolves.toMatchObject({ status: 'notFound', message: 'not found' });
    });

    it('surfaces the default phone method refusal', async () => {
      const { ctx, request } = makeContext();
      request.mockRejectedValue(graphError(400, 'cannot delete the default method'));
      await expect(
        authMethodActions.deleteAuthMethod.handler(ctx, {
          userId: USER_ID,
          methodType: 'phone',
          methodId: 'x',
        })
      ).rejects.toThrow(/\(HTTP 400, Code\): cannot delete the default method/);
    });
  });
});
