/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { webcrypto } from 'crypto';
import { clock, ftdRequest, getOrigin } from './client';
import { API, httpError, makeCtx } from './test_helpers';

// The client hashes its token cache key with Web Crypto, which the jsdom test environment lacks.
if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
}

describe('Cisco FTD client', () => {
  afterEach(() => jest.restoreAllMocks());

  it('signs in with the password grant and sends the token as a bearer header, not Basic auth', async () => {
    const { ctx, calls, tokenCalls } = makeCtx(() => ({ items: [] }));
    await ftdRequest(ctx, { method: 'GET', path: '/object/networks', params: { limit: 5 } });

    expect(tokenCalls).toEqual([
      {
        url: `${API}/fdm/token`,
        grant_type: 'password',
        username: 'admin',
        password: 'pw',
      },
    ]);
    expect(calls[0]).toMatchObject({
      method: 'GET',
      url: `${API}/object/networks`,
      params: { limit: 5 },
      headers: { Authorization: 'Bearer token-1', Accept: 'application/json' },
    });
    expect(ctx.client.defaults.auth).toBeUndefined();
  });

  it('reuses the cached token on the next call', async () => {
    const { ctx, tokenCalls, calls } = makeCtx(() => ({}));
    await ftdRequest(ctx, { method: 'GET', path: '/a' });
    await ftdRequest(ctx, { method: 'GET', path: '/b' });
    expect(tokenCalls).toHaveLength(1);
    expect(calls[1].headers?.Authorization).toBe('Bearer token-1');
  });

  it('renews an expiring token with the refresh grant', async () => {
    const { ctx, tokenCalls } = makeCtx(() => ({}));
    const start = Date.now();
    jest.spyOn(clock, 'now').mockReturnValue(start);
    await ftdRequest(ctx, { method: 'GET', path: '/a' });
    jest.spyOn(clock, 'now').mockReturnValue(start + 1790_000);
    await ftdRequest(ctx, { method: 'GET', path: '/a' });
    expect(tokenCalls[1]).toEqual({
      url: `${API}/fdm/token`,
      grant_type: 'refresh_token',
      refresh_token: 'refresh-1',
    });
  });

  it('renews the token once and re-sends the call once after a 401', async () => {
    let first = true;
    const { ctx, calls, tokenCalls } = makeCtx(() => {
      if (first) {
        first = false;
        throw httpError(401);
      }
      return { ok: true };
    });
    await expect(ftdRequest(ctx, { method: 'GET', path: '/a' })).resolves.toEqual({ ok: true });
    expect(tokenCalls).toHaveLength(2);
    expect(calls.map((call) => call.headers?.Authorization)).toEqual([
      'Bearer token-1',
      'Bearer token-2',
    ]);
  });

  it('throws a second 401 with its status and sends no third request', async () => {
    const { ctx, calls } = makeCtx(() => {
      throw httpError(401);
    });
    await expect(ftdRequest(ctx, { method: 'GET', path: '/a' })).rejects.toMatchObject({
      response: { status: 401 },
    });
    expect(calls).toHaveLength(2);
  });

  it('drops the renewed token after a second 401, so the next call signs in again', async () => {
    let failures = 2;
    const { ctx, tokenCalls } = makeCtx(() => {
      if (failures > 0) {
        failures -= 1;
        throw httpError(401);
      }
      return {};
    });
    await expect(ftdRequest(ctx, { method: 'GET', path: '/a' })).rejects.toMatchObject({
      response: { status: 401 },
    });
    await ftdRequest(ctx, { method: 'GET', path: '/a' });
    expect(tokenCalls.map((call) => call.grant_type)).toEqual(['password', 'password', 'password']);
  });

  it('sends Content-Type application/json only with a request body', async () => {
    const { ctx, calls } = makeCtx(() => ({}));
    await ftdRequest(ctx, { method: 'POST', path: '/a', data: { name: 'x' } });
    await ftdRequest(ctx, { method: 'GET', path: '/a' });
    expect(calls.map((call) => call.headers)).toEqual([
      {
        Accept: 'application/json',
        Authorization: 'Bearer token-1',
        'Content-Type': 'application/json',
      },
      { Accept: 'application/json', Authorization: 'Bearer token-1' },
    ]);
  });

  it('cuts a long device error body to 500 characters in the message', async () => {
    const { ctx } = makeCtx(() => {
      throw httpError(422, 'x'.repeat(600));
    });
    await expect(ftdRequest(ctx, { method: 'GET', path: '/a' })).rejects.toMatchObject({
      message: `Request failed with status code 422: ${'x'.repeat(500)}`,
    });
  });

  it.each([403, 422, 500, 503])('throws a %s once, without a retry', async (status) => {
    const { ctx, calls } = makeCtx(() => {
      throw httpError(status, { error: { messages: [{ description: 'refused' }] } });
    });
    await expect(ftdRequest(ctx, { method: 'POST', path: '/a', data: {} })).rejects.toMatchObject({
      response: { status },
    });
    expect(calls).toHaveLength(1);
  });

  it('surfaces the device answer when it refuses the password grant', async () => {
    const { ctx, post, calls } = makeCtx();
    post.mockRejectedValueOnce(httpError(400, { message: 'Failed to authenticate user' }));
    await expect(ftdRequest(ctx, { method: 'GET', path: '/a' })).rejects.toMatchObject({
      message: 'Request failed with status code 400: {"message":"Failed to authenticate user"}',
      response: { status: 400 },
    });
    expect(calls).toHaveLength(0);
  });

  it('accepts an https address and drops any path', () => {
    const { ctx } = makeCtx();
    ctx.config = { url: 'https://10.0.0.1:8443/ignored' };
    expect(getOrigin(ctx)).toBe('https://10.0.0.1:8443');
  });
});
