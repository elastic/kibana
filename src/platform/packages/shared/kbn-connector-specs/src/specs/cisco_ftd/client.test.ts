/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ftdRequest, getOrigin } from './client';
import { API, httpError, makeCtx } from './test_helpers';

describe('Cisco FTD client', () => {
  it('sends the call to the device API path of the configured address', async () => {
    const { ctx, calls } = makeCtx(() => ({ items: [] }));
    await ftdRequest(ctx, { method: 'GET', path: '/object/networks', params: { limit: 5 } });
    expect(calls).toEqual([
      expect.objectContaining({
        method: 'GET',
        url: `${API}/object/networks`,
        params: { limit: 5 },
      }),
    ]);
  });

  it('sends Content-Type application/json only with a request body', async () => {
    const { ctx, calls } = makeCtx(() => ({}));
    await ftdRequest(ctx, { method: 'POST', path: '/a', data: { name: 'x' } });
    await ftdRequest(ctx, { method: 'GET', path: '/a' });
    expect(calls.map((call) => call.headers)).toEqual([
      { Accept: 'application/json', 'Content-Type': 'application/json' },
      { Accept: 'application/json' },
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

  it.each([401, 403, 422, 500, 503])('throws a %s once, without a retry', async (status) => {
    const { ctx, calls } = makeCtx(() => {
      throw httpError(status, { error: { messages: [{ description: 'refused' }] } });
    });
    await expect(ftdRequest(ctx, { method: 'POST', path: '/a', data: {} })).rejects.toMatchObject({
      message: `Request failed with status code ${status}: refused`,
      response: { status },
    });
    expect(calls).toHaveLength(1);
  });

  it('accepts an https address and drops any path', () => {
    const { ctx } = makeCtx();
    ctx.config = { url: 'https://10.0.0.1:8443/ignored' };
    expect(getOrigin(ctx)).toBe('https://10.0.0.1:8443');
  });
});
