/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '@kbn/connector-specs';
import { parse } from 'yaml';
import { z } from '@kbn/zod/v4';
import { pickAuth, portConnector } from './port_connector';
import type { AuthRewrite } from './secret_auth';

const native = { authRewrite: undefined, handlerDefaults: [] };
const rewriteTo = (
  headerField: string
): { authRewrite: AuthRewrite; handlerDefaults: string[] } => ({
  authRewrite: { type: 'api_key_header', defaults: { headerField } },
  handlerDefaults: [],
});

describe('pickAuth', () => {
  it("keeps the connector's auth when a single action sends the key itself", () => {
    expect(pickAuth({ odd: rewriteTo('x-a'), one: native, two: native })).toEqual({
      rewrite: undefined,
      otherAuth: ['odd'],
    });
  });

  it('keeps the rewrite most actions share, whatever their order', () => {
    const actions = { first: rewriteTo('x-a'), one: rewriteTo('x-b'), two: rewriteTo('x-b') };
    expect(pickAuth({ ...actions, last: native })).toEqual({
      rewrite: rewriteTo('x-b').authRewrite,
      otherAuth: expect.arrayContaining(['first', 'last']),
    });
  });

  it('lets actions with a fallback of their own decide only when there are no others', () => {
    const withFallback = { ...rewriteTo('x-a'), handlerDefaults: ['input.limit falls back to 50'] };
    expect(pickAuth({ one: withFallback, two: withFallback, portable: native })).toEqual({
      rewrite: undefined,
      otherAuth: ['one', 'two'],
    });
    expect(pickAuth({ one: withFallback, two: withFallback })).toEqual({
      rewrite: withFallback.authRewrite,
      otherAuth: [],
    });
  });

  it("prefers the connector's auth in a tie", () => {
    expect(pickAuth({ one: rewriteTo('x-a'), two: native }).rewrite).toBeUndefined();
  });
});

describe('portConnector', () => {
  it("only blames a handler's fallback when nothing about the connector is in the way", async () => {
    interface Context {
      readonly client: {
        get: (url: string) => Promise<{ data: unknown }>;
        post: (url: string, data: unknown) => Promise<{ data: unknown }>;
      };
      readonly config: Record<string, string>;
    }
    const input = z.object({ limit: z.number().optional() });
    const from =
      (field: string) =>
      async ({ client, config }: Context, { limit }: { limit?: number }) =>
        (await client.get(`${config[field]}/items?limit=${limit ?? 50}`)).data;
    const spec = {
      metadata: {
        id: '.test',
        displayName: 'Test',
        description: 'Test',
        minimumLicense: 'enterprise',
        supportedFeatureIds: ['workflows'],
      },
      auth: { types: ['bearer'] },
      schema: z.object({ apiUrl: z.url(), otherUrl: z.url() }),
      actions: {
        one: { input, handler: from('apiUrl') },
        two: { input, handler: from('apiUrl') },
        elsewhere: { input, handler: from('otherUrl') },
      },
    } as unknown as ConnectorSpec;

    const { actions, skippedActions } = await portConnector(spec);
    expect(actions).toEqual({});
    expect(skippedActions).toMatchObject({
      one: {
        code: 'handler_default',
        reason: 'it has its own fallback for an input: input.limit falls back to "50"',
      },
      two: { code: 'handler_default' },
      elsewhere: { code: 'multiple_urls' },
    });

    // A schema's default is fixed, so it can't hold a fallback that comes from config.
    const fromConfig = {
      input: z.object({ site: z.string().optional() }),
      handler: async ({ client, config }: Context, { site }: { site?: string }) =>
        (await client.post(`${config.apiUrl}/items`, { site: site ?? config.otherUrl })).data,
    };
    const withConfig = await portConnector({
      ...spec,
      actions: { one: spec.actions.one, fromConfig },
    } as unknown as ConnectorSpec);
    expect(withConfig.skippedActions).toMatchObject({
      one: { code: 'handler_default' },
      fromConfig: {
        code: 'config_default',
        reason:
          'it has its own fallback for an input, from config or another input: input.site falls back to config.otherUrl',
      },
    });

    // A portable action isn't left out for the base URL of actions that aren't.
    const plain = {
      input: z.object({}),
      handler: async ({ client, config }: Context) =>
        (await client.get(`${config.otherUrl}/items`)).data,
    };
    const { one, two } = spec.actions;
    const other = await portConnector({
      ...spec,
      actions: { one, two, plain },
    } as unknown as ConnectorSpec);
    expect(Object.keys(other.actions)).toEqual(['plain']);
    expect(other.skippedActions).toMatchObject({
      one: { code: 'multiple_urls' },
      two: { code: 'multiple_urls' },
    });

    // A portable action with a literal URL has no say in the base URL.
    const literal = {
      input: z.object({}),
      handler: async ({ client }: Context) =>
        (await client.get('https://api.example.com/items')).data,
    };
    const withLiteral = await portConnector({
      ...spec,
      actions: { one, literal },
    } as unknown as ConnectorSpec);
    expect(Object.keys(withLiteral.actions)).toEqual(['literal']);
    expect(withLiteral.skippedActions).toMatchObject({ one: { code: 'handler_default' } });
  });

  it('builds a spec whose test and config come from its own actions', async () => {
    interface Context {
      readonly client: { get: (url: string) => Promise<{ data: unknown }> };
      readonly config: Record<string, string>;
    }
    const read = (url: (config: Record<string, string>) => string) => ({
      input: z.object({}),
      scope: 'read',
      handler: async ({ client, config }: Context) => (await client.get(url(config))).data,
    });
    const port = await portConnector({
      metadata: {
        id: '.test',
        displayName: 'Test',
        description: 'Test',
        minimumLicense: 'enterprise',
        supportedFeatureIds: ['workflows'],
      },
      auth: { types: ['bearer'] },
      schema: z.object({ apiUrl: z.url(), team: z.string() }),
      actions: {
        one: read(({ apiUrl, team }) => `${apiUrl}/items?team=${team}`),
        two: read(({ apiUrl }) => `${apiUrl}/users`),
      },
    } as unknown as ConnectorSpec);

    const both = parse(port.specFor?.(['one', 'two'])?.yaml ?? '');
    expect(both.test.description).toBe('Calls one.');
    expect(Object.keys(both.config.properties).sort()).toEqual(['baseUrl', 'team']);

    const second = parse(port.specFor?.(['two'])?.yaml ?? '');
    expect(Object.keys(second.actions)).toEqual(['two']);
    expect(second.test.description).toBe('Calls two.');
    expect(Object.keys(second.config.properties)).toEqual(['baseUrl']);
  });
});
