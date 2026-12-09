/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { getApiBase, pushFilter, readPage, vendorErrorText, xdrPost, xdrRequest } from './client';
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
    expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).not.toContain('signed');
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
});
