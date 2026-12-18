/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  GoogleWorkspaceApiError,
  REQUEST_TIMEOUT_MS,
  arrayField,
  effectiveTimeout,
  compactParams,
  directoryPath,
  googleRequest,
  nextPageToken,
  nonBlank,
  withoutBookkeeping,
} from './client';
import type { GoogleRequestOptions } from './client';
import { API_URL, createContext, googleError, httpError } from './test_helpers';

const get = (overrides: Partial<GoogleRequestOptions> = {}): GoogleRequestOptions => ({
  method: 'GET',
  path: '/admin/directory/v1/users/jdoe%40example.com',
  ...overrides,
});

describe('Google Workspace Admin client', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('small helpers', () => {
    it('nonBlank treats whitespace-only strings as not set', () => {
      expect(nonBlank('  ')).toBeUndefined();
      expect(nonBlank(undefined)).toBeUndefined();
      expect(nonBlank(' a ')).toBe('a');
    });

    it('compactParams drops unset entries and keeps false and 0', () => {
      expect(compactParams({ a: undefined, b: false, c: 0, d: 'x' })).toEqual({
        b: false,
        c: 0,
        d: 'x',
      });
    });

    it('arrayField returns [] when Google omits the field', () => {
      expect(arrayField({}, 'items')).toEqual([]);
      expect(arrayField('', 'items')).toEqual([]);
      expect(arrayField({ items: [1] }, 'items')).toEqual([1]);
    });

    it('nextPageToken ignores a missing or empty token', () => {
      expect(nextPageToken({})).toBeUndefined();
      expect(nextPageToken({ nextPageToken: '' })).toBeUndefined();
      expect(nextPageToken({ nextPageToken: 'abc' })).toBe('abc');
    });

    it('withoutBookkeeping removes kind and etag only', () => {
      expect(withoutBookkeeping({ kind: 'k', etag: 'e', id: '1' })).toEqual({ id: '1' });
    });

    it.each(['.', '..'])('directoryPath refuses the dot segment %s', (segment) => {
      expect(() => directoryPath('groups', 'g@example.com', 'members', segment)).toThrow(
        'is not a valid identifier'
      );
    });

    it('directoryPath encodes every caller value', () => {
      expect(directoryPath('users', 'a/b?c#d@example.com', 'tokens')).toBe(
        '/admin/directory/v1/users/a%2Fb%3Fc%23d%40example.com/tokens'
      );
    });
  });

  describe('googleRequest', () => {
    it('sends the request below the API URL with a timeout and no redirects', async () => {
      const { ctx, request } = createContext();
      request.mockResolvedValue({ status: 200, data: { id: '1' } });
      await expect(googleRequest(ctx, get({ params: { a: 1 } }))).resolves.toEqual({
        status: 200,
        data: { id: '1' },
      });
      expect(request).toHaveBeenCalledWith({
        method: 'GET',
        url: `${API_URL}/admin/directory/v1/users/jdoe%40example.com`,
        params: { a: 1 },
        data: undefined,
        timeout: REQUEST_TIMEOUT_MS,
        maxRedirects: 0,
      });
    });

    it.each([
      ['a lower Actions timeout', 10_000, 10_000],
      ['a higher Actions timeout', 120_000, REQUEST_TIMEOUT_MS],
      ['no Actions timeout', undefined, REQUEST_TIMEOUT_MS],
      ['a zero Actions timeout', 0, REQUEST_TIMEOUT_MS],
    ])('caps the request timeout with %s', async (_name, configured, expected) => {
      const { ctx, request } = createContext();
      Object.assign(ctx.client, { defaults: { timeout: configured } });
      request.mockResolvedValue({ status: 200, data: {} });
      await googleRequest(ctx, get());
      expect(request.mock.calls[0][0].timeout).toBe(expected);
      expect(effectiveTimeout(configured)).toBe(expected);
    });

    it.each([
      ['a read', 'GET', httpError(429)],
      ['a read', 'GET', httpError(503)],
      ['a read', 'GET', googleError(403, 'Quota exceeded', 'quotaExceeded')],
      ['a change', 'PUT', httpError(429)],
      ['a change', 'POST', httpError(500)],
    ] as const)('sends %s once and does not retry %#', async (_label, method, failure) => {
      const { ctx, request } = createContext();
      request.mockRejectedValue(failure);
      await expect(googleRequest(ctx, get({ method }))).rejects.toThrow(GoogleWorkspaceApiError);
      expect(request).toHaveBeenCalledTimes(1);
    });

    it('keeps the status and headers on the error for the actions executor', async () => {
      const { ctx, request } = createContext();
      request.mockRejectedValue(
        httpError(
          429,
          { error: { code: 429, message: 'Too many requests' } },
          { 'retry-after': '30' }
        )
      );
      const error = await googleRequest(ctx, get()).catch((e) => e);
      expect(error).toBeInstanceOf(GoogleWorkspaceApiError);
      expect(error.response).toEqual({ status: 429, headers: { 'retry-after': '30' } });
    });

    it.each([400, 401, 403, 404, 409, 412, 429, 500, 503])(
      'reports %s with the status and Google message',
      async (status) => {
        const { ctx, request } = createContext();
        request.mockRejectedValue(googleError(status, 'Bad thing', 'reason'));
        const error = await googleRequest(ctx, get()).catch((e) => e);
        expect(error.message).toBe(`Google Workspace API error (${status}): Bad thing`);
        expect(error.response.status).toBe(status);
        expect(request).toHaveBeenCalledTimes(1);
      }
    );

    it.each([
      ['no error envelope', {}],
      ['an HTML page', '<html>Bad gateway</html>'],
      ['an envelope with a non-array errors field', { error: { errors: 'x' } }],
    ])('falls back to the HTTP message for %s', async (_name, data) => {
      const { ctx, request } = createContext();
      request.mockRejectedValue(httpError(502, data));
      await expect(googleRequest(ctx, get())).rejects.toThrow(
        'Google Workspace API error (502): Request failed with status code 502'
      );
    });

    it('rethrows an error without a response unchanged', async () => {
      const { ctx, request } = createContext();
      const failure = new Error('socket hang up');
      request.mockRejectedValue(failure);
      await expect(googleRequest(ctx, get())).rejects.toBe(failure);
      expect(request).toHaveBeenCalledTimes(1);
    });

    it('does not put the access token in an error message', async () => {
      const { ctx, request } = createContext();
      request.mockRejectedValue(googleError(401, 'Invalid Credentials', 'authError'));
      const error = await googleRequest(ctx, get()).catch((e) => e);
      expect(error.message).not.toContain('ya29.test-token');
    });
  });
});
