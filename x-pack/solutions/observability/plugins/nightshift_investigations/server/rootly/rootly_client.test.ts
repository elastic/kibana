/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createRootlyClient, RootlyRequestError, type ExecuteRootlyRequest } from './rootly_client';

const row = (id: string, attributes: Record<string, unknown> = {}) => ({
  id,
  type: 'incidents',
  attributes,
});

/** A Rootly that serves `rows` in pages of the size asked for, like the real list endpoints. */
const createFakeRootly = (rows: ReturnType<typeof row>[]) => {
  const calls: Array<{ path: string; query: Record<string, string | number> }> = [];
  const execute: ExecuteRootlyRequest = async ({ path, query = {} }) => {
    calls.push({ path, query });
    const size = Number(query['page[size]']);
    const number = Number(query['page[number]']);
    const slice = rows.slice((number - 1) * size, number * size);
    const hasNext = number * size < rows.length;
    return {
      status: 'ok',
      data: {
        status: 200,
        data: { data: slice, meta: { next_page: hasNext ? number + 1 : null } },
      },
    };
  };
  return { execute, calls };
};

describe('createRootlyClient', () => {
  it('reads a list in small pages until it ends', async () => {
    const { execute, calls } = createFakeRootly(
      Array.from({ length: 23 }, (_, index) => row(`r${index}`))
    );

    const { data } = await createRootlyClient({ execute }).list('/incidents', {});

    expect(data).toHaveLength(23);
    expect(calls.map(({ query }) => query['page[number]'])).toEqual([1, 2, 3]);
    expect(calls.every(({ query }) => query['page[size]'] === 10)).toBe(true);
  });

  it('stops at the limit without reading further pages', async () => {
    const { execute, calls } = createFakeRootly(
      Array.from({ length: 100 }, (_, index) => row(`r${index}`))
    );

    const { data } = await createRootlyClient({ execute }).list('/incidents', {}, { limit: 12 });

    expect(data).toHaveLength(12);
    expect(calls).toHaveLength(2);
  });

  it('stops at the first row the caller does not want', async () => {
    const { execute } = createFakeRootly(
      Array.from({ length: 30 }, (_, index) => row(`r${index}`, { n: index }))
    );

    const { data } = await createRootlyClient({ execute }).list(
      '/incidents',
      {},
      { stop: (item) => Number(item.attributes.n) >= 14 }
    );

    expect(data).toHaveLength(14);
  });

  it('always sends the JSON:API headers and keeps the caller query', async () => {
    const seen: unknown[] = [];
    const execute: ExecuteRootlyRequest = async (params) => {
      seen.push(params);
      return { status: 'ok', data: { status: 200, data: { data: [], meta: {} } } };
    };

    await createRootlyClient({ execute }).list('/post_mortems', { 'filter[status]': 'published' });

    expect(seen[0]).toMatchObject({
      method: 'GET',
      path: '/post_mortems',
      query: { 'filter[status]': 'published', 'page[size]': 10, 'page[number]': 1 },
      headers: {
        Accept: 'application/vnd.api+json',
        'Content-Type': 'application/vnd.api+json',
      },
    });
  });

  it('turns a connector error or an HTTP error into a RootlyRequestError', async () => {
    const failing = createRootlyClient({
      execute: async () => ({ status: 'error', message: 'boom' }),
    });
    const unauthorized = createRootlyClient({
      execute: async () => ({ status: 'ok', data: { status: 401, data: {} } }),
    });

    await expect(failing.get('/teams')).rejects.toBeInstanceOf(RootlyRequestError);
    await expect(unauthorized.get('/teams')).rejects.toThrow('HTTP 401');
  });

  it('returns a single resource with its included rows', async () => {
    const execute: ExecuteRootlyRequest = async () => ({
      status: 'ok',
      data: {
        status: 200,
        data: {
          data: row('i1', { title: 'T' }),
          included: [{ id: 's1', type: 'services', attributes: { name: 'checkout' } }],
        },
      },
    });

    const result = await createRootlyClient({ execute }).get('/incidents/i1');

    expect(result.data?.id).toBe('i1');
    expect(result.included.map(({ id }) => id)).toEqual(['s1']);
  });
});
