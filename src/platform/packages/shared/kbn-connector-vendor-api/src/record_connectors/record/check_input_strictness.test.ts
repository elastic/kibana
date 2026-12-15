/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ContractCall } from '../../emulator/fetch/emulator_types';
import type { OpenApiDocument } from '../../emulator/schema/types';
import { z } from '@kbn/zod/v4';
import { checkInputStrictness } from './check_input_strictness';
import { toInputJsonSchema } from './generate_action_inputs';

const looseOf = (options: Parameters<typeof checkInputStrictness>[0]) =>
  checkInputStrictness(options).loose;

const call = (method: string, path: string, url: string, source = 'v1'): ContractCall =>
  ({
    request: `${method.toUpperCase()} ${url}`,
    matched: { method: method.toLowerCase(), path, source },
  }) as ContractCall;

const document = (paths: Record<string, unknown>, components?: unknown): OpenApiDocument =>
  ({
    openapi: '3.0.0',
    paths,
    ...(components === undefined ? {} : { components }),
  }) as OpenApiDocument;

describe('checkInputStrictness', () => {
  it('reports an input with no format where the vendor requires a uuid', () => {
    const problems = looseOf({
      inputSchema: { type: 'object', properties: { jobId: { type: 'string' } } },
      runs: [
        {
          input: { jobId: '3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b' },
          calls: [call('get', '/v3/jobs/{job_id}', 'https://x.test/v3/jobs/3f2a')],
        },
      ],
      documents: {
        v1: document({
          '/v3/jobs/{job_id}': {
            get: {
              parameters: [
                { name: 'job_id', in: 'path', schema: { type: 'string', format: 'uuid' } },
              ],
            },
          },
        }),
      },
    });
    expect(problems).toEqual([
      {
        input: 'jobId',
        operation: 'GET /v3/jobs/{job_id}',
        parameter: 'path job_id',
        gap: { keyword: 'format', vendor: 'uuid', connector: 'nothing' },
      },
    ]);
  });

  it('follows a renamed input through the request URL', () => {
    const problems = looseOf({
      inputSchema: { type: 'object', properties: { cardId: { type: 'string' } } },
      runs: [
        {
          input: { cardId: '5abbe4b7ddc1b351ef961415' },
          calls: [
            call('get', '/cards/{id}', 'https://api.trello.com/1/cards/5abbe4b7ddc1b351ef961415'),
          ],
        },
      ],
      documents: {
        v1: document({
          '/cards/{id}': {
            get: {
              parameters: [
                { name: 'id', in: 'path', schema: { type: 'string', pattern: '^[0-9a-f]{24}$' } },
              ],
            },
          },
        }),
      },
    });
    expect(problems).toEqual([
      {
        input: 'cardId',
        operation: 'GET /cards/{id}',
        parameter: 'path id',
        gap: { keyword: 'pattern', vendor: '^[0-9a-f]{24}$', connector: 'nothing' },
      },
    ]);
  });

  it('matches a query parameter whose spelling differs', () => {
    const problems = looseOf({
      inputSchema: { type: 'object', properties: { pageSize: { type: 'integer' } } },
      runs: [{ input: { pageSize: 10 }, calls: [call('get', '/items', 'https://x.test/items')] }],
      documents: {
        v1: document({
          '/items': {
            get: {
              parameters: [
                { name: 'page_size', in: 'query', schema: { type: 'integer', maximum: 100 } },
              ],
            },
          },
        }),
      },
    });
    expect(problems).toMatchObject([
      { input: 'pageSize', parameter: 'query page_size', gap: { keyword: 'maximum' } },
    ]);
  });

  it('compares request body properties and resolves their refs', () => {
    const problems = looseOf({
      inputSchema: { type: 'object', properties: { start: { type: 'string' } } },
      runs: [
        {
          input: { start: '2026-11-17' },
          calls: [call('post', '/downtime', 'https://x.test/downtime')],
        },
      ],
      documents: {
        v1: document(
          {
            '/downtime': {
              post: {
                requestBody: {
                  content: {
                    'application/json': {
                      schema: {
                        type: 'object',
                        properties: { start: { $ref: '#/components/schemas/Timestamp' } },
                      },
                    },
                  },
                },
              },
            },
          },
          { schemas: { Timestamp: { type: 'string', format: 'date-time' } } }
        ),
      },
    });
    expect(problems).toMatchObject([
      { input: 'start', parameter: 'body start', gap: { keyword: 'format', vendor: 'date-time' } },
    ]);
  });

  it('follows a body the vendor wraps, as Datadog wraps a downtime schedule', () => {
    const problems = looseOf({
      inputSchema: { type: 'object', properties: { start: { type: 'string' } } },
      runs: [
        {
          input: { start: 'tomorrow' },
          calls: [call('post', '/api/v2/downtime', 'https://x.test/api/v2/downtime')],
        },
      ],
      documents: {
        v1: document({
          '/api/v2/downtime': {
            post: {
              requestBody: {
                content: {
                  'application/json': {
                    schema: {
                      type: 'object',
                      properties: {
                        data: {
                          type: 'object',
                          properties: {
                            attributes: {
                              type: 'object',
                              properties: {
                                schedule: {
                                  type: 'object',
                                  properties: {
                                    start: { type: 'string', format: 'date-time' },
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
            },
          },
        }),
      },
    });
    expect(problems).toMatchObject([
      {
        input: 'start',
        parameter: 'body data.attributes.schedule.start',
        gap: { keyword: 'format', vendor: 'date-time' },
      },
    ]);
  });

  it('compares an input only with the closest of the body fields its name matches', () => {
    const kinds = { type: 'string', enum: ['cidr', 'fqdn'] };
    const problems = looseOf({
      inputSchema: {
        type: 'object',
        properties: {
          value: { type: 'string', maxLength: 4096 },
          remoteHosts: { type: 'array', items: { type: 'object', properties: { type: kinds } } },
          localPort: {
            type: 'object',
            properties: { type: { type: 'string', enum: ['any', 'ports'] } },
          },
        },
      },
      runs: [
        {
          input: { value: 'v', remoteHosts: [{ type: 'cidr' }], localPort: { type: 'any' } },
          calls: [call('post', '/rules', 'https://x.test/rules')],
        },
      ],
      documents: {
        v1: document({
          '/rules': {
            post: {
              requestBody: {
                content: {
                  'application/json': {
                    schema: {
                      type: 'object',
                      properties: {
                        Value: { type: 'string', maxLength: 4096 },
                        Tags: {
                          type: 'array',
                          items: { type: 'object', properties: { Value: { maxLength: 256 } } },
                        },
                        data: {
                          type: 'object',
                          properties: {
                            remoteHosts: {
                              type: 'array',
                              items: { type: 'object', properties: { type: kinds } },
                            },
                            localPort: {
                              type: 'object',
                              properties: { type: { type: 'string', enum: ['any', 'ports'] } },
                            },
                            application: {
                              type: 'object',
                              properties: { type: { type: 'string', enum: ['path'] } },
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
        }),
      },
    });
    expect(problems).toEqual([]);
  });

  it('says nothing when the input is already at least as strict', () => {
    expect(
      looseOf({
        inputSchema: {
          type: 'object',
          properties: { jobId: { type: 'string', format: 'uuid' } },
        },
        runs: [
          {
            input: { jobId: '3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b' },
            calls: [call('get', '/jobs/{job_id}', 'https://x.test/jobs/3f2a')],
          },
        ],
        documents: {
          v1: document({
            '/jobs/{job_id}': {
              get: {
                parameters: [
                  { name: 'job_id', in: 'path', schema: { type: 'string', format: 'uuid' } },
                ],
              },
            },
          }),
        },
      })
    ).toEqual([]);
  });

  it('leaves out an input the connector declares deliberately loose', () => {
    const options = {
      inputSchema: { type: 'object', properties: { jobId: { type: 'string' } } },
      runs: [
        {
          input: { jobId: 'abc' },
          calls: [call('get', '/jobs/{job_id}', 'https://x.test/jobs/abc')],
        },
      ],
      documents: {
        v1: document({
          '/jobs/{job_id}': {
            get: {
              parameters: [
                { name: 'job_id', in: 'path', schema: { type: 'string', format: 'uuid' } },
              ],
            },
          },
        }),
      },
    };
    expect(looseOf(options)).toHaveLength(1);
    expect(checkInputStrictness({ ...options, allowed: ['jobId'] })).toEqual({
      loose: [],
      unusedAllowed: [],
    });
  });

  it('names the deliberately loose inputs that are no looser than their vendor field', () => {
    const options = {
      inputSchema: {
        type: 'object',
        properties: { jobId: { type: 'string', format: 'uuid' }, note: { type: 'string' } },
      },
      runs: [
        {
          input: { jobId: '3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b' },
          calls: [call('get', '/jobs/{job_id}', 'https://x.test/jobs/3f2a1b4c')],
        },
      ],
      documents: {
        v1: document({
          '/jobs/{job_id}': {
            get: {
              parameters: [
                { name: 'job_id', in: 'path', schema: { type: 'string', format: 'uuid' } },
              ],
            },
          },
        }),
      },
      allowed: ['jobId', 'note'],
    };
    expect(checkInputStrictness(options).unusedAllowed).toEqual(['jobId', 'note']);
    expect(checkInputStrictness({ ...options, runs: [] }).unusedAllowed).toEqual([]);
  });

  it('says nothing about an operation no call matched', () => {
    expect(
      looseOf({
        inputSchema: { type: 'object', properties: { jobId: { type: 'string' } } },
        runs: [{ input: { jobId: 'abc' }, calls: [] }],
        documents: {
          v1: document({
            '/jobs/{job_id}': {
              get: {
                parameters: [
                  { name: 'job_id', in: 'path', schema: { type: 'string', format: 'uuid' } },
                ],
              },
            },
          }),
        },
      })
    ).toEqual([]);
  });

  it('reports each gap once however many runs found it', () => {
    const one = {
      input: { jobId: 'abc' },
      calls: [call('get', '/jobs/{job_id}', 'https://x.test/jobs/abc')],
    };
    expect(
      looseOf({
        inputSchema: { type: 'object', properties: { jobId: { type: 'string' } } },
        runs: [one, { ...one, input: { jobId: 'def' } }],
        documents: {
          v1: document({
            '/jobs/{job_id}': {
              get: {
                parameters: [
                  { name: 'job_id', in: 'path', schema: { type: 'string', format: 'uuid' } },
                ],
              },
            },
          }),
        },
      })
    ).toHaveLength(1);
  });

  it('compares an array input against the item rules of the field it feeds', () => {
    expect(
      looseOf({
        inputSchema: {
          type: 'object',
          properties: { tags: { type: 'array', items: { type: 'string' } } },
        },
        runs: [{ input: { tags: ['a'] }, calls: [call('post', '/scan', 'https://x.test/scan')] }],
        documents: {
          v1: document({
            '/scan': {
              post: {
                requestBody: {
                  content: {
                    'application/json': {
                      schema: {
                        type: 'object',
                        properties: { tags: { type: 'string', maxLength: 30 } },
                      },
                    },
                  },
                },
              },
            },
          }),
        },
      })
    ).toMatchObject([{ input: 'tags', gap: { keyword: 'maxLength', vendor: '30' } }]);
  });

  describe('with the JSON Schema zod writes', () => {
    const bodyDocument = (properties: Record<string, unknown>) => ({
      v1: document({
        '/items': {
          post: {
            requestBody: {
              content: {
                'application/json': { schema: { type: 'object', properties } },
              },
            },
          },
        },
      }),
    });
    const check = (input: z.ZodType, value: unknown, properties: Record<string, unknown>) =>
      looseOf({
        inputSchema: toInputJsonSchema({ input }),
        runs: [{ input: value, calls: [call('post', '/items', 'https://x.test/items')] }],
        documents: bodyDocument(properties),
      });

    it('compares an input inside a nullable object', () => {
      expect(
        check(
          z.object({ filter: z.object({ query: z.string() }).nullable() }),
          { filter: { query: 'x' } },
          { filter: { type: 'object', properties: { query: { type: 'string', maxLength: 10 } } } }
        )
      ).toMatchObject([{ input: 'filter.query', gap: { keyword: 'maxLength', vendor: '10' } }]);
    });

    it('compares the values of a record', () => {
      expect(
        check(
          z.object({ labels: z.record(z.string(), z.string()) }),
          { labels: { value: 'x' } },
          { value: { type: 'string', maxLength: 63 } }
        )
      ).toMatchObject([{ input: 'labels.value', gap: { keyword: 'maxLength', vendor: '63' } }]);
    });

    it('compares an input in either branch of a discriminated union', () => {
      const input = z.object({
        target: z.discriminatedUnion('kind', [
          z.object({ kind: z.literal('id'), id: z.string() }),
          z.object({ kind: z.literal('name'), name: z.string().max(10) }),
        ]),
      });
      expect(
        check(
          input,
          { target: { kind: 'id', id: 'x' } },
          { id: { type: 'string', format: 'uuid' } }
        )
      ).toMatchObject([{ input: 'target.id', gap: { keyword: 'format', vendor: 'uuid' } }]);
    });

    it("takes zod's positive integer for the vendor's minimum of 1", () => {
      expect(
        check(
          z.object({ limit: z.number().int().positive().max(100) }),
          { limit: 5 },
          {
            limit: { type: 'integer', minimum: 1, maximum: 100 },
          }
        )
      ).toEqual([]);
    });

    it("takes zod's uuid and guid for the vendor's uuid format", () => {
      for (const id of [z.string().uuid(), z.guid()]) {
        expect(
          check(
            z.object({ id }),
            { id: '3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b' },
            {
              id: { type: 'string', format: 'uuid' },
            }
          )
        ).toEqual([]);
      }
    });

    it('reports a nullable input as loose as its non-null half', () => {
      expect(
        check(
          z.object({ note: z.string().max(500).nullable() }),
          { note: 'x' },
          {
            note: { type: 'string', maxLength: 100 },
          }
        )
      ).toMatchObject([
        { input: 'note', gap: { keyword: 'maxLength', vendor: '100', connector: '500' } },
      ]);
    });
  });

  it('skips a call whose source it was not given, rather than comparing with another spec', () => {
    expect(
      looseOf({
        inputSchema: { type: 'object', properties: { jobId: { type: 'string' } } },
        runs: [
          {
            input: { jobId: 'x' },
            calls: [call('get', '/v3/jobs/{job_id}', 'https://x.test/v3/jobs/x', 'graphql')],
          },
        ],
        documents: {
          v1: document({
            '/v3/jobs/{job_id}': {
              get: {
                parameters: [
                  { name: 'job_id', in: 'path', schema: { type: 'string', format: 'uuid' } },
                ],
              },
            },
          }),
        },
      })
    ).toEqual([]);
  });
});
