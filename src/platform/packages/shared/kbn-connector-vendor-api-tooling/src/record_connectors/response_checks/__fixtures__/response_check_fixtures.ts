/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { lazySchema, z } from '@kbn/zod/v4';
import type { ActionDefinition, ConnectorSpec } from '@kbn/connector-specs';
import { checkResponseHandling } from '../check_response_handling';
import type { ResponseHandlingFinding } from '../response_findings';

export const V1 = 'https://api.example.com/v1';

const item = {
  type: 'object',
  required: ['id', 'name'],
  properties: { id: { type: 'string' }, name: { type: 'string', maxLength: 255 } },
};

const json = (schema: unknown) => ({
  description: 'response',
  content: { 'application/json': { schema } },
});

export const specs = {
  v1: {
    openapi: '3.0.3',
    info: { title: 'Example', version: 'v1' },
    servers: [{ url: V1 }],
    security: [{ bearer: [] }],
    paths: {
      '/items': {
        get: {
          parameters: [
            { name: 'cursor', in: 'query', schema: { type: 'string' } },
            { name: 'limit', in: 'query', schema: { type: 'integer', maximum: 5000 } },
          ],
          responses: {
            '200': json({
              type: 'object',
              required: ['items'],
              properties: {
                items: { type: 'array', items: item },
                next: { type: 'string', nullable: true },
              },
            }),
          },
        },
      },
      '/tags': {
        get: {
          parameters: [
            { name: 'offset', in: 'query', schema: { type: 'integer' } },
            { name: 'limit', in: 'query', schema: { type: 'integer', maximum: 5000 } },
          ],
          responses: { '200': json({ type: 'array', items: item }) },
        },
      },
      '/items/{id}': {
        get: {
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': json(item), '404': json({ type: 'object' }) },
        },
        delete: {
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': json(item), '404': json({ type: 'object' }) },
        },
      },
    },
    components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } } },
  },
};

export const pagination = [
  {
    operation: { method: 'get', path: '/items', source: 'v1' },
    pagination: {
      style: 'cursor',
      request: { cursorParam: 'cursor', sizeParam: 'limit' },
      response: { itemsPath: 'items', nextPath: 'next' },
      end: 'null',
    },
  },
  {
    // The body is the collection.
    operation: { method: 'get', path: '/tags', source: 'v1' },
    pagination: {
      style: 'offset',
      request: { offsetParam: 'offset', sizeParam: 'limit' },
      response: { itemsPath: '' },
    },
  },
] as const;

export const action = <T>(
  input: z.ZodType<T>,
  handler: ActionDefinition<T>['handler'],
  scope: ActionDefinition<T>['scope'] = 'read'
): ActionDefinition<T> => ({ input, handler, scope });

export interface Page {
  readonly items: Array<{ id: string; name: string }>;
  readonly next?: string | null;
}

export const noInput = lazySchema(() => z.object({}));

export const idInput = lazySchema(() => z.object({ id: z.string() }));

