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
  readonly client: {
    get: (url: string, config?: object) => Promise<{ data: unknown }>;
    post: (url: string, data: unknown) => Promise<{ data: unknown }>;
  };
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
    expect(actions.declared.handlerDefaults).toEqual([]);
    expect(actions.undeclared.handlerDefaults).toEqual(['input.limit falls back to "50"']);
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

    const { actions } = await portActions(spec, ['bearer'], {}, false);
    expect(actions.list.handlerDefaults).toEqual(['input.view falls back to "FULL"']);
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

  describe('with an enum', () => {
    type Handler = (ctx: Context, input: { id: string; kind: string }) => Promise<unknown>;
    const port = async (handler: Handler, kinds: [string, ...string[]] = ['ipv4', 'domain']) => {
      const input = z.object({ id: z.string(), kind: z.enum(kinds) });
      const spec = {
        metadata: { id: '.test' },
        actions: { run: { input, handler } },
      } as unknown as ConnectorSpec;
      const { actions, skippedActions } = await portActions(spec, ['bearer'], {}, false);
      return { ported: actions.run?.declarative.request, skipped: skippedActions.run };
    };

    it('templates an enum the URL holds', async () => {
      const { ported } = await port(({ client }, { id, kind }) =>
        client.get(`https://x.test/v1/${kind}/${id}`)
      );
      expect(ported?.url).toBe('https://x.test/v1/{{ input.kind }}/{{ input.id }}');
    });

    it('refuses a URL that takes another path for some values', async () => {
      const { skipped } = await port(({ client }, { id, kind }) =>
        client.get(`https://x.test/${kind === 'ipv4' ? 'IPv4' : 'domain'}/${id}`)
      );
      expect(skipped.code).toBe('request_variant');
    });

    it('templates an enum in a query, whole or within a text', async () => {
      const { ported } = await port(({ client }, { id, kind }) =>
        client.get(`https://x.test/items`, { params: { kind, q: `${kind}:${id}` } })
      );
      expect(ported?.query).toEqual({
        kind: '{{ input.kind }}',
        q: '{{ input.kind }}:{{ input.id }}',
      });
    });

    it('refuses a value or a field that only some values send', async () => {
      const mapped = await port(({ client }, { id, kind }) =>
        client.get(`https://x.test/items`, { params: { id, kind: kind === 'ipv4' ? 4 : 0 } })
      );
      expect(mapped.skipped.code).toBe('conditional_value');
      const extra = await port(({ client }, { id, kind }) =>
        client.get(`https://x.test/items`, {
          params: { id, kind, ...(kind === 'ipv4' && { v: 4 }) },
        })
      );
      expect(extra.skipped.code).toBe('conditional_value');
    });
  });

  describe('with inputs the request holds in another form', () => {
    const port = async (input: z.ZodType, handler: (ctx: Context, given: any) => unknown) => {
      const spec = {
        metadata: { id: '.test' },
        schema: z.object({ accountId: z.string() }),
        actions: { run: { input, handler } },
      } as unknown as ConnectorSpec;
      const { actions, skippedActions } = await portActions(spec, ['bearer'], {}, false);
      return { ported: actions.run?.declarative, skipped: skippedActions.run };
    };
    const url = 'https://x.test/items';

    it('only templates the places that change with an enum', async () => {
      const kind = z.enum(['user', 'team']);
      const fixed = await port(z.object({ kind }), ({ client }, given) =>
        client.get(`https://x.test/users/${given.kind}`)
      );
      expect(fixed.ported.request.url).toBe('https://x.test/users/{{ input.kind }}');

      const both = await port(z.object({ from: kind, to: kind }), ({ client }, { from, to }) =>
        client.get(`https://x.test/${to}/${from}`, { params: { q: `user ${from}-${to}` } })
      );
      expect(both.ported.request).toMatchObject({
        url: 'https://x.test/{{ input.to }}/{{ input.from }}',
        query: { q: 'user {{ input.from }}-{{ input.to }}' },
      });
    });

    it('gives enums whose values repeat each other a place each', async () => {
      const part = z.enum(['a', 'aa']);
      const { ported } = await port(z.object({ from: part, to: part }), ({ client }, given) =>
        client.get(url, { params: { ...given, q: given.from + given.to } })
      );
      expect(ported.request.query).toEqual({
        from: '{{ input.from }}',
        to: '{{ input.to }}',
        q: expect.stringMatching(
          /^(\{\{ input\.from \}\}\{\{ input\.to \}\}|\{\{ input\.to \}\}\{\{ input\.from \}\})$/
        ),
      });
    });

    it('refuses a value that takes turns between two enums', async () => {
      const kind = z.enum(['a', 'b']);
      const { skipped } = await port(z.object({ from: kind, to: kind }), ({ client }, given) =>
        client.get(url, {
          params: { ...given, last: given.from > given.to ? given.from : given.to },
        })
      );
      expect(skipped?.code).toBe('conditional_value');
    });

    it('ports an enum value the URL has to encode', async () => {
      const { ported } = await port(z.object({ kind: z.enum(['a b', 'c d']) }), (ctx, given) =>
        ctx.client.get(`${url}/${encodeURIComponent(given.kind)}`)
      );
      expect(ported.request.url).toBe(`${url}/{{ input.kind }}`);
    });

    it('refuses a number enum a JSON body holds as text, but not a query', async () => {
      const input = z.object({ level: z.literal([1, 2]) });
      const body = await port(input, ({ client }, { level }) =>
        client.post(url, { level: String(level) })
      );
      expect(body.skipped.code).toBe('template_filter');
      const query = await port(input, ({ client }, { level }) =>
        client.get(url, { params: { level: String(level) } })
      );
      expect(query.ported.request.query).toEqual({ level: '{{ input.level }}' });
    });

    it('refuses a number a JSON body holds as text, but not within a text or in a query', async () => {
      const input = z.object({ id: z.number() });
      const whole = await port(input, ({ client }, { id }) => client.post(url, { id: String(id) }));
      expect(whole.skipped.code).toBe('template_filter');
      const within = await port(input, ({ client }, { id }) =>
        client.post(`${url}?id=${id}`, { id, name: `item ${id}` })
      );
      expect(within.ported.request).toMatchObject({
        query: { id: '{{ input.id }}' },
        body: { id: '{{ input.id }}', name: 'item {{ input.id }}' },
      });
      const longer = await port(input, ({ client }, { id }) =>
        client.post(url, { version: `${id}.0`, padded: ` ${id} ` })
      );
      expect(longer.ported?.request.body).toEqual({
        version: '{{ input.id }}.0',
        padded: ' {{ input.id }} ',
      });
    });

    it('refuses a date-time the handler converts', async () => {
      const input = z.object({ from: z.iso.datetime().optional() });
      const { skipped } = await port(input, ({ client }, { from }) =>
        client.get(url, { params: { from: from ? new Date(from).getTime() : undefined } })
      );
      expect(skipped).toMatchObject({ code: expect.stringMatching(/template_filter|conditional/) });
      const required = await port(z.object({ from: z.iso.datetime() }), ({ client }, { from }) =>
        client.get(url, { params: { from: new Date(from).getTime() } })
      );
      expect(required.skipped.code).toBe('template_filter');
    });

    it('ports an input with one possible value', async () => {
      const { ported } = await port(
        z.object({ kind: z.literal('host'), id: z.string() }),
        ({ client }, { kind, id }) => client.get(url, { params: { kind, id } })
      );
      expect(ported.request.query).toEqual({ kind: 'host', id: '{{ input.id }}' });
      expect(ported.input.properties).toHaveProperty('kind');
    });

    it('leaves out a nested input that overrides a config field', async () => {
      const { ported } = await port(
        z.object({
          id: z.string(),
          location: z.object({ zone: z.string().optional() }).optional(),
        }),
        ({ client, config }, { id, location }) =>
          client.get(`${url}/${location?.zone ?? config.accountId}/${id}`)
      );
      expect(ported.request.url).toBe(`${url}/{{ config.accountId }}/{{ input.id }}`);
      expect(Object.keys(ported.input.properties ?? {})).toEqual(['id']);
    });
  });

  it('tells two enums with the same values apart', async () => {
    const level = z.enum(['unknown', 'low']);
    const spec = {
      metadata: { id: '.test' },
      actions: {
        list: {
          input: z.object({ severity: level, risk: level }),
          handler: ({ client }: Context, params: object) =>
            client.get('https://x.test/items', { params }),
        },
      },
    } as unknown as ConnectorSpec;

    const { actions } = await portActions(spec, ['bearer'], {}, false);
    expect(actions.list.declarative.request.query).toEqual({
      severity: '{{ input.severity }}',
      risk: '{{ input.risk }}',
    });
  });

  it('templates a whole object that holds an enum', async () => {
    const spec = {
      metadata: { id: '.test' },
      actions: {
        list: {
          input: z.object({
            filter: z.object({ name: z.string(), level: z.enum(['high', 'low']) }),
          }),
          handler: ({ client }: Context, { filter }: { filter: object }) =>
            client.get('https://x.test/items', { params: { filter } }),
        },
      },
    } as unknown as ConnectorSpec;

    const { actions } = await portActions(spec, ['bearer'], {}, false);
    expect(actions.list.declarative.request.query).toEqual({ filter: '{{ input.filter }}' });
  });

  it('refuses a field the handler adds to the items of an array only for some inputs', async () => {
    const spec = {
      metadata: { id: '.test' },
      actions: {
        upload: {
          input: z.object({
            items: z.array(z.object({ value: z.string(), groups: z.array(z.string()).optional() })),
          }),
          handler: (
            { client }: Context,
            { items }: { items: Array<{ value: string; groups?: string[] }> }
          ) =>
            client.post('https://x.test/items', {
              items: items.map((item) => (item.groups ? item : { ...item, global: true })),
            }),
        },
      },
    } as unknown as ConnectorSpec;

    const { skippedActions } = await portActions(spec, ['bearer'], {}, false);
    expect(skippedActions.upload?.code).toBe('conditional_value');
  });

  it('takes every value of the field that tells the forms of an input apart', async () => {
    const spec = {
      metadata: { id: '.test' },
      actions: {
        scan: {
          input: z.discriminatedUnion('type', [
            z.object({ type: z.literal('ip'), ip: z.string() }),
            z.object({ type: z.literal('host'), host: z.string() }),
          ]),
          handler: ({ client }: Context, input: { type: string; ip?: string; host?: string }) =>
            client.get('https://x.test/scan', {
              params: input.type === 'ip' ? { ip: input.ip } : { host: input.host },
            }),
        },
      },
    } as unknown as ConnectorSpec;

    const { skippedActions } = await portActions(spec, ['bearer'], {}, false);
    expect(skippedActions.scan.code).toBe('conditional_value');
  });

  it('refuses or leaves out an input its request never holds', async () => {
    const url = 'https://x.test/items';
    const ids = { id: z.string(), confirmId: z.string() };
    const spec = {
      metadata: { id: '.test' },
      schema: z.object({ accountId: z.string() }),
      actions: {
        // The config field replaces an input before the one the request doesn't hold.
        responseOnly: {
          input: z.object({
            zone: z.string().optional(),
            q: z.string(),
            raw: z.boolean().optional(),
          }),
          handler: async (
            { client, config }: Context,
            { zone, q, raw }: { zone?: string; q: string; raw?: boolean }
          ) => {
            const { data } = await client.get(`${url}/${zone ?? config.accountId}?q=${q}`);
            return raw ? data : { data };
          },
        },
        encoded: {
          input: z.object({ link: z.string() }),
          handler: ({ client }: Context, { link }: { link: string }) =>
            client.get(`${url}/${Buffer.from(link).toString('base64url')}`),
        },
        computed: {
          input: z.object({ days: z.number().min(1).max(30) }),
          handler: ({ client }: Context, { days }: { days: number }) =>
            client.get(`${url}?hours=${days * 24}`),
        },
        numeric: {
          input: z.object({ id: z.string() }),
          handler: ({ client }: Context, { id }: { id: string }) =>
            client.get(url, { params: { id: Number(id) } }),
        },
        confirmed: {
          input: z.object(ids).refine(({ id, confirmId }) => id === confirmId, {
            path: ['confirmId'],
            message: 'must match id',
          }),
          handler: ({ client }: Context, { id }: { id: string }) => client.get(`${url}/${id}`),
        },
        filtered: {
          input: z.object({ id: z.string(), member: z.string() }),
          handler: async ({ client }: Context, { id, member }: { id: string; member: string }) => {
            const { data } = await client.get(`${url}/${id}`);
            return (data as unknown[]).filter((found) => found !== member);
          },
        },
      },
    } as unknown as ConnectorSpec;

    const { actions, skippedActions } = await portActions(spec, ['bearer'], {}, false);
    expect(Object.keys(actions)).toEqual(['responseOnly']);
    expect(Object.keys(actions.responseOnly.declarative.input.properties ?? {})).toEqual(['q']);
    expect(actions.responseOnly.loosened).toContainEqual(
      expect.stringMatching(/^input\.raw: left out/)
    );
    expect(skippedActions).toMatchObject({
      encoded: { code: 'template_filter' },
      computed: { code: 'template_filter' },
      numeric: { code: 'template_filter' },
      confirmed: { code: 'input_constraint' },
      filtered: { code: 'response_type' },
    });
  });
});
