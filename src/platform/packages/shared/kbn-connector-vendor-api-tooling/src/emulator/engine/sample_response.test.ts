/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createEmulatorFetch } from '../fetch/create_emulator_fetch';

const spec = {
  openapi: '3.0.3',
  info: { title: 'Test', version: '1' },
  servers: [{ url: 'https://api.example.com' }],
  paths: {
    '/report': {
      get: {
        responses: {
          '404': { description: 'missing' },
          '202': {
            description: 'accepted',
            headers: {
              'X-Request-Id': { required: true, schema: { type: 'string', format: 'uuid' } },
            },
            content: {
              'text/csv': { schema: { type: 'string', example: 'a,b' } },
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['rows'],
                  properties: { rows: { type: 'integer' } },
                },
              },
            },
          },
          '200': {
            description: 'ok',
            content: { 'application/json': { schema: { type: 'object' } } },
          },
        },
      },
    },
    '/empty': { delete: { responses: { '204': { description: 'deleted' } } } },
  },
};

describe('sampleResponse', () => {
  const { fetch, calls } = createEmulatorFetch({ specs: [spec] });

  afterEach(() => {
    calls.length = 0;
  });

  it('answers with the lowest 2xx response, preferring JSON for wildcard Accept', async () => {
    const response = await fetch('https://api.example.com/report', { headers: { accept: '*/*' } });

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/json');
    expect(calls[0].responseViolations).toEqual([]);
  });

  it('honours Accept and samples required headers', async () => {
    const { fetch: reportFetch } = createEmulatorFetch({
      specs: [
        {
          ...spec,
          paths: {
            '/report': {
              get: { responses: { '202': spec.paths['/report'].get.responses['202'] } },
            },
          },
        },
      ],
    });

    const response = await reportFetch('https://api.example.com/report', {
      headers: { accept: 'text/csv;q=0.9, application/xml' },
    });

    expect(response.status).toBe(202);
    expect(await response.text()).toBe('a,b');
    expect(response.headers.get('x-request-id')).toBe('00000000-0000-4000-8000-000000000000');
  });

  it('answers 406 when no content type is acceptable', async () => {
    const response = await fetch('https://api.example.com/report', {
      headers: { accept: 'application/xml' },
    });

    expect(response.status).toBe(406);
    expect((await response.json()).detail).toContain('application/json');
  });

  it('leaves out content types the most specific Accept range excludes with q=0', async () => {
    const { fetch: reportFetch } = createEmulatorFetch({
      specs: [
        {
          ...spec,
          paths: {
            '/report': {
              get: { responses: { '202': spec.paths['/report'].get.responses['202'] } },
            },
          },
        },
      ],
    });

    const response = await reportFetch('https://api.example.com/report', {
      headers: { accept: 'application/json;q=0, */*;q=1' },
    });

    expect(response.headers.get('content-type')).toBe('text/csv');
  });

  it.each([
    ['*/*', 'application/json', 'application/json'],
    ['*/*', undefined, 'application/json'],
    ['text/*', 'text/csv', 'text/csv'],
    ['text/*', '*/*', 'text/plain'],
  ])(
    'sends content declared as %s as a concrete type for Accept %s',
    async (declared, accept, sent) => {
      const { fetch: anyFetch } = createEmulatorFetch({
        specs: [
          {
            ...spec,
            paths: {
              '/any': {
                get: {
                  responses: {
                    '200': {
                      description: 'ok',
                      content: { [declared]: { schema: { type: 'string', example: 'x' } } },
                    },
                  },
                },
              },
            },
          },
        ],
      });

      const response = await anyFetch('https://api.example.com/any', {
        headers: accept ? { accept } : {},
      });

      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe(sent);
    }
  );

  it.each([undefined, 'application/json'])(
    'prefers declared application/json over an earlier */* for Accept %s',
    async (accept) => {
      const { fetch: anyFetch } = createEmulatorFetch({
        specs: [
          {
            ...spec,
            paths: {
              '/any': {
                get: {
                  responses: {
                    '200': {
                      description: 'ok',
                      content: {
                        '*/*': { schema: { type: 'string', example: 'wildcard' } },
                        'application/json': { schema: { type: 'string', example: 'json' } },
                      },
                    },
                  },
                },
              },
            },
          },
        ],
      });

      const response = await anyFetch('https://api.example.com/any', {
        headers: accept ? { accept } : {},
      });

      expect(response.headers.get('content-type')).toBe('application/json');
      expect(await response.json()).toBe('json');
    }
  );

  it('answers vendor JSON types the spec does not declare with its JSON content', async () => {
    const response = await fetch('https://api.example.com/report', {
      headers: { accept: 'application/vnd.github+json' },
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/json');
  });

  it('answers without a body when the response declares no content', async () => {
    const response = await fetch('https://api.example.com/empty', { method: 'DELETE' });

    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
  });

  it('answers operations without a success response with a status they declare', async () => {
    const { fetch: statusFetch, calls: statusCalls } = createEmulatorFetch({
      specs: [
        {
          ...spec,
          paths: {
            '/tarball': {
              get: {
                responses: {
                  '404': { description: 'missing' },
                  '302': {
                    description: 'redirect',
                    headers: { Location: { required: true, schema: { type: 'string' } } },
                  },
                },
              },
            },
            '/legacy': { get: { responses: { '410': { description: 'gone' } } } },
            '/errors': {
              get: { responses: { '5XX': { description: 'x' }, '4XX': { description: 'x' } } },
            },
            '/moved': {
              get: { responses: { '3XX': { description: 'x' }, '301': { description: 'x' } } },
            },
          },
        },
      ],
    });

    const statuses = [];
    for (const path of ['/tarball', '/legacy', '/errors', '/moved']) {
      const response = await statusFetch(`https://api.example.com${path}`);
      statuses.push(response.status);
    }

    expect(statuses).toEqual([302, 410, 400, 301]);
    expect(statusCalls.flatMap(({ responseViolations }) => responseViolations)).toEqual([]);
  });

  describe('echoing the request', () => {
    const issue = {
      type: 'object',
      required: ['id', 'title'],
      properties: {
        id: { type: 'integer' },
        key: { type: 'string', pattern: '^[A-Z]+-\\d+$' },
        title: { type: 'string', maxLength: 10 },
        open: { type: 'boolean' },
      },
    };
    const ok = (schema: unknown, example?: unknown) => ({
      '200': {
        description: 'ok',
        content: {
          'application/json': { schema, ...(example === undefined ? {} : { example }) },
        },
      },
    });
    const issues = {
      ...spec,
      paths: {
        '/issues': {
          post: {
            requestBody: { content: { 'application/json': { schema: { type: 'object' } } } },
            responses: ok(issue),
          },
        },
        '/issues/{id}': {
          get: {
            parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
            responses: ok(issue),
          },
        },
        '/keys/{key}': {
          get: {
            parameters: [{ name: 'key', in: 'path', required: true, schema: { type: 'string' } }],
            responses: ok(issue),
          },
        },
        '/examples/{id}': {
          get: {
            parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
            responses: ok(issue, { id: 1, title: 'From docs' }),
          },
        },
        '/schema-examples/{id}': {
          get: {
            parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
            responses: ok({ ...issue, example: { id: 1, title: 'From docs' } }),
          },
        },
        '/property-examples/{id}': {
          get: {
            parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
            responses: ok({
              type: 'object',
              properties: { id: { type: 'integer', example: 1 } },
            }),
          },
        },
      },
    };
    const json = async (
      options: Partial<Parameters<typeof createEmulatorFetch>[0]>,
      url: string,
      init?: RequestInit
    ) => (await createEmulatorFetch({ specs: [issues], ...options }).fetch(url, init)).json();

    it('answers a path parameter and top-level body properties with their values', async () => {
      expect(await json({}, 'https://api.example.com/issues/42')).toEqual(
        expect.objectContaining({ id: 42 })
      );
      expect(
        await json({}, 'https://api.example.com/issues', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ title: 'Login', open: true, unknown: 'x' }),
        })
      ).toEqual({ id: 0, title: 'Login', key: expect.any(String), open: true });
    });

    it('keeps the sample where the value does not fit the response schema', async () => {
      expect(await json({}, 'https://api.example.com/issues/abc')).toEqual(
        expect.objectContaining({ id: 0 })
      );
      expect(
        await json({}, 'https://api.example.com/issues', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ title: 'Far too long a title', id: 'seven' }),
        })
      ).toEqual(expect.objectContaining({ id: 0, title: 'string' }));
      expect(await json({}, 'https://api.example.com/keys/lowercase')).toEqual(
        expect.not.objectContaining({ key: 'lowercase' })
      );
      expect(await json({}, 'https://api.example.com/keys/OPS-7')).toEqual(
        expect.objectContaining({ key: 'OPS-7' })
      );
    });

    it("serves the vendor's examples as they are, and boundary samples unechoed", async () => {
      expect(await json({}, 'https://api.example.com/examples/42')).toEqual({
        id: 1,
        title: 'From docs',
      });
      expect(await json({}, 'https://api.example.com/schema-examples/42')).toEqual({
        id: 1,
        title: 'From docs',
      });
      expect(await json({ sampling: 'boundary' }, 'https://api.example.com/issues/42')).toEqual(
        expect.not.objectContaining({ id: 42 })
      );
    });

    it("replaces a single property's example with the request's value", async () => {
      expect(await json({}, 'https://api.example.com/property-examples/42')).toEqual({ id: 42 });
    });
  });

  it("answers at the schema bounds with sampling: 'boundary', fixtures still winning", async () => {
    const { fetch: boundaryFetch, calls: boundaryCalls } = createEmulatorFetch({
      specs: [
        {
          ...spec,
          paths: {
            '/report': spec.paths['/report'],
            '/monitors': {
              get: {
                responses: {
                  '200': {
                    description: 'ok',
                    content: {
                      'application/json': {
                        example: [{ name: 'cpu' }],
                        schema: {
                          type: 'array',
                          maxItems: 2,
                          items: {
                            type: 'object',
                            properties: {
                              name: { type: 'string', maxLength: 5 },
                              priority: { type: 'integer', minimum: 1, maximum: 5 },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      ],
      sampling: 'boundary',
      fixtures: [
        {
          operation: { method: 'get', path: '/report' },
          response: { status: 200, body: { rows: 1 } },
        },
      ],
    });

    const response = await boundaryFetch('https://api.example.com/monitors');
    const report = await boundaryFetch('https://api.example.com/report');

    expect(await response.json()).toEqual([
      { name: 'strin', priority: 5 },
      { name: 'strin', priority: 5 },
    ]);
    expect(boundaryCalls[0].responseViolations).toEqual([]);
    expect(await report.json()).toEqual({ rows: 1 });
  });

  it('serves the first media type example that matches the schema, following refs', async () => {
    const { fetch: exampleFetch } = createEmulatorFetch({
      specs: [
        {
          ...spec,
          paths: {
            '/count': {
              get: {
                responses: {
                  '200': {
                    description: 'ok',
                    content: {
                      'application/json': {
                        schema: { type: 'object', required: ['count'] },
                        example: { total: 1 },
                        examples: { real: { $ref: '#/components/examples/Count' } },
                      },
                    },
                  },
                },
              },
            },
          },
          components: { examples: { Count: { value: { count: 3 } } } },
        },
      ],
    });

    expect(await (await exampleFetch('https://api.example.com/count')).json()).toEqual({
      count: 3,
    });
  });

  it('skips schema examples that contradict their schema and keeps samples in bounds', async () => {
    const member = {
      type: 'object',
      required: ['id'],
      // Trello's style: examples that break the schema they illustrate.
      example: { name: 'no id' },
      properties: {
        id: { type: 'string', pattern: '^[0-9a-fA-F]{24}$', example: '5abbe4b7ddc1b351ef961414' },
        joined: { type: 'string', format: 'date', example: '2018-04-26T17:03:25.155Z' },
        count: { type: 'string', example: 0, default: '0' },
        score: { type: 'integer', minimum: 1, maximum: 10, multipleOf: 5 },
        tags: { type: 'array', items: { type: 'string' }, maxItems: 0 },
        // The first variant's sample matches both variants, the second's only the second.
        badge: {
          oneOf: [
            {
              type: 'object',
              additionalProperties: false,
              properties: { label: { type: 'string' } },
            },
            {
              type: 'object',
              properties: { label: { type: 'string' }, url: { type: 'string' } },
            },
          ],
        },
      },
    };
    const memberEmulator = createEmulatorFetch({
      specs: [
        {
          openapi: '3.0.3',
          info: { title: 'Test', version: '1' },
          servers: [{ url: 'https://api.example.com' }],
          paths: {
            '/member': {
              get: {
                responses: {
                  '200': {
                    description: 'ok',
                    content: { 'application/json': { schema: member } },
                  },
                },
              },
            },
          },
        },
      ],
    });

    const body = await (await memberEmulator.fetch('https://api.example.com/member')).json();

    expect(body).toEqual({
      id: '5abbe4b7ddc1b351ef961414',
      joined: '2026-01-01',
      count: '0',
      score: 5,
      tags: [],
      badge: { label: 'string', url: 'string' },
    });
    expect(memberEmulator.calls[0].responseViolations).toEqual([]);
  });
});
