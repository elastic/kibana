/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import axios from 'axios';
import { loggerMock } from '@kbn/logging-mocks';
import type { ActionContext } from '../../connector_spec';
import { generateSecretsSchemaFromSpec } from '../../lib/generate_secrets_schema_from_spec';
import { MicrosoftGraph } from './microsoft_graph';
import { RequestInputSchema } from './types';

describe('MicrosoftGraph', () => {
  const adapter = jest.fn();
  const client = axios.create({ adapter });
  const ctx: ActionContext = { client, log: loggerMock.create(), getClient: jest.fn() };
  const { request, resetUserPassword } = MicrosoftGraph.actions;

  beforeEach(() => {
    adapter.mockReset();
    client.defaults.headers.common.Authorization = 'Bearer test';
  });

  it('limits both actions to Workflows', () => {
    expect(MicrosoftGraph.metadata.supportedFeatureIds).toEqual(['workflows']);
    expect(request).toMatchObject({ isTool: false, scope: 'destroy' });
    expect(resetUserPassword).toMatchObject({ isTool: false, scope: 'destroy' });
  });

  it('resets a password without taking or returning a password', async () => {
    const userId = 'alex@example.org';
    const input = resetUserPassword.input.parse({ userId, password: 'ignored' });
    expect(input).toEqual({ userId });
    adapter.mockResolvedValue({ status: 204 });

    await expect(resetUserPassword.handler(ctx, input)).resolves.toEqual({
      status: 'requested',
      userId,
    });
    expect(adapter).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'patch',
        url: 'https://graph.microsoft.com/v1.0/users/alex%40example.org',
      })
    );
  });

  it('returns notFound when the user does not exist', async () => {
    const userId = '6e7b768e-07e2-4810-8459-485f84f8f204';
    adapter.mockRejectedValue({ response: { status: 404 } });

    await expect(resetUserPassword.handler(ctx, { userId })).resolves.toMatchObject({
      status: 'notFound',
      userId,
    });
  });

  it('sends one request and returns the status, headers and page unchanged', async () => {
    const data = {
      value: [{ id: '1' }],
      '@odata.nextLink': 'https://graph.microsoft.com/v1.0/users?$skiptoken=next',
    };
    const headers = { 'request-id': 'abc' };
    adapter.mockResolvedValue({ status: 200, headers, data });
    const input = RequestInputSchema.parse({
      path: '/users',
      query: { $count: true, $top: 1, $filter: "displayName eq 'A & B'" },
      headers: { ConsistencyLevel: 'eventual' },
    });

    expect(await request.handler(ctx, input)).toEqual({ status: 200, headers, data });
    expect(adapter).toHaveBeenCalledTimes(1);
    expect(adapter).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'get',
        url: "https://graph.microsoft.com/v1.0/users?$count=true&$top=1&$filter=displayName%20eq%20'A%20%26%20B'",
        headers: expect.objectContaining({
          Authorization: 'Bearer test',
          ConsistencyLevel: 'eventual',
        }),
        maxRedirects: 0,
      })
    );
  });

  it.each([
    ['POST', undefined, undefined],
    ['PUT', 'plain text', 'plain text'],
    ['PATCH', { description: 'Updated' }, '{"description":"Updated"}'],
    ['DELETE', undefined, undefined],
  ])('sends %s to the selected API version', async (method, body, expected) => {
    adapter.mockResolvedValue({ status: 204, headers: {}, data: '' });
    const input = RequestInputSchema.parse({
      method,
      apiVersion: 'beta',
      path: '/groups/123',
      body,
    });
    expect(await request.handler(ctx, input)).toEqual({ status: 204, headers: {}, data: '' });
    expect(adapter).toHaveBeenCalledWith(
      expect.objectContaining({
        method: method.toLowerCase(),
        url: 'https://graph.microsoft.com/beta/groups/123',
        data: expected,
        maxRedirects: 0,
      })
    );
  });

  it('reports the Graph status, error code and message', async () => {
    adapter.mockRejectedValue({
      response: {
        status: 403,
        data: { error: { code: 'AccessDenied', message: 'Permission required' } },
      },
    });
    await expect(
      request.handler(ctx, RequestInputSchema.parse({ path: '/users' }))
    ).rejects.toThrow('HTTP 403, AccessDenied): Permission required');
  });

  it.each(['/users', '/users/alex%40example.org', '/users/$count', "/groups('id')/members"])(
    'accepts %s',
    (path) => {
      expect(RequestInputSchema.parse({ path })).toMatchObject({
        path,
        method: 'GET',
        apiVersion: 'v1.0',
      });
    }
  );

  it.each([
    'https://example.org',
    '//example.org',
    '/\\example.org',
    '/users/../groups',
    '/%2e%2e/users',
    '/%2Fusers',
    '/%5Cusers',
    '/v1.0/users',
    '/beta/users',
    '/users?query',
    '/users#fragment',
  ])('rejects the path %s', (path) => {
    expect(RequestInputSchema.safeParse({ path }).success).toBe(false);
  });

  it.each(['GET', 'DELETE'])('allows %s on an existing temporary access pass', (method) => {
    const path = '/users/123/authentication/temporaryAccessPassMethods/456';
    expect(RequestInputSchema.parse({ method, path })).toMatchObject({ method, path });
  });

  it.each([
    ['POST', '/$batch'],
    ['POST', '/applications/123/addPassword'],
    ['POST', '/users/123/authentication/temporaryAccessPassMethods'],
    ['PUT', '/users/123/authentication/temporaryAccessPassMethods/456'],
    ['PATCH', '/users/123/authentication/temporaryAccessPassMethods/456'],
  ])('rejects %s %s', (method, path) => {
    expect(RequestInputSchema.safeParse({ method, path }).success).toBe(false);
  });

  it.each(['Authorization', 'aUtHoRiZaTiOn', 'Host', 'Cookie', 'Content-Length'])(
    'rejects the %s header',
    (name) => {
      expect(
        RequestInputSchema.safeParse({ path: '/users', headers: { [name]: 'value' } }).success
      ).toBe(false);
    }
  );

  it('checks path length, body size in bytes and password fields', () => {
    expect(RequestInputSchema.safeParse({ path: `/${'a'.repeat(2048)}` }).success).toBe(false);
    const input = { method: 'PATCH', path: '/groups/123' };
    for (const body of [
      'é'.repeat(131073),
      { text: 'a'.repeat(262144) },
      { passwordProfile: { forceChangePasswordNextSignIn: true } },
      { password: 'test' },
      '{"password":"test"}',
    ]) {
      expect(RequestInputSchema.safeParse({ ...input, body }).success).toBe(false);
    }
  });

  it.each([
    { authType: 'oauth_client_credentials', clientSecret: 'test' },
    {
      authType: 'oauth_client_credentials_private_key_jwt',
      certificate: '-----BEGIN CERTIFICATE-----',
      privateKey: '-----BEGIN PRIVATE KEY-----',
    },
  ])('checks the token without a Graph call for $authType', async (credentials) => {
    const schema = generateSecretsSchemaFromSpec(MicrosoftGraph.auth);
    const secrets = {
      ...credentials,
      clientId: 'client',
      tokenUrl: 'https://login.microsoftonline.com/contoso.onmicrosoft.com/oauth2/v2.0/token',
    };
    expect(schema.parse(secrets)).toMatchObject({ scope: 'https://graph.microsoft.com/.default' });
    expect(schema.safeParse({ ...secrets, tokenUrl: 'https://example.org/token' }).success).toBe(
      false
    );
    await expect(MicrosoftGraph.test.handler({ ...ctx, secrets, config: {} })).resolves.toEqual({});
    delete client.defaults.headers.common.Authorization;
    await expect(MicrosoftGraph.test.handler({ ...ctx, secrets, config: {} })).rejects.toThrow(
      'access token'
    );
    expect(adapter).not.toHaveBeenCalled();
  });
});
