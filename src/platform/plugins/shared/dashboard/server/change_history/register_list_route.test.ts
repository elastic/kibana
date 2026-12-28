/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { CoreSetup } from '@kbn/core/server';
import { httpServerMock, httpServiceMock } from '@kbn/core-http-server-internal/mocks';

import { registerHistoryListRoute } from './register_list_route';
import { getChangeHistoryContext } from './utils';

jest.mock('./utils', () => ({
  ...jest.requireActual('./utils'),
  getChangeHistoryContext: jest.fn(),
}));

const mockedGetContext = getChangeHistoryContext as jest.Mock;

const getItem = (
  id: string,
  overrides: { user?: { name: string; id?: string }; metadata?: Record<string, unknown> } = {}
) => ({
  '@timestamp': '2026-01-01T00:00:00.000Z',
  user: { name: `name-${id}`, id: `uid-${id}` },
  event: { id, action: 'dashboard_update' },
  object: { sequence: Number(id.replace('c', '')), snapshot: {} },
  ...overrides,
});

const setup = () => {
  const bulkGet = jest.fn().mockResolvedValue([]);
  const coreSetup = {
    getStartServices: jest.fn().mockResolvedValue([{ userProfile: { bulkGet } }]),
  } as unknown as CoreSetup<never, never>;
  const router = httpServiceMock.createRouter();
  registerHistoryListRoute(coreSetup as never, router);
  expect(router.get).toHaveBeenCalledWith(
    expect.objectContaining({ path: '/internal/dashboard/change_history/{id}' }),
    expect.any(Function)
  );
  return { handler: router.get.mock.calls[0][1], bulkGet };
};

const run = async (
  items: unknown[],
  query: { page?: number; per_page?: number } = {},
  total = items.length,
  currentSequence: number | undefined = 2
) => {
  const { handler, bulkGet } = setup();
  const client = { getHistory: jest.fn().mockResolvedValue({ total, items }) };
  mockedGetContext.mockResolvedValue({ client, spaceId: 'my-space', currentSequence });
  const res = httpServerMock.createResponseFactory();
  await handler(
    {} as never,
    httpServerMock.createKibanaRequest({ params: { id: 'dash-1' }, query }),
    res
  );
  return { res, client, bulkGet };
};

describe('list route', () => {
  beforeEach(() => jest.resetAllMocks());

  it('returns the error response from the context check', async () => {
    const { handler } = setup();
    const error = { status: 503 };
    mockedGetContext.mockResolvedValue({ error });

    await expect(
      handler(
        {} as never,
        httpServerMock.createKibanaRequest(),
        httpServerMock.createResponseFactory()
      )
    ).resolves.toBe(error);
  });

  it('converts the 1-indexed page into an offset', async () => {
    const { client } = await run([], { page: 3, per_page: 10 });
    expect(client.getHistory).toHaveBeenCalledWith('my-space', 'dashboard', 'dash-1', {
      size: 10,
      from: 20,
    });
  });

  it('does not set an offset without a page size', async () => {
    const { client } = await run([]);
    expect(client.getHistory).toHaveBeenCalledWith('my-space', 'dashboard', 'dash-1', {
      size: undefined,
      from: undefined,
    });
  });

  describe('query validation', () => {
    const getQuerySchema = () => {
      const { router } = { router: httpServiceMock.createRouter() };
      registerHistoryListRoute({ getStartServices: jest.fn() } as never, router);
      const { validate } = router.get.mock.calls[0][0] as unknown as {
        validate: { request: { query: { safeParse: (value: unknown) => { success: boolean } } } };
      };
      return validate.request.query;
    };

    it.each([
      [{ page: 1, per_page: 100 }, true],
      [{ page: 100, per_page: 100 }, true],
      [{ page: 101, per_page: 100 }, false],
      [{ page: 100000, per_page: 100 }, false],
      [{ page: 0 }, false],
      [{ page: -1, per_page: 10 }, false],
      [{ page: 1.5, per_page: 10 }, false],
    ])('query %j valid=%s', (query, valid) => {
      expect(getQuerySchema().safeParse(query).success).toBe(valid);
    });
  });

  it('skips the user profile lookup when no items have a user id', async () => {
    const { bulkGet, res } = await run([getItem('c1', { user: { name: 'system' } })]);
    expect(bulkGet).not.toHaveBeenCalled();
    expect(res.ok).toHaveBeenCalledTimes(1);
  });

  it('maps items, using the profile full name when available', async () => {
    const { handler, bulkGet } = setup();
    bulkGet.mockResolvedValue([{ uid: 'uid-c2', user: { full_name: 'Full Name' } }]);
    const client = {
      getHistory: jest.fn().mockResolvedValue({
        total: 2,
        items: [getItem('c2', { metadata: { changeCount: 3, restoredFrom: 1 } }), getItem('c1')],
      }),
    };
    mockedGetContext.mockResolvedValue({ client, spaceId: 'my-space', currentSequence: 2 });
    const res = httpServerMock.createResponseFactory();
    await handler(
      {} as never,
      httpServerMock.createKibanaRequest({ params: { id: 'dash-1' } }),
      res
    );

    expect(bulkGet).toHaveBeenCalledWith({ uids: new Set(['uid-c2', 'uid-c1']) });
    const { body } = res.ok.mock.calls[0][0] as { body: { total: number; items: any[] } };
    expect(body.total).toBe(2);
    expect(body.items[0]).toEqual({
      id: 'c2',
      action: 'dashboard_update',
      isCurrent: true,
      timestamp: '2026-01-01T00:00:00.000Z',
      actor: { name: 'Full Name', id: 'uid-c2' },
      changes: { count: 3 },
      comment: 'Restored from v1',
      metadata: { version: 2 },
    });
    expect(body.items[1]).toEqual(
      expect.objectContaining({
        isCurrent: false,
        actor: { name: 'name-c1', id: 'uid-c1' },
        metadata: { version: 1 },
      })
    );
    expect(body.items[1]).not.toHaveProperty('changes');
    expect(body.items[1]).not.toHaveProperty('comment');
  });

  it('flags the item matching the saved dashboard sequence as current', async () => {
    const { res } = await run([getItem('c3'), getItem('c2'), getItem('c1')], {}, 3, 2);
    const { body } = res.ok.mock.calls[0][0] as { body: { items: Array<{ isCurrent: boolean }> } };
    expect(body.items.map((item) => item.isCurrent)).toEqual([false, true, false]);
  });

  it('flags nothing as current when history is behind the saved dashboard', async () => {
    const { res } = await run([getItem('c2'), getItem('c1')], {}, 2, 3);
    const { body } = res.ok.mock.calls[0][0] as { body: { items: Array<{ isCurrent: boolean }> } };
    expect(body.items.map((item) => item.isCurrent)).toEqual([false, false]);
  });
});
