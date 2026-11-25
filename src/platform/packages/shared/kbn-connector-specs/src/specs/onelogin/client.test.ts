/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AxiosInstance } from 'axios';
import type { ActionContext } from '../../connector_spec';
import {
  assertV1Success,
  clock,
  formatOneLoginError,
  getBaseUrl,
  getHeader,
  getRetryDelayMs,
  getVendorMessage,
  MAX_ATTEMPTS,
  MAX_RETRY_DELAY_MS,
  OneLoginApiError,
  oneLoginRequest,
  REQUEST_TIMEOUT_MS,
  TOTAL_BUDGET_MS,
} from './client';

const httpError = (status: number, data?: unknown, headers: Record<string, string> = {}) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    response: { status, data, headers },
  });

const makeContext = (config: Record<string, unknown> = { subdomain: 'acme' }) => {
  const request = jest.fn();
  const ctx = {
    client: { request } as unknown as AxiosInstance,
    config,
    log: { debug: jest.fn() },
  } as unknown as ActionContext;
  return { ctx, request };
};

describe('getBaseUrl', () => {
  it.each([
    [{ subdomain: 'acme' }, 'https://acme.onelogin.com'],
    [{ subdomain: '  Acme-Corp ' }, 'https://acme-corp.onelogin.com'],
    [{ subdomain: 'a1' }, 'https://a1.onelogin.com'],
    [{ subdomain: 'acme', apiUrl: 'https://api.example.com' }, 'https://api.example.com'],
    [{ subdomain: 'acme', apiUrl: 'https://api.example.com/' }, 'https://api.example.com'],
    [{ subdomain: 'acme', apiUrl: '' }, 'https://acme.onelogin.com'],
    [{ subdomain: 'acme', apiUrl: 'http://localhost:18080' }, 'http://localhost:18080'],
    [{ subdomain: 'acme', apiUrl: 'http://127.0.0.1:8080' }, 'http://127.0.0.1:8080'],
    [{ subdomain: 'acme', apiUrl: 'http://[::1]:8080' }, 'http://[::1]:8080'],
  ])('accepts %j', (config, expected) => {
    expect(getBaseUrl(makeContext(config).ctx)).toBe(expected);
  });

  it.each([
    [{}],
    [{ subdomain: '' }],
    [{ subdomain: '-acme' }],
    [{ subdomain: 'acme-' }],
    [{ subdomain: 'acme.evil.com' }],
    [{ subdomain: 'acme/x' }],
    [{ subdomain: 'evil.com#' }],
    [{ subdomain: 'a'.repeat(64) }],
  ])('rejects the subdomain in %j', (config) => {
    expect(() => getBaseUrl(makeContext(config).ctx)).toThrow(/subdomain must contain only/);
  });

  it.each([
    'http://api.example.com',
    'http://localhost.example.com',
    'http://127.0.0.2',
    'ftp://localhost',
    'https://api.example.com/api/2',
    'https://api.example.com/?x=1',
    'https://api.example.com/#frag',
    'https://user@api.example.com',
    'not a url',
  ])('rejects the API URL %s', (apiUrl) => {
    expect(() => getBaseUrl(makeContext({ subdomain: 'acme', apiUrl }).ctx)).toThrow(
      /OneLogin API URL/
    );
  });
});

describe('getHeader', () => {
  it('reads plain objects case-insensitively', () => {
    expect(getHeader({ 'After-Cursor': 'abc' }, 'after-cursor')).toBe('abc');
  });

  it('uses a get() method when present', () => {
    const headers = { get: (name: string) => (name === 'total-count' ? 7 : undefined) };
    expect(getHeader(headers, 'total-count')).toBe('7');
  });

  it('returns undefined for missing or empty values', () => {
    expect(getHeader({ 'after-cursor': '' }, 'after-cursor')).toBeUndefined();
    expect(getHeader(undefined, 'after-cursor')).toBeUndefined();
  });
});

