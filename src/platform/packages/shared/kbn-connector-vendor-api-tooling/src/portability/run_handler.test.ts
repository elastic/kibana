/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { NotPortable } from './not_portable';
import { runHandler } from './run_handler';

const options = { input: {}, config: {}, authType: 'bearer' };

describe('runHandler', () => {
  it('returns the single request a handler makes and what it returns', async () => {
    const run = await runHandler(async (ctx) => {
      const response = await ctx.client.get('https://x.test/a');
      return { items: response.data.items };
    }, options);
    expect(run.call).toMatchObject({ method: 'GET', url: 'https://x.test/a' });
    expect(run.ownAuth).toBe(false);
  });

  it('tells when a handler puts a secret in the request itself', async () => {
    const run = await runHandler(
      (ctx) =>
        ctx.client.get('https://x.test/a', { headers: { 'x-key': String(ctx.secrets?.apiKey) } }),
      options
    );
    expect(run.ownAuth).toBe(true);
  });

  it('gives the handler the auth type it runs with', async () => {
    let seen: unknown;
    await runHandler(async (ctx) => {
      seen = ctx.secrets?.authType;
      return ctx.client.get('https://x.test');
    }, options);
    expect(seen).toBe('bearer');
  });

  it.each([
    ['no request', async () => 'nothing', 'it makes no HTTP request', 'non_http'],
    [
      'two requests',
      async (ctx: { client: { get: (url: string) => Promise<unknown> } }) => {
        await ctx.client.get('https://x.test/1');
        return ctx.client.get('https://x.test/2');
      },
      'it makes 2 requests',
      'chained_requests',
    ],
    [
      'a signed JWT',
      async (ctx: { signJwt: () => Promise<string> }) => ctx.signJwt(),
      'it signs a JWT',
      'custom_auth',
    ],
    [
      'a database client',
      async (ctx: { getClient: (id: string) => Promise<unknown> }) => ctx.getClient('postgres'),
      'it uses the postgres client',
      'database_client',
    ],
  ])('leaves out a handler with %s', async (_name, handler, message, code) => {
    await expect(runHandler(handler as never, options)).rejects.toMatchObject({
      message,
      code,
    });
  });

  it('names what the handler throws before and after its request', async () => {
    await expect(
      runHandler(async () => {
        throw new Error('bad input');
      }, options)
    ).rejects.toThrow('it throws with these inputs: bad input');
    await expect(
      runHandler(async (ctx) => {
        await ctx.client.get('https://x.test');
        throw new Error('bad response');
      }, options)
    ).rejects.toBeInstanceOf(NotPortable);
  });

  it('runs again with the vendor error fields absent when the handler fails on the response', async () => {
    const run = await runHandler(async (ctx) => {
      const { data } = await ctx.client.get('https://x.test');
      if (data.error) {
        throw new Error('vendor error');
      }
      return data;
    }, options);
    expect(run.call.url).toBe('https://x.test');
  });
});
