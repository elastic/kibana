/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import http from 'http';
import type { AddressInfo } from 'net';
import type { AxiosRequestConfig } from 'axios';
import axios from 'axios';
import type { KeycloakRequest } from './client';
import { keycloakRequest } from './client';
import { answer, BRIEF_USER, httpError, mockCtx, NO_CONTENT, REALM_URL } from './test_helpers';

const read = { method: 'GET', path: '/users' } as const;

describe('keycloakRequest', () => {
  it.each([
    ['https://keycloak.example.com', 'kbn-test', 'https://keycloak.example.com', 'kbn-test'],
    ['https://keycloak.example.com/', 'kbn-test', 'https://keycloak.example.com', 'kbn-test'],
    [
      'https://keycloak.example.com:8443/auth//',
      'Test Realm é',
      'https://keycloak.example.com:8443/auth',
      'Test%20Realm%20%C3%A9',
    ],
  ])('calls the admin API of %s for the realm %s', async (url, realm, base, segment) => {
    const request = jest.fn().mockResolvedValue(answer([]));
    await keycloakRequest(mockCtx(request, { url, realm }), read);
    expect(request.mock.calls[0][0].url).toBe(`${base}/admin/realms/${segment}/users`);
  });

  it('sends one request that follows no redirect, and returns the body', async () => {
    const request = jest.fn().mockResolvedValue(answer([BRIEF_USER]));
    await expect(
      keycloakRequest(mockCtx(request), { ...read, params: { max: 1 } })
    ).resolves.toEqual([BRIEF_USER]);
    expect(request.mock.calls).toEqual([
      [expect.objectContaining({ method: 'GET', params: { max: 1 }, maxRedirects: 0 })],
    ]);
  });

  it('sends the body of a change', async () => {
    const request = jest.fn().mockResolvedValue(NO_CONTENT);
    const data = { enabled: false };
    await keycloakRequest(mockCtx(request), { method: 'PUT', path: '/users/1', data });
    expect(request.mock.calls[0][0]).toMatchObject({ method: 'PUT', data, maxRedirects: 0 });
  });

  it('repeats the name of a list parameter', async () => {
    const request = jest.fn().mockResolvedValue(answer([]));
    const params = { type: ['LOGIN', 'LOGIN_ERROR'], user: undefined, max: 2 };
    await keycloakRequest(mockCtx(request), { method: 'GET', path: '/events', params });
    expect(axios.getUri(request.mock.calls[0][0])).toBe(
      `${REALM_URL}/events?type=LOGIN&type=LOGIN_ERROR&max=2`
    );
  });

  it.each([
    [401, { error: 'HTTP 401 Unauthorized' }, 'HTTP 401 Unauthorized'],
    [404, { error: 'User not found' }, 'User not found'],
    [
      400,
      { error: 'unknown_error', error_description: 'Cannot parse the JSON' },
      'Cannot parse the JSON',
    ],
    [
      400,
      {
        field: 'department',
        errorMessage: 'error-user-attribute-required',
        params: ['department'],
      },
      'department: error-user-attribute-required',
    ],
    [
      400,
      {
        errors: [
          { field: 'site', errorMessage: 'error-user-attribute-required', params: ['site'] },
          {
            field: 'department',
            errorMessage: 'error-user-attribute-required',
            params: ['department'],
          },
        ],
      },
      'site: error-user-attribute-required, department: error-user-attribute-required',
    ],
    [
      400,
      { errorMessage: 'Provided invalid required actions' },
      'Provided invalid required actions',
    ],
  ])('keeps the HTTP %s error and adds the message of %j', async (status, data, message) => {
    const error = httpError(status, data);
    const request = jest.fn().mockRejectedValue(error);
    await expect(keycloakRequest(mockCtx(request), read)).rejects.toBe(error);
    expect(error.message).toBe(`Request failed with status code ${status}: ${message}`);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('cuts a long message', async () => {
    const error = httpError(500, { error: 'x'.repeat(600) });
    const request = jest.fn().mockRejectedValue(error);
    await expect(keycloakRequest(mockCtx(request), read)).rejects.toBe(error);
    expect(error.message).toBe(`Request failed with status code 500: ${'x'.repeat(500)}`);
  });

  it.each([
    ['an empty body', httpError(500, '')],
    ['an HTML page', httpError(404, '<html><body><h1>Resource not found</h1></body></html>')],
    ['the error of another API', httpError(502, { error: { code: 502 }, errors: 'Bad gateway' })],
    ['no response', new Error('socket hang up')],
  ])('leaves an error with %s unchanged', async (_label, error) => {
    const { message } = error;
    const request = jest.fn().mockRejectedValue(error);
    await expect(keycloakRequest(mockCtx(request), read)).rejects.toBe(error);
    expect(error.message).toBe(message);
  });

  // Real axios against a local server, because axios checks the status of the answer.
  describe('status of the answer', () => {
    const SIGN_IN_PAGE = '<html><title>Sign in</title></html>';
    let server: http.Server;
    let status: number;

    beforeAll(async () => {
      server = http.createServer((_req, res) => {
        res.writeHead(status, { 'content-type': 'text/html' });
        res.end(status === 204 ? undefined : SIGN_IN_PAGE);
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    });

    afterAll(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    const send = (method: KeycloakRequest['method']) => {
      // The Node adapter that the actions plugin uses.
      const client = axios.create({ adapter: 'http', proxy: false });
      const request = jest.fn((config: AxiosRequestConfig) => client.request(config));
      const { port } = server.address() as AddressInfo;
      return keycloakRequest(mockCtx(request, { url: `http://127.0.0.1:${port}` }), {
        method,
        path: '/users/1',
      });
    };

    it.each(['PUT', 'POST', 'DELETE'] as const)('accepts 204 for a %s', async (method) => {
      status = 204;
      await expect(send(method)).resolves.toBe('');
    });

    it.each(['PUT', 'POST', 'DELETE'] as const)(
      'refuses a page that answers 200 to a %s',
      async (method) => {
        status = 200;
        await expect(send(method)).rejects.toThrow('Request failed with status code 200');
      }
    );

    it('still refuses an error status for a read', async () => {
      status = 403;
      await expect(send('GET')).rejects.toThrow('Request failed with status code 403');
    });
  });
});