describe('getRetryDelayMs', () => {
  beforeEach(() => {
    jest.spyOn(Math, 'random').mockReturnValue(0);
    jest.spyOn(clock, 'now').mockReturnValue(1_000_000);
  });
  afterEach(() => jest.restoreAllMocks());

  it('prefers Retry-After seconds', () => {
    expect(getRetryDelayMs({ 'retry-after': '3', 'x-ratelimit-reset': '9' }, 1)).toBe(3000);
  });

  it('falls back to X-RateLimit-Reset seconds', () => {
    expect(getRetryDelayMs({ 'x-ratelimit-reset': '4' }, 1)).toBe(4000);
  });

  it('uses the 2 s, 5 s, 15 s schedule without headers', () => {
    expect(getRetryDelayMs({}, 1)).toBe(2000);
    expect(getRetryDelayMs({}, 2)).toBe(5000);
    expect(getRetryDelayMs({}, 3)).toBe(15000);
  });

  it('caps every wait at 30 s', () => {
    expect(getRetryDelayMs({ 'retry-after': '3600' }, 1)).toBe(MAX_RETRY_DELAY_MS);
  });
});

describe('getVendorMessage', () => {
  it('reads the API v2 envelope', () => {
    expect(getVendorMessage({ statusCode: 404, name: 'NotFoundError', message: 'Not Found' })).toBe(
      'Not Found'
    );
  });

  it('reads the API v1 envelope', () => {
    expect(
      getVendorMessage({
        status: {
          error: true,
          code: 401,
          type: 'Unauthorized',
          message: 'Insufficient Permission',
        },
      })
    ).toBe('Insufficient Permission');
  });

  it('redacts given values and truncates long messages', () => {
    expect(getVendorMessage({ message: 'bad Secret1! value' }, ['Secret1!'])).toBe(
      'bad [REDACTED] value'
    );
    expect(getVendorMessage('x'.repeat(600))?.length).toBe(503);
  });
});

describe('formatOneLoginError', () => {
  it('names the user on a 404', () => {
    const error = formatOneLoginError(httpError(404, { message: 'Not Found' }), { userId: 7 });
    expect(error).toBeInstanceOf(OneLoginApiError);
    expect(error.status).toBe(404);
    expect(error.message).toBe('User 7 was not found in OneLogin (404)');
  });

  it('explains an insufficient-permission 401 with the scope the action needs', () => {
    const error = formatOneLoginError(
      httpError(401, { status: { error: true, code: 401, message: 'Insufficient Permission' } }),
      { requiredScope: 'Manage All' }
    );
    expect(error.message).toBe(
      "OneLogin denied the request (401 Insufficient Permission): the API credential's scope does not allow this action. This action needs the Manage All scope."
    );
  });

  it('explains a credential 401 differently from a 403', () => {
    const auth = formatOneLoginError(httpError(401, { message: 'Authentication Failure' }));
    const denied = formatOneLoginError(httpError(403, { message: 'Not authorized' }));
    expect(auth.message).toMatch(/^OneLogin authentication failed \(401\): Authentication Failure/);
    expect(auth.message).toMatch(/client ID, client secret and token URL/);
    expect(denied.message).toBe('OneLogin denied access to this user (403): Not authorized');
  });

  it.each([
    [400, 'OneLogin rejected the request (400): bad'],
    [422, 'OneLogin could not apply the change (422): bad'],
    [404, 'OneLogin resource was not found (404): bad'],
  ])('maps %d', (status, message) => {
    expect(formatOneLoginError(httpError(status, { message: 'bad' })).message).toBe(message);
  });

  it('warns that a failed state-changing call may have been applied', () => {
    const error = formatOneLoginError(httpError(502, 'Bad Gateway'), {}, { mutating: true });
    expect(error.message).toMatch(/may or may not have been applied/);
  });

  it('reports a transport failure without a status', () => {
    const error = formatOneLoginError(new Error('timeout of 60000ms exceeded'));
    expect(error.status).toBeUndefined();
    expect(error.message).toBe('OneLogin request failed: timeout of 60000ms exceeded');
  });
});

describe('assertV1Success', () => {
  it('returns the success message', () => {
    expect(assertV1Success({ status: { error: false, code: 200, message: 'Success' } })).toBe(
      'Success'
    );
  });

  it('throws when a 200 carries status.error', () => {
    expect(() =>
      assertV1Success({ status: { error: true, code: 400, message: 'locked_until is invalid' } })
    ).toThrow('OneLogin rejected the request (400): locked_until is invalid');
  });
});

