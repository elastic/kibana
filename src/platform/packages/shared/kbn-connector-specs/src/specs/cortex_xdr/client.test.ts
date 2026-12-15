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
import axios, { AxiosError } from 'axios';
import type { ActionContext } from '../../connector_spec';
import {
  endpointIdFilter,
  expectTrue,
  getApiBase,
  pushFilter,
  readPage,
  vendorErrorText,
  xdrPost,
  xdrRequest,
} from './client';
import type { Filter } from './client';

const API_URL = 'https://api-mytenant.xdr.us.paloaltonetworks.com';
const BASE = `${API_URL}/public_api/v1`;

const httpError = (status: number, data: unknown = {}, headers: Record<string, string> = {}) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    config: { headers: { Authorization: 'signed' } },
    response: { status, data, headers },
  });

const createContext = (apiUrl: string = API_URL) => {
  const request = jest.fn();
  const ctx = {
    client: { request },
    config: { apiUrl },
    log: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
  } as unknown as ActionContext;
  return { ctx, request };
};

describe('Cortex XDR client', () => {
  it('appends the public API prefix to the configured URL, with or without a slash', () => {
    expect(getApiBase(createContext().ctx)).toBe(BASE);
    expect(getApiBase(createContext(`${API_URL}/`).ctx)).toBe(BASE);
  });

  it('sends one request with the request_data envelope and no own timeout or redirect setting', async () => {
    const { ctx, request } = createContext();
    request.mockResolvedValueOnce({ status: 200, data: { reply: { ok: true } } });
    await expect(xdrPost(ctx, '/endpoints/get_policy', { endpoint_id: 'e1' })).resolves.toEqual({
      reply: { ok: true },
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0]).toEqual({
      method: 'POST',
      url: `${BASE}/endpoints/get_policy`,
      data: { request_data: { endpoint_id: 'e1' } },
    });
  });

  it('sends a GET without a body', async () => {
    const { ctx, request } = createContext();
    request.mockResolvedValueOnce({ status: 200, data: [] });
    await xdrRequest(ctx, { method: 'GET', path: '/case/artifacts/7/' });
    expect(request.mock.calls[0][0]).toEqual({ method: 'GET', url: `${BASE}/case/artifacts/7/` });
  });

  it('throws a failed request once, with the vendor text and the status on error.response', async () => {
    const { ctx, request } = createContext();
    request.mockRejectedValueOnce(
      httpError(403, { reply: { err_msg: 'Forbidden', err_extra: 'missing permission' } })
    );
    const error = (await xdrPost(ctx, '/case/search', {}).catch((e: unknown) => e)) as Error & {
      response: unknown;
    };
    expect(request).toHaveBeenCalledTimes(1);
    expect(error.message).toBe(
      'Cortex XDR request to /case/search failed (HTTP 403): Forbidden missing permission'
    );
    expect(error.response).toEqual({
      status: 403,
      headers: {},
      data: { reply: { err_msg: 'Forbidden', err_extra: 'missing permission' } },
    });
    expect(error).not.toHaveProperty('config');
  });

  it('shows a body without err_msg or err_extra as it is, and nothing when there is no body', async () => {
    const { ctx, request } = createContext();
    request.mockRejectedValueOnce(httpError(400, { detail: 'request_data: field required' }));
    request.mockRejectedValueOnce(httpError(400, ''));
    const fail = () => xdrPost(ctx, '/indicators/insert_jsons', {}).catch((e: Error) => e.message);
    await expect(fail()).resolves.toBe(
      'Cortex XDR request to /indicators/insert_jsons failed (HTTP 400): {"detail":"request_data: field required"}'
    );
    await expect(fail()).resolves.toBe(
      'Cortex XDR request to /indicators/insert_jsons failed (HTTP 400)'
    );
  });

  it('keeps the vendor body of a 500 on error.response and nothing of the signed request', async () => {
    const { ctx, request } = createContext();
    const body = { reply: { err_code: 500, err_msg: 'file_path param is missing' } };
    request.mockRejectedValueOnce(
      Object.assign(httpError(500, body), { request: { _header: 'Authorization: signed' } })
    );
    const error = (await xdrPost(ctx, '/quarantine/status', {}).catch((e) => e)) as Error & {
      response: { data: unknown };
    };
    expect(error.response.data).toEqual(body);
    expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).not.toContain('signed');
    expect(error).not.toHaveProperty('request');
    expect(error).not.toHaveProperty('cause');
  });

  it.each([429, 500, 503])('does not retry HTTP %s', async (status) => {
    const { ctx, request } = createContext();
    request.mockRejectedValueOnce(httpError(status));
    await expect(xdrPost(ctx, '/case/search', {})).rejects.toMatchObject({
      response: { status },
    });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('names the tenant rate limit on HTTP 429', async () => {
    const { ctx, request } = createContext();
    request.mockRejectedValueOnce(httpError(429));
    await expect(xdrPost(ctx, '/case/search', {})).rejects.toThrow(
      'the tenant allows 10 API requests per second'
    );
  });

  it('throws a new error without the signed request when no answer came back', async () => {
    const { ctx, request } = createContext();
    request.mockRejectedValueOnce(
      Object.assign(new Error('timeout of 1000ms exceeded'), {
        isAxiosError: true,
        code: 'ECONNABORTED',
        config: { headers: { Authorization: 'signed' } },
        request: { _header: 'Authorization: signed' },
      })
    );
    const error = (await xdrPost(ctx, '/case/search', {}).catch((e) => e)) as Error;
    expect(error.message).toBe('Cortex XDR request to /case/search got no answer (ECONNABORTED)');
    expect(error).toHaveProperty('code', 'ECONNABORTED');
    expect(error).not.toHaveProperty('response');
    expect(Object.getOwnPropertyNames(error).sort()).toEqual(['code', 'message', 'stack']);
    expect(error).not.toHaveProperty('config');
    expect(error).not.toHaveProperty('request');
    expect(error).not.toHaveProperty('cause');
  });

  it('keeps the size-limit text of a response that is too large, without the signed request', async () => {
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ reply: { results: { data: 'x'.repeat(2048) } } }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const { port } = server.address() as AddressInfo;
      const { ctx, request } = createContext(`http://127.0.0.1:${port}`);
      // Real Axios with the Node adapter and a small response limit, like the actions client.
      const client = axios.create({ adapter: 'http', proxy: false, maxContentLength: 1024 });
      request.mockImplementation((config) =>
        client.request({
          ...config,
          headers: { 'x-xdr-auth-id': 'auth-id-4242', Authorization: 'signed-key-hash' },
        })
      );
      const error = (await xdrPost(ctx, '/xql/get_query_results', {}).catch((e) => e)) as Error;
      expect(error.message).toBe(
        'Cortex XDR response to /xql/get_query_results is too large: maxContentLength size of 1024 exceeded. Ask for fewer rows (a lower maxResults or limit, or a narrower filter).'
      );
      expect(error).toHaveProperty('code', AxiosError.ERR_BAD_RESPONSE);
      expect(Object.getOwnPropertyNames(error).sort()).toEqual(['code', 'message', 'stack']);
      const serialized = JSON.stringify(error, Object.getOwnPropertyNames(error));
      expect(serialized).not.toContain('signed-key-hash');
      expect(serialized).not.toContain('auth-id-4242');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('keeps the no-answer message for any other request without a response', async () => {
    const { ctx, request } = createContext();
    const config = { headers: { Authorization: 'signed' } } as unknown as ConstructorParameters<
      typeof AxiosError
    >[2];
    request.mockRejectedValueOnce(new AxiosError('socket hang up', 'ECONNRESET', config));
    const error = (await xdrPost(ctx, '/case/search', {}).catch((e) => e)) as Error;
    expect(error.message).toBe('Cortex XDR request to /case/search got no answer (ECONNRESET)');
    expect(error).toHaveProperty('code', 'ECONNRESET');
    expect(Object.getOwnPropertyNames(error).sort()).toEqual(['code', 'message', 'stack']);
  });

  it('reads the vendor error text from reply or the top level and shortens long text', () => {
    expect(vendorErrorText({ reply: { err_msg: 'a', err_extra: 'b' } })).toBe('a b');
    expect(vendorErrorText({ err_msg: 'top' })).toBe('top');
    expect(vendorErrorText('x'.repeat(600))).toHaveLength(503);
  });

  it('adds a filter only when a value was given', () => {
    const filters: Filter[] = [];
    pushFilter(filters, 'a', 'in', undefined);
    pushFilter(filters, 'b', 'in', []);
    pushFilter(filters, 'c', 'in', ['x']);
    expect(filters).toEqual([{ field: 'c', operator: 'in', value: ['x'] }]);
  });

  describe('readPage', () => {
    const page = (ctx: ActionContext, searchFrom: number, maxResults: number) =>
      readPage<{ reply: { total_count?: number; rows: unknown[] } }>(ctx, {
        path: '/audits/management_logs',
        requestData: { filters: [] },
        searchFrom,
        maxResults,
        itemsOf: (body) => body.reply.rows,
        totalOf: (body) => body.reply.total_count,
      });

    it('reads one page and returns the offset of the next one', async () => {
      const { ctx, request } = createContext();
      const rows = Array.from({ length: 100 }, (_, i) => ({ i }));
      request.mockResolvedValueOnce({ status: 200, data: { reply: { total_count: 250, rows } } });
      const result = await page(ctx, 100, 100);
      expect(request).toHaveBeenCalledTimes(1);
      expect(request.mock.calls[0][0].data).toEqual({
        request_data: { filters: [], search_from: 100, search_to: 200 },
      });
      expect(result.items).toHaveLength(100);
      expect(result.nextSearchFrom).toBe(200);
    });

    it.each([
      ['a short page', 3, 250],
      ['the vendor total', 10, 10],
    ])('returns nextSearchFrom null at %s', async (_case, length, total) => {
      const { ctx, request } = createContext();
      const rows = Array.from({ length }, (_, i) => ({ i }));
      request.mockResolvedValueOnce({ status: 200, data: { reply: { total_count: total, rows } } });
      await expect(page(ctx, 0, 10)).resolves.toMatchObject({ nextSearchFrom: null });
    });
  });
  describe('state-changing requests', () => {
    const change = { action: 'scanEndpoint', check: 'getActionStatus' };

    it('adds the dispatched warning to a 5xx answer and keeps the status', async () => {
      const { ctx, request } = createContext();
      request.mockRejectedValueOnce(httpError(503, { reply: { err_msg: 'busy' } }));
      const error = (await xdrPost(ctx, '/endpoints/scan', {}, change).catch((e) => e)) as Error & {
        response?: unknown;
      };
      expect(error.message).toBe(
        'Cortex XDR request to /endpoints/scan failed (HTTP 503): busy. The request may already have been dispatched: check getActionStatus before sending it again.'
      );
      expect(error.response).toEqual({
        status: 503,
        headers: {},
        data: { reply: { err_msg: 'busy' } },
      });
      expect(error).not.toHaveProperty('config');
      expect(request).toHaveBeenCalledTimes(1);
    });

    it('names the action when no answer came back', async () => {
      const { ctx, request } = createContext();
      request.mockRejectedValueOnce(
        Object.assign(new Error('socket hang up'), {
          isAxiosError: true,
          code: 'ECONNRESET',
          config: { headers: { Authorization: 'signed' } },
        })
      );
      const error = (await xdrPost(ctx, '/endpoints/scan', {}, change).catch((e) => e)) as Error & {
        response?: unknown;
      };
      expect(error.message).toBe(
        'scanEndpoint may already have been dispatched: Cortex XDR did not answer (ECONNRESET). Check getActionStatus before sending it again.'
      );
      expect(error).not.toHaveProperty('config');
      expect(request).toHaveBeenCalledTimes(1);
    });

    it('keeps the size-limit text and adds the dispatched warning to a reply that is too large', async () => {
      const server = http.createServer((_req, res) => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ reply: { data: 'x'.repeat(2048) } }));
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      try {
        const { port } = server.address() as AddressInfo;
        const { ctx, request } = createContext(`http://127.0.0.1:${port}`);
        const client = axios.create({ adapter: 'http', proxy: false, maxContentLength: 1024 });
        request.mockImplementation((config) =>
          client.request({ ...config, headers: { Authorization: 'signed-key-hash' } })
        );
        const error = (await xdrPost(ctx, '/endpoints/scan', {}, change).catch((e) => e)) as Error;
        expect(error.message).toBe(
          'Cortex XDR response to /endpoints/scan is too large: maxContentLength size of 1024 exceeded. Ask for fewer rows (a lower maxResults or limit, or a narrower filter). scanEndpoint may already have been dispatched: check getActionStatus before sending it again.'
        );
        expect(error.message).toMatch(/maxContentLength size of (\d+) exceeded/);
        expect(Object.getOwnPropertyNames(error).sort()).toEqual(['code', 'message', 'stack']);
        expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).not.toContain('signed');
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });

    it('leaves 4xx and 429 answers as they are', async () => {
      const { ctx, request } = createContext();
      request.mockRejectedValueOnce(httpError(400, { reply: { err_msg: 'bad' } }));
      await expect(xdrPost(ctx, '/endpoints/scan', {}, change)).rejects.toThrow(
        /^Cortex XDR request to \/endpoints\/scan failed \(HTTP 400\): bad$/
      );
      request.mockRejectedValueOnce(httpError(429));
      await expect(xdrPost(ctx, '/endpoints/scan', {}, change)).rejects.toThrow(
        /^Cortex XDR rate limit reached \(HTTP 429\)/
      );
    });
  });

  it('accepts only a true answer as a confirmed change', () => {
    expect(() => expectTrue(true, 'addEndpointTag')).not.toThrow();
    expect(() => expectTrue({ reply: true }, 'addEndpointTag')).not.toThrow();
    expect(() => expectTrue(false, 'addEndpointTag')).toThrow(
      'addEndpointTag: Cortex XDR did not confirm the change: false'
    );
    expect(() => expectTrue({ reply: { err_msg: 'no' } }, 'addEndpointTag')).toThrow(
      'addEndpointTag: Cortex XDR did not confirm the change: no'
    );
  });

  it('builds the endpoint id filter', () => {
    expect(endpointIdFilter(['e1', 'e2'])).toEqual([
      { field: 'endpoint_id_list', operator: 'in', value: ['e1', 'e2'] },
    ]);
  });
});
