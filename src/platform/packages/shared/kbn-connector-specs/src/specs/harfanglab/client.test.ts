/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { hflRequest } from './client';
import { httpError, makeCtx } from './test_helpers';

describe('HarfangLab EDR client', () => {
  it.each([
    ['https://edr.example.com:8443', 'https://edr.example.com:8443'],
    ['https://edr.example.com:8443/login/?next=/', 'https://edr.example.com:8443'],
    ['https://[2001:db8::1]:8443', 'https://[2001:db8::1]:8443'],
  ])('keeps only the origin of %s', async (url, origin) => {
    const { ctx, calls } = makeCtx(() => ({}), { url });
    await hflRequest(ctx, { method: 'GET', path: '/endpoint/Agent/' });
    expect(calls[0].url).toBe(`${origin}/api/data/endpoint/Agent/`);
  });

  it('passes the method, parameters and body through and returns the body of the answer', async () => {
    const { ctx, calls } = makeCtx(() => ({ count: 0 }));
    const answer = await hflRequest(ctx, {
      method: 'PATCH',
      path: '/x/',
      params: { limit: 1 },
      data: { a: 1 },
    });
    expect(answer).toEqual({ count: 0 });
    expect(calls).toEqual([
      expect.objectContaining({ method: 'PATCH', params: { limit: 1 }, data: { a: 1 } }),
    ]);
  });

  it.each(['GET', 'POST', 'PATCH'] as const)('refuses a page answered to a %s', async (method) => {
    const { ctx, calls } = makeCtx(() => '<html>Sign in</html>');
    await expect(hflRequest(ctx, { method, path: '/x/' })).rejects.toThrow(
      'HarfangLab did not return an API response'
    );
    expect(calls).toHaveLength(1);
  });

  // Public clients show that the manager can answer a success without a body.
  it('accepts an answer without a body', async () => {
    const { ctx } = makeCtx(() => '');
    await expect(hflRequest(ctx, { method: 'PATCH', path: '/x/' })).resolves.toBe('');
  });

  it.each([
    ['GET', undefined],
    ['POST', 0],
    ['PATCH', 0],
  ] as const)('sends a %s with maxRedirects %s', async (method, maxRedirects) => {
    const { ctx, calls } = makeCtx(() => ({}));
    await hflRequest(ctx, { method, path: '/x/' });
    expect(calls[0].maxRedirects).toBe(maxRedirects);
  });

  it.each(['secret', ' secret\n'])('sends the token %j behind the Token prefix', async (apiKey) => {
    const { ctx, calls } = makeCtx(() => ({}), { apiKey });
    await hflRequest(ctx, { method: 'GET', path: '/endpoint/Agent/' });
    expect(calls[0].headers).toMatchObject({ Authorization: 'Token secret' });
  });

  // The body shape is assumed: public client code only shows a 400 whose text has "already exists".
  const DUPLICATE = {
    non_field_errors: ['Ioc rule with this Type, Value and Source already exists.'],
  };
  it.each([
    [401, { detail: 'Invalid token.' }, ': Invalid token.'],
    [400, DUPLICATE, `: ${JSON.stringify(DUPLICATE)}`],
    [400, { detail: 'x'.repeat(600) }, `: ${'x'.repeat(500)}`],
    [502, '<html>Bad gateway</html>', ''],
    [500, undefined, ''],
  ])(
    'keeps the %s error object and adds the reason the manager gives',
    async (status, data, suffix) => {
      const error = httpError(status, data);
      const { ctx, calls } = makeCtx(() => {
        throw error;
      });
      await expect(hflRequest(ctx, { method: 'POST', path: '/x/', data: {} })).rejects.toBe(error);
      expect(error.message).toBe(`Request failed with status code ${status}${suffix}`);
      expect(calls).toHaveLength(1);
    }
  );

  it('leaves an error without a response as it is', async () => {
    const error = new Error('connect ECONNREFUSED 203.0.113.10:8443');
    const { ctx } = makeCtx(() => {
      throw error;
    });
    await expect(hflRequest(ctx, { method: 'GET', path: '/x/' })).rejects.toBe(error);
    expect(error.message).toBe('connect ECONNREFUSED 203.0.113.10:8443');
  });
});