export const connector: ConnectorSpec = {
  metadata: {
    id: '.example',
    displayName: 'Example',
    description: 'Example',
    minimumLicense: 'enterprise',
    supportedFeatureIds: ['workflows'],
  },
  auth: { types: ['bearer'] },
  test: { enabled: false, handler: async () => ({}) },
  actions: {
    // Pages until the vendor says there are no more, and returns every item.
    listAll: action(noInput, async ({ client }) => {
      const all: Page['items'] = [];
      let cursor: string | undefined;
      do {
        const { data } = await client.get<Page>(`${V1}/items`, { params: { cursor, limit: 5 } });
        all.push(...data.items);
        cursor = data.next ?? undefined;
      } while (cursor);
      return all;
    }),
    // Broken: the vendor ends a collection with `next: null`, which is not `undefined`, so it
    // asks for the page after the last one for ever.
    listLooping: action(noInput, async ({ client }) => {
      const all: Page['items'] = [];
      let cursor: string | null | undefined;
      for (;;) {
        const { data } = await client.get<Page>(`${V1}/items`, { params: { cursor, limit: 5 } });
        all.push(...data.items);
        if (data.next === undefined) {
          return all;
        }
        cursor = data.next;
      }
    }),
    // Broken: stops on the page without a next cursor before it keeps that page's items.
    listDropsLast: action(noInput, async ({ client }) => {
      const all: Page['items'] = [];
      let cursor: string | undefined;
      for (;;) {
        const { data } = await client.get<Page>(`${V1}/items`, { params: { cursor, limit: 5 } });
        if (!data.next) {
          return all;
        }
        all.push(...data.items);
        cursor = data.next;
      }
    }),
    // Pages a body that is the collection by offset until a short page.
    listTags: action(noInput, async ({ client }) => {
      const all: Page['items'] = [];
      for (let offset = 0; ; offset += 5) {
        const { data } = await client.get<Page['items']>(`${V1}/tags`, {
          params: { offset, limit: 5 },
        });
        all.push(...data);
        if (data.length < 5) {
          return all;
        }
      }
    }),
    // Broken: drops the first item when it joins the pages, which items 10 and 11 hide from a
    // search for a part of "string-1".
    listDropsFirst: action(noInput, async ({ client }) => {
      const all: Page['items'] = [];
      let cursor: string | undefined;
      do {
        const { data } = await client.get<Page>(`${V1}/items`, { params: { cursor, limit: 5 } });
        all.push(...data.items);
        cursor = data.next ?? undefined;
      } while (cursor);
      return all.slice(1);
    }),
    // Broken like listDropsLast, with a page size that only several pages of 500 exercise.
    listDropsLastBig: action(noInput, async ({ client }) => {
      const all: Page['items'] = [];
      let cursor: string | undefined;
      for (;;) {
        const { data } = await client.get<Page>(`${V1}/items`, { params: { cursor, limit: 500 } });
        if (!data.next) {
          return all;
        }
        all.push(...data.items);
        cursor = data.next;
      }
    }),
    // Leaves paging to the caller: one request, and the cursor back.
    listPage: action(noInput, async ({ client }) => {
      const { data } = await client.get<Page>(`${V1}/items`, { params: { limit: 5 } });
      return { items: data.items, next: data.next };
    }),
    // Broken: a list that comes back empty when the vendor fails, for an operation that declares
    // no error status.
    listSwallowing: action(noInput, async ({ client }) => {
      try {
        return (await client.get<Page>(`${V1}/items`, { params: { limit: 5 } })).data.items;
      } catch {
        return [];
      }
    }),
    // Fails with the vendor's message.
    getItem: action(idInput, async ({ client }, { id }) => {
      try {
        return (await client.get(`${V1}/items/${id}`)).data;
      } catch (error) {
        const { response } = error as { response?: { data?: { message?: string } } };
        throw new Error(`Could not get item ${id}: ${response?.data?.message ?? 'unknown error'}`);
      }
    }),
    // Broken: reads an error body that the vendor doesn't send, and crashes on the missing field.
    getItemCrashing: action(idInput, async ({ client }, { id }) => {
      try {
        return (await client.get(`${V1}/items/${id}`)).data;
      } catch (error) {
        const { response } = error as { response: { data: { error: { message: string } } } };
        throw new Error(response.data.error.message);
      }
    }),
    // Broken: hides every failure behind an empty result.
    getItemSwallowing: action(idInput, async ({ client }, { id }) => {
      try {
        return (await client.get(`${V1}/items/${id}`)).data;
      } catch {
        return null;
      }
    }),
    // Answers a 404 with a result, as "no such item" is an answer, and throws on any failure.
    getItemOrNothing: action(idInput, async ({ client }, { id }) => {
      try {
        return (await client.get(`${V1}/items/${id}`)).data;
      } catch (error) {
        const { response } = error as { response?: { status?: number } };
        if (response?.status === 404) {
          return { found: false };
        }
        throw error;
      }
    }),
    // Broken: a change that is reported as done when the item doesn't exist.
    deleteItemSwallowing: action(
      idInput,
      async ({ client }, { id }) => {
        try {
          return (await client.delete(`${V1}/items/${id}`)).data;
        } catch (error) {
          const { response } = error as { response?: { status?: number } };
          if (response?.status === 404) {
            return { deleted: true };
          }
          throw error;
        }
      },
      'destroy'
    ),
    // Calls another operation for each value of an enum input, as GCP IAM's getIamPolicy does for
    // its resource types. Broken for the second one: it reads an error body the vendor doesn't send.
    getEither: action(z.object({ kind: z.enum(['item', 'tag']) }), async ({ client }, { kind }) => {
      try {
        return (await client.get(kind === 'item' ? `${V1}/items/1` : `${V1}/tags`)).data;
      } catch (error) {
        const { response } = error as { response: { data: { message?: string; error?: unknown } } };
        if (kind === 'tag') {
          throw new Error((response.data.error as { message: string }).message);
        }
        throw new Error(response.data.message ?? 'failed');
      }
    }),
    // Broken like listDropsLast, for pages too large for two and a half of them to be built.
    listDropsLastHuge: action(noInput, async ({ client }) => {
      const all: Page['items'] = [];
      let cursor: string | undefined;
      for (;;) {
        const { data } = await client.get<Page>(`${V1}/items`, { params: { cursor, limit: 2000 } });
        if (!data.next) {
          return all;
        }
        all.push(...data.items);
        cursor = data.next;
      }
    }),
    // Only works with the response its fixture gives it, and fails on a sampled item.
    getItemNeedsOverride: action(idInput, async ({ client }, { id }) => {
      const { data } = await client.get<{ name: string }>(`${V1}/items/${id}`);
      if (data.name !== 'needed') {
        throw new Error(`Unexpected item ${data.name}`);
      }
      return data;
    }),
    listNeedsOverride: action(noInput, async ({ client }) => {
      const { data } = await client.get<Page>(`${V1}/items`, { params: { limit: 5 } });
      if (data.items.length !== 1 || data.items[0].name !== 'needed') {
        throw new Error('Unexpected items');
      }
      return data.items;
    }),
    // Broken: asks again for as long as the name is longer than usual, which only a response at
    // the schema's bounds is.
    getItemLooping: action(idInput, async ({ client }, { id }) => {
      const { data } = await client.get<{ name: string }>(`${V1}/items/${id}`);
      while (data.name.length > 100) {
        await client.get(`${V1}/items/${id}`);
      }
      return data;
    }),
    // Broken: can't handle a name at the vendor's limit.
    getItemShortName: action(idInput, async ({ client }, { id }) => {
      const { data } = await client.get<{ name: string }>(`${V1}/items/${id}`);
      if (data.name.length > 100) {
        throw new Error(`The name is ${data.name.length} characters long`);
      }
      return data;
    }),
  },
};

export const check = (options: Partial<Parameters<typeof checkResponseHandling>[0]> = {}) =>
  checkResponseHandling({ connector, specs, pagination, ...options });

export const kindsOf = (findings: readonly ResponseHandlingFinding[], name: string) =>
  [
    ...new Set(findings.filter(({ action: found }) => found === name).map(({ kind }) => kind)),
  ].sort();
