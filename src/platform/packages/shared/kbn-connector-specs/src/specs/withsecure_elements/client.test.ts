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
import type { ActionContext } from '../../connector_spec';
import { itemOf, withSecureRequest } from './client';
import {
  API,
  DEVICE_ID,
  httpError,
  INCIDENT_NOT_FOUND,
  INCIDENT_UPDATED,
  makeCtx,
  OPERATION_ACCEPTED,
  OPERATION_REFUSED,
  UNAUTHORIZED,
} from './test_helpers';

const read = { method: 'GET', path: '/whoami/v1/whoami' } as const;

describe('WithSecure Elements client', () => {
  it('sends one request and returns the body of the answer', async () => {
    const { ctx, calls } = makeCtx(() => ({ items: [] }));
    await expect(
      withSecureRequest(ctx, { ...read, params: { limit: 1 }, data: { a: 1 } })
    ).resolves.toEqual({ items: [] });
    expect(calls).toEqual([
      expect.objectContaining({
        method: 'GET',
        url: `${API}/whoami/v1/whoami`,
        params: { limit: 1 },
        data: { a: 1 },
        headers: { Accept: 'application/json' },
      }),
    ]);
  });

  it('repeats the name of a parameter that has several values', async () => {
    const { ctx, calls } = makeCtx();
    const params = { status: ['new', 'closed'], limit: 20, archived: false, anchor: undefined };
    await withSecureRequest(ctx, { method: 'GET', path: '/incidents/v1/incidents', params });
    expect(axios.getUri(calls[0])).toBe(
      `${API}/incidents/v1/incidents?status=new&status=closed&limit=20&archived=false`
    );
  });

  it.each([
    ['GET', undefined],
    ['POST', 0],
    ['PATCH', 0],
  ] as const)('sends a %s with maxRedirects %s', async (method, maxRedirects) => {
    const { ctx, calls } = makeCtx();
    await withSecureRequest(ctx, { method, path: '/x' });
    expect(calls[0].maxRedirects).toBe(maxRedirects);
  });

  it.each([
    [401, UNAUTHORIZED, ': Unauthorized. (transactionId 0000-someTransactionId)'],
    [
      400,
      {
        message: 'Invalid request parameter. Check details.',
        code: 400004,
        transactionId: '0000-someTransactionId',
        details: { limit: 'required value between 1 and 200' },
      },
      ': Invalid request parameter. Check details. {"limit":"required value between 1 and 200"} (transactionId 0000-someTransactionId)',
    ],
    [
      400,
      { message: 'x'.repeat(600), code: 400000, transactionId: '0000-1' },
      `: ${'x'.repeat(500)} (transactionId 0000-1)`,
    ],
    [502, '<html>Bad gateway</html>', ''],
    [500, undefined, ''],
    [503, null, ''],
    [502, { error: { code: 502 } }, ''],
  ])('keeps the HTTP %s error and adds what WithSecure says', async (status, data, suffix) => {
    const error = httpError(status, data);
    const { ctx, calls } = makeCtx(() => {
      throw error;
    });
    await expect(withSecureRequest(ctx, read)).rejects.toBe(error);
    expect(error.message).toBe(`Request failed with status code ${status}${suffix}`);
    expect(calls).toHaveLength(1);
  });

  it('leaves an error without an answer as it is', async () => {
    const error = new Error('socket hang up');
    const { ctx } = makeCtx(() => {
      throw error;
    });
    await expect(withSecureRequest(ctx, read)).rejects.toBe(error);
    expect(error.message).toBe('socket hang up');
  });

  // Real axios against a local server, because axios checks the status of the answer.
  describe('status of the answer to a change', () => {
    let server: http.Server;
    let status: number;

    beforeAll(async () => {
      server = http.createServer((_req, res) => {
        res.writeHead(status, { 'content-type': 'text/html' });
        res.end('<html><title>Sign in</title></html>');
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    });

    afterAll(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    const send = (expectedStatus?: number) => {
      const client = axios.create({ adapter: 'http', proxy: false });
      const { port } = server.address() as AddressInfo;
      const request = (config: AxiosRequestConfig) =>
        client.request({ ...config, url: `http://127.0.0.1:${port}` });
      return withSecureRequest({ client: { request } } as unknown as ActionContext, {
        method: expectedStatus ? 'POST' : 'GET',
        path: '/x',
        expectedStatus,
      });
    };

    it('accepts the status that WithSecure documents', async () => {
      status = 207;
      await expect(send(207)).resolves.toContain('Sign in');
    });

    it('refuses a page that answers 200 in its place', async () => {
      status = 200;
      await expect(send(207)).rejects.toThrow('Request failed with status code 200');
    });

    it('still refuses the error status of a read', async () => {
      status = 403;
      await expect(send()).rejects.toThrow('Request failed with status code 403');
    });
  });

  describe('itemOf', () => {
    it('returns the only item with the transaction ID', () => {
      expect(itemOf(OPERATION_ACCEPTED, 202)).toEqual({
        target: DEVICE_ID,
        status: 202,
        operationId: '7243413413490181',
        transactionId: '0000-abcdef-1234',
      });
      expect(itemOf(INCIDENT_UPDATED, 204)).toMatchObject({ status: 204 });
    });

    it.each([
      [
        OPERATION_REFUSED,
        202,
        'WithSecure refused the request with status 400: Requested device is in invalid state. State: inactive (transactionId 0000-abcdef-1234)',
      ],
      [
        INCIDENT_NOT_FOUND,
        204,
        'WithSecure refused the request with status 404: Incident ID not found (transactionId 0000-d1467e4907a54c90)',
      ],
      [
        { multistatus: [{ target: DEVICE_ID, status: 500 }], transactionId: '0000-1' },
        202,
        'WithSecure refused the request with status 500: no details (transactionId 0000-1)',
      ],
    ])('fails when the item of %j is refused', (answer, acceptedStatus, message) => {
      expect(() => itemOf(answer, acceptedStatus)).toThrow(message);
    });

    it.each([[{ multistatus: [], transactionId: '0000-1' }], [{ transactionId: '0000-1' }]])(
      'fails when the answer %j gives no status for the target',
      (answer) => {
        expect(() => itemOf(answer, 202)).toThrow(
          'WithSecure gave no status for the request, so it is not confirmed (transactionId 0000-1)'
        );
      }
    );
  });
});
