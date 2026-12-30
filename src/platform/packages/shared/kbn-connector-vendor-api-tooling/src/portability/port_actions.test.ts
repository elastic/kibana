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
  readonly client: { get: (url: string) => Promise<{ data: unknown }> };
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
      },
    } as unknown as ConnectorSpec;

    const { actions, skippedActions } = await portActions(spec, ['bearer'], {}, false);
    expect(actions.declared.declarative.request.query).toEqual({ limit: '{{ input.limit }}' });
    expect(skippedActions.undeclared).toMatchObject({
      code: 'conditional_value',
      reason: expect.stringContaining('query.limit: it sends a different value'),
    });
  });

  it('ports an action that sends the time, however long its runs are apart', async () => {
    const spec = specOf(async ({ client }, { target }) =>
      client.get(`https://x.test/${target}?ts=${Math.floor(Date.now() / 1000)}`)
    );
    let time = Date.now();
    const clock = jest.spyOn(Date, 'now').mockImplementation(() => (time += 1000));
    const { actions } = await portActions(spec, ['bearer'], {}, false);
    clock.mockRestore();

    expect(actions.block.declarative.request.url).toBe('https://x.test/{{ input.target }}');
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
