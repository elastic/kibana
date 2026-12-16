/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { generateKeyPairSync, verify, webcrypto } from 'crypto';
import axios from 'axios';
import { loggerMock } from '@kbn/logging-mocks';
import type { AuthContext } from '../connector_spec';
import { GcpServiceAccountAuth } from '../auth_types/gcp_service_account';
import { GoogleCloud } from '../specs/google_cloud/google_cloud';

// jsdom does not provide the Web Crypto API used to sign the assertion.
if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
}

describe('Google connector auth', () => {
  it('prefers the non-interactive GCP service account flow for Google Cloud', () => {
    const types = (GoogleCloud.auth?.types ?? []) as Array<{
      type: string;
      isRecommended?: boolean;
      isLegacy?: boolean;
    }>;
    expect(types.find((t) => t.type === 'gcp_service_account')).toMatchObject({
      isRecommended: true,
    });
    expect(types.find((t) => t.type === 'bearer')).toMatchObject({
      isLegacy: true,
    });
  });
});

describe('Google workflow request', () => {
  const adapter = jest.fn();
  const client = axios.create({
    adapter,
    headers: { Authorization: 'Bearer test' },
  });
  const config = { projectId: 'lab-project' };
  const project = { projectId: config.projectId, name: 'projects/123', state: 'ACTIVE' };
  const ctx = { client, config, log: loggerMock.create(), getClient: jest.fn() };
  beforeEach(() => {
    adapter.mockReset();
  });

  it('signs a service account assertion and uses the exchanged token for the project test', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const email = 'test@lab-project.iam.gserviceaccount.com';
    const transport = jest
      .fn()
      .mockResolvedValueOnce({
        status: 200,
        headers: {},
        data: JSON.stringify({ access_token: 'test-only', expires_in: 3600 }),
      })
      .mockResolvedValueOnce({ status: 200, headers: {}, data: project });
    const authenticated = await GcpServiceAccountAuth.configure(
      {} as AuthContext,
      axios.create({ adapter: transport }),
      {
        serviceAccountJson: JSON.stringify({
          type: 'service_account',
          client_email: email,
          private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
        }),
      }
    );
    const tokenRequest = transport.mock.calls[0][0];
    expect(tokenRequest.url).toBe('https://oauth2.googleapis.com/token');
    const assertion = new URLSearchParams(tokenRequest.data).get('assertion');
    if (!assertion) throw new Error('Missing signed assertion');
    const [header, claims, signature] = assertion.split('.');
    expect(
      verify(
        'RSA-SHA256',
        Buffer.from(`${header}.${claims}`),
        publicKey,
        Buffer.from(signature, 'base64url')
      )
    ).toBe(true);
    expect(JSON.parse(Buffer.from(claims, 'base64url').toString())).toMatchObject({
      iss: email,
      aud: tokenRequest.url,
      scope: 'https://www.googleapis.com/auth/cloud-platform',
    });
    await expect(GoogleCloud.test.handler({ ...ctx, client: authenticated })).resolves.toEqual({
      message: 'Successfully read Google Cloud project lab-project.',
    });
    expect(transport.mock.calls[1][0]).toMatchObject({
      url: 'https://cloudresourcemanager.googleapis.com/v3/projects/lab-project',
      headers: expect.objectContaining({ Authorization: 'Bearer test-only' }),
      maxRedirects: 0,
    });
  });

  it.each([{}, { ...project, state: 'DELETE_REQUESTED' }, { ...project, projectId: 'elsewhere' }])(
    'rejects unexpected project responses: %j',
    async (data) => {
      adapter.mockResolvedValue({ status: 200, headers: {}, data });
      await expect(GoogleCloud.test.handler(ctx)).rejects.toThrow('active Google Cloud project');
    }
  );

  it.each(['', '123456', 'lab-project/other', 'lab..test', 'projects/lab-project'])(
    'rejects invalid config %s',
    async (projectId) => {
      await expect(GoogleCloud.test.handler({ ...ctx, config: { projectId } })).rejects.toThrow();
      expect(adapter).not.toHaveBeenCalled();
    }
  );
  it.each([
    ['resourceManager', 'cloudresourcemanager.googleapis.com/v3/projects/lab-project'],
    ['compute', 'compute.googleapis.com/compute/v1/projects/lab-project'],
    ['storage', 'storage.googleapis.com/storage/v1/b'],
    ['iam', 'iam.googleapis.com/v1/projects/lab-project/serviceAccounts'],
    ['logging', 'logging.googleapis.com/v2/projects/lab-project/sinks'],
    ['secretManager', 'secretmanager.googleapis.com/v1/projects/lab-project/secrets'],
  ] as const)('routes a single read to %s', async (service, endpoint) => {
    const data = { nextPageToken: 'next' };
    adapter.mockResolvedValue({
      status: 200,
      headers: {
        'content-type': 'application/json',
        'set-cookie': 'private',
      },
      data,
    });
    const path = endpoint.slice(endpoint.indexOf('/', endpoint.indexOf('/v') + 1));
    const result = await GoogleCloud.actions.request.handler(ctx, {
      service,
      path,
      query: { pageToken: 'a&b' },
    });
    expect(result).toEqual({
      status: 200,
      headers: { 'content-type': 'application/json' },
      data,
    });
    expect(adapter).toHaveBeenCalledTimes(1);
    expect(adapter).toHaveBeenCalledWith(
      expect.objectContaining({
        url: `https://${endpoint}?${
          service === 'storage' ? 'project=lab-project&' : ''
        }pageToken=a%26b`,
        method: 'get',
        maxRedirects: 0,
        headers: expect.objectContaining({ Authorization: 'Bearer test' }),
      })
    );
  });

  it.each([
    { service: 'unknown' },
    { path: '/projects/lab-project-other' },
    { path: '/projects/other:delete' },
    { service: 'iam', path: '/projects/-/serviceAccounts' },
    { service: 'iam', method: 'POST', path: '/projects/lab-project/serviceAccounts/test/keys' },
    {
      service: 'secretManager',
      path: '/projects/lab-project/secrets/sample/versions/latest:access',
    },
    { service: 'storage', path: '/b/example/o/object' },
    { service: 'storage', path: '/b', query: { project: 'other' } },
    { service: 'constructor' },
    { headers: { Authorization: 'override' } },
    { query: { access_token: 'override' } },
    { query: { alt: 'media' } },
    { path: '//example.org' },
    { path: '/projects/../other' },
    { path: '/%2e%2e/other' },
    { path: '/projects?key=x' },
    { method: 'GET', body: { role: 'roles/owner' } },
    { method: 'DELETE', body: { role: 'roles/owner' } },
    { method: 'POST', body: { privateKey: 'leak-me' } },
    { method: 'POST', body: { nested: { client_secret: 'leak-me' } } },
    { method: 'POST', body: JSON.stringify({ access_token: 'leak-me' }) },
    { method: 'POST', body: { huge: 'x'.repeat(300 * 1024) } },
  ])('rejects unsupported input %# before dispatch', async (override) => {
    await expect(
      GoogleCloud.actions.request.handler(ctx, {
        service: 'resourceManager',
        path: '/projects/lab-project',
        ...override,
      })
    ).rejects.toThrow();
    expect(adapter).not.toHaveBeenCalled();
  });

  it('declares scope destroy on the one request action, since it can run any method', () => {
    expect(GoogleCloud.actions.request).toMatchObject({ isTool: false, scope: 'destroy' });
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'] as const)(
    'sends %s with a JSON body to the selected service',
    async (method) => {
      adapter.mockResolvedValue({
        status: 200,
        headers: { 'content-type': 'application/json' },
        data: {},
      });
      const body =
        method === 'DELETE' ? undefined : { role: 'roles/viewer', members: ['user:a@b.com'] };
      await GoogleCloud.actions.request.handler(ctx, {
        service: 'resourceManager',
        method,
        path: '/projects/lab-project:setIamPolicy',
        body,
      });
      expect(adapter).toHaveBeenCalledWith(
        expect.objectContaining({
          method: method.toLowerCase(),
          url: 'https://cloudresourcemanager.googleapis.com/v3/projects/lab-project:setIamPolicy',
          ...(body ? { data: JSON.stringify(body) } : {}),
        })
      );
    }
  );

  it.each(['123', '456', undefined])(
    'checks bucket ownership before dispatch (%s)',
    async (projectNumber) => {
      adapter
        .mockResolvedValueOnce({ status: 200, headers: {}, data: project })
        .mockResolvedValueOnce({ status: 200, headers: {}, data: { projectNumber } })
        .mockResolvedValueOnce({ status: 200, headers: {}, data: {} });
      const request = GoogleCloud.actions.request.handler(ctx, {
        service: 'storage',
        path: '/b/test-bucket',
        method: 'PATCH',
        body: { versioning: { enabled: true } },
      });
      if (projectNumber === '123') {
        await expect(request).resolves.toMatchObject({ status: 200 });
        expect(adapter.mock.calls[2][0].method).toBe('patch');
      } else {
        await expect(request).rejects.toThrow('does not belong');
        expect(adapter).toHaveBeenCalledTimes(2);
      }
    }
  );

  it('filters nested sensitive response fields', async () => {
    adapter.mockResolvedValue({
      status: 200,
      headers: { 'content-type': 'application/json' },
      data: {
        name: 'projects/lab/serviceAccounts/x/keys/1',
        privateKeyData: 'test-only',
        items: [{ payload: { data: 'private' }, metadata: { items: [] } }],
        keyAlgorithm: 'KEY_ALG_RSA_2048',
        nested: { accessToken: 'super-secret-token', fine: 'keep-me' },
      },
    });
    const result = await GoogleCloud.actions.request.handler(ctx, {
      service: 'iam',
      path: '/projects/lab-project/serviceAccounts/x/keys',
    });
    expect(result.data).toEqual({
      name: 'projects/lab/serviceAccounts/x/keys/1',
      privateKeyData: '[REDACTED]',
      items: [{ payload: '[REDACTED]', metadata: '[REDACTED]' }],
      keyAlgorithm: 'KEY_ALG_RSA_2048',
      nested: {
        accessToken: '[REDACTED]',
        fine: 'keep-me',
      },
    });
  });

  it('reports a denial without returning the Axios request or error body', async () => {
    adapter.mockRejectedValue({
      isAxiosError: true,
      response: { status: 403, data: 'private' },
    });
    await expect(
      GoogleCloud.actions.request.handler(ctx, {
        service: 'resourceManager',
        path: '/projects/lab-project',
      })
    ).rejects.toThrow(/^Google API request failed \(HTTP 403\)\.$/);
  });
});
