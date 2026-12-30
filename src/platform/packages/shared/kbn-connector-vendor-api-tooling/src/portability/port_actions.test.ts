/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '@kbn/connector-specs';
import { z } from '@kbn/zod/v4';
import { portActions } from './port_actions';

interface Context {
  readonly client: { get: (url: string, config?: object) => Promise<{ data: unknown }> };
  readonly config: { readonly accountId: string };
}

const specOf = (handler: (ctx: Context, input: { target: string }) => Promise<unknown>) =>
  ({
    metadata: { id: '.test' },
    schema: z.object({ accountId: z.string() }),
    actions: { block: { input: z.object({ target: z.string() }), handler } },
  }) as unknown as ConnectorSpec;

describe('portActions', () => {
  it('makes config placeholders of digits when asked to', async () => {
    const spec = specOf(async ({ client, config }, { target }) => {
      if (!/^\d+$/.test(config.accountId)) {
        throw new Error('accountId must be numeric');
      }
      return (await client.get(`https://x.test/${config.accountId}/${target}`)).data;
    });

    const refused = await portActions(spec, ['bearer'], {}, false);
    expect(refused.skippedActions.block.reason).toContain('accountId must be numeric');

    const { actions } = await portActions(spec, ['bearer'], {}, true);
    expect(actions.block.declarative.request).toMatchObject({ method: 'GET' });
  });

  it("tells an input's schema default from a fallback of the handler", async () => {
    const get = async ({ client }: Context, { limit }: { limit?: number }) =>
      (await client.get(`https://x.test/items?limit=${limit ?? 50}`)).data;
    const spec = {
      metadata: { id: '.test' },
      actions: {
        declared: { input: z.object({ limit: z.number().default(50) }), handler: get },
        undeclared: { input: z.object({ limit: z.number().optional() }), handler: get },
        conditional: {
          input: z.object({ limit: z.number().optional() }),
          handler: async ({ client }: Context, { limit }: { limit?: number }) =>
            client.get(`https://x.test/items?limit=${limit ?? 50}&all=${limit ? 'no' : 'yes'}`),
        },
      },
    } as unknown as ConnectorSpec;

    const { actions, skippedActions } = await portActions(spec, ['bearer'], {}, false);
    expect(actions.declared.declarative.request.query).toEqual({ limit: '{{ input.limit }}' });
    expect(skippedActions.undeclared).toMatchObject({
      code: 'handler_default',
      reason: 'it has its own fallback for an input: input.limit falls back to "50"',
    });
    // Moving the default to the schema wouldn't make this one portable.
    expect(skippedActions.conditional.code).toBe('conditional_value');
  });

  it("names a handler's fallback that is also the first value of an enum", async () => {
    const spec = {
      metadata: { id: '.test' },
      actions: {
        list: {
          input: z.object({ view: z.enum(['FULL', 'BASIC']).optional() }),
          handler: async ({ client }: Context, { view }: { view?: string }) =>
            client.get(`https://x.test/items?view=${view ?? 'FULL'}`),
        },
      },
    } as unknown as ConnectorSpec;

    const { skippedActions } = await portActions(spec, ['bearer'], {}, false);
    expect(skippedActions.list).toEqual({
      code: 'handler_default',
      reason: 'it has its own fallback for an input: input.view falls back to "FULL"',
    });
  });

  it('refuses a request that holds the current time, except in its User-Agent', async () => {
    const input = z.object({ since: z.string().optional() });
    const url = 'https://x.test/items';
    const now = () => Math.floor(Date.now() / 1000);
    const spec = {
      metadata: { id: '.test' },
      schema: z.object({ accountId: z.string() }),
      actions: {
        always: { input, handler: ({ client }: Context) => client.get(`${url}?ts=${now()}`) },
        fallback: {
          input,
          handler: ({ client }: Context, { since }: { since?: string }) =>
            client.get(`${url}?since=${since ?? new Date().toISOString()}`),
        },
        // The URL takes the config field, and the input is left out of the port.
        dropped: {
          input: z.object({ zone: z.string().optional() }),
          handler: ({ client, config }: Context, { zone }: { zone?: string }) =>
            client.get(`${url}/${zone ?? config.accountId}`),
        },
        userAgent: {
          input,
          handler: ({ client }: Context) =>
            client.get(url, { headers: { 'User-Agent': `x (ts=${now()})` } }),
        },
      },
    } as unknown as ConnectorSpec;
    // However long the runs are apart, they compare the same.
    let time = Date.now();
    const clock = jest.spyOn(Date, 'now').mockImplementation(() => (time += 1000));
    const { actions, skippedActions } = await portActions(spec, ['bearer'], {}, false);
    clock.mockRestore();

    expect(Object.keys(actions)).toEqual(['dropped', 'userAgent']);
    expect(skippedActions.always.code).toBe('current_time');
    expect(skippedActions.fallback.code).toBe('current_time');
  });

  it('ports a URL input whole, and refuses a part of it', async () => {
    const input = z.object({ link: z.url() });
    const spec = {
      metadata: { id: '.test' },
      actions: {
        whole: {
          input,
          handler: async ({ client }: Context, { link }: { link: string }) =>
            client.get(`https://x.test/scan?url=${encodeURIComponent(link)}`),
        },
        part: {
          input,
          handler: async ({ client }: Context, { link }: { link: string }) =>
            client.get(`https://x.test/scan?host=${new URL(link).hostname}`),
        },
      },
    } as unknown as ConnectorSpec;

    const { actions, skippedActions } = await portActions(spec, ['bearer'], {}, false);
    expect(actions.whole.declarative.request.query).toEqual({ url: '{{ input.link }}' });
    expect(skippedActions.part.code).toBe('template_filter');
  });

  it('leaves out an action that tells what an input is from its shape', async () => {
    const spec = specOf(async ({ client }, { target }) => {
      if (!/^\d+$/.test(target)) {
        throw new Error('target must be an IP address or an ASN');
      }
      return (await client.get(`https://x.test/asn/AS${target}`)).data;
    });

    const { actions, skippedActions } = await portActions(spec, ['bearer'], {}, true);
    expect(actions).toEqual({});
    expect(skippedActions.block.reason).toContain('target must be an IP address or an ASN');
  });
});