describe('oneLoginRequest', () => {
  let now: number;

  beforeEach(() => {
    now = 0;
    jest.spyOn(Math, 'random').mockReturnValue(0);
    jest.spyOn(clock, 'now').mockImplementation(() => now);
    jest.spyOn(clock, 'sleep').mockImplementation(async (ms: number) => {
      now += ms;
    });
  });
  afterEach(() => jest.restoreAllMocks());

  it('sends the request to the base URL with a bounded timeout and drops undefined params', async () => {
    const { ctx, request } = makeContext();
    request.mockResolvedValue({ status: 200, data: [], headers: {} });

    await oneLoginRequest(ctx, {
      method: 'GET',
      path: '/api/2/users',
      params: { email: 'a@b.c', cursor: undefined },
    });

    expect(request).toHaveBeenCalledWith({
      method: 'GET',
      url: 'https://acme.onelogin.com/api/2/users',
      params: { email: 'a@b.c' },
      timeout: REQUEST_TIMEOUT_MS,
    });
  });

  it.each([429, 500, 502, 503, 504])('retries a read on %d, then succeeds', async (status) => {
    const { ctx, request } = makeContext();
    request
      .mockRejectedValueOnce(httpError(status))
      .mockResolvedValueOnce({ status: 200, data: { id: 1 }, headers: {} });

    const response = await oneLoginRequest(ctx, { method: 'GET', path: '/api/2/users/1' });

    expect(response.data).toEqual({ id: 1 });
    expect(request).toHaveBeenCalledTimes(2);
    expect(clock.sleep).toHaveBeenCalledWith(2000);
  });

  it('stops after MAX_ATTEMPTS and reports the attempts', async () => {
    const { ctx, request } = makeContext();
    request.mockRejectedValue(httpError(429, { message: 'Too Many Requests' }));

    await expect(oneLoginRequest(ctx, { method: 'GET', path: '/api/2/users' })).rejects.toThrow(
      `OneLogin rate limit reached (429) after ${MAX_ATTEMPTS} attempts: Too Many Requests`
    );
    expect(request).toHaveBeenCalledTimes(MAX_ATTEMPTS);
  });

  it.each([400, 401, 403, 404, 422])('does not retry %d', async (status) => {
    const { ctx, request } = makeContext();
    request.mockRejectedValue(httpError(status));

    await expect(oneLoginRequest(ctx, { method: 'GET', path: '/api/2/users' })).rejects.toThrow(
      OneLoginApiError
    );
    expect(request).toHaveBeenCalledTimes(1);
    expect(clock.sleep).not.toHaveBeenCalled();
  });

  it('does not retry a transport failure', async () => {
    const { ctx, request } = makeContext();
    request.mockRejectedValue(new Error('socket hang up'));

    await expect(oneLoginRequest(ctx, { method: 'GET', path: '/api/2/users' })).rejects.toThrow(
      'OneLogin request failed: socket hang up'
    );
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('retries a state-changing call on 429 only', async () => {
    const { ctx, request } = makeContext();
    request
      .mockRejectedValueOnce(httpError(429, undefined, { 'retry-after': '1' }))
      .mockResolvedValueOnce({ status: 200, data: {}, headers: {} });

    await oneLoginRequest(ctx, { method: 'PUT', path: '/api/1/users/1/logout', mutating: true });

    expect(request).toHaveBeenCalledTimes(2);
    expect(clock.sleep).toHaveBeenCalledWith(1000);
  });

  it('never retries a state-changing call on 5xx', async () => {
    const { ctx, request } = makeContext();
    request.mockRejectedValue(httpError(503));

    await expect(
      oneLoginRequest(ctx, { method: 'DELETE', path: '/api/2/users/1', mutating: true })
    ).rejects.toThrow(/may or may not have been applied/);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('gives each attempt only the budget that is left', async () => {
    const { ctx, request } = makeContext();
    request.mockImplementationOnce(async () => {
      now += 60_000;
      throw httpError(503, undefined, { 'retry-after': '20' });
    });
    request.mockResolvedValueOnce({ status: 200, data: {}, headers: {} });

    await oneLoginRequest(ctx, { method: 'GET', path: '/api/2/users' });

    expect(request.mock.calls[1][0].timeout).toBe(TOTAL_BUDGET_MS - 80_000);
  });

  it('does not start a retry the budget cannot hold', async () => {
    const { ctx, request } = makeContext();
    request.mockImplementation(async () => {
      now += 80_000;
      throw httpError(503, undefined, { 'retry-after': '20' });
    });

    await expect(oneLoginRequest(ctx, { method: 'GET', path: '/api/2/users' })).rejects.toThrow(
      'OneLogin server error (503)'
    );
    expect(request).toHaveBeenCalledTimes(1);
  });
});
