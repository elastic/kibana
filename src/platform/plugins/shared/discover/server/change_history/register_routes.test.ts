/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  coreMock,
  httpServerMock,
  httpServiceMock,
  loggingSystemMock,
} from '@kbn/core/server/mocks';
import type { RequestHandlerContext } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { SavedSearchType } from '@kbn/saved-search-plugin/common';
import {
  DISCOVER_SESSION_HISTORY_API_PATH,
  DISCOVER_SESSION_INTERNAL_API_VERSION,
} from '../../common/constants';
import { registerChangeHistoryRoutes } from './register_routes';
import { listQuerySchema } from './register_list_route';

const mockGetHistory = jest.fn();
jest.mock('./change_history_service', () => ({
  getChangeHistoryClient: jest.fn(async () => ({ getHistory: mockGetHistory })),
}));

const mockUpdateStored = jest.fn();
const mockGetStored = jest.fn();
jest.mock('../api/stored_session', () => ({
  getStoredDiscoverSession: (...args: unknown[]) => mockGetStored(...args),
  updateStoredDiscoverSession: (...args: unknown[]) => mockUpdateStored(...args),
}));

const snapshot = {
  title: 'Restored',
  description: 'Session description',
  tabs: [
    {
      id: 'tab',
      label: 'Tab',
      type: 'default',
      data_source: {
        type: 'data_view_spec',
        id: 'inline-view-id',
        index_pattern: 'logs-*',
        time_field: '@timestamp',
      },
      column_order: ['message'],
      sort: [{ name: '@timestamp', direction: 'desc' }],
      view_mode: 'documents',
      hide_chart: false,
      hide_table: false,
    },
  ],
};

const historyItem = {
  '@timestamp': '2026-12-01T10:00:00.000Z',
  event: { id: 'change-1', action: 'discover_session_update' },
  user: { id: 'uid-1', name: 'elastic' },
  object: { sequence: 2, snapshot },
  metadata: { changeCount: 3, restoredFrom: 1 },
};

describe('registerChangeHistoryRoutes', () => {
  let router: ReturnType<typeof httpServiceMock.createRouter>;
  let core: ReturnType<typeof coreMock.createRequestHandlerContext>;
  let context: RequestHandlerContext;
  const bulkGet = jest.fn();
  const trackUserAction = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    router = httpServiceMock.createRouter();
    registerChangeHistoryRoutes(
      router.versioned,
      (async () => [{ userProfile: { bulkGet } }]) as never,
      { trackUserAction },
      loggingSystemMock.createLogger()
    );
    core = coreMock.createRequestHandlerContext();
    core.savedObjects.client.get.mockResolvedValue({
      id: 'session-id',
      type: SavedSearchType,
      attributes: { historySequence: 2 },
      references: [],
    });
    context = {
      resolve: jest.fn().mockResolvedValue({ core }),
    } as unknown as RequestHandlerContext;
    mockGetHistory.mockResolvedValue({ total: 1, items: [historyItem] });
    bulkGet.mockResolvedValue([{ uid: 'uid-1', user: { full_name: 'Elastic User' } }]);
  });

  const call = async (
    method: 'get' | 'post',
    path: string,
    request: { params: Record<string, string>; query?: Record<string, number> }
  ) => {
    const response = httpServerMock.createResponseFactory();
    const { handler } = router.versioned.getRoute(method, path).versions[
      DISCOVER_SESSION_INTERNAL_API_VERSION
    ]!;
    await handler(
      context,
      httpServerMock.createKibanaRequest({ method, path, ...request }),
      response
    );
    return response;
  };

  const params = { id: 'session-id', changeId: 'change-1' };

  describe('list', () => {
    it('lists versions with profile names and the current version', async () => {
      const response = await call('get', DISCOVER_SESSION_HISTORY_API_PATH, {
        params: { id: 'session-id' },
        query: { page: 2, per_page: 10 },
      });

      expect(mockGetHistory).toHaveBeenCalledWith('default', 'discover_session', 'session-id', {
        size: 10,
        from: 10,
      });
      expect(response.ok).toHaveBeenCalledWith({
        body: {
          total: 1,
          items: [
            expect.objectContaining({
              id: 'change-1',
              isCurrent: true,
              actor: { name: 'Elastic User', id: 'uid-1' },
              changes: { count: 3 },
              comment: 'Restored from v1',
              metadata: { version: 2 },
            }),
          ],
        },
      });
    });

    it('returns 403 when the session is forbidden', async () => {
      core.savedObjects.client.get.mockRejectedValue(
        SavedObjectsErrorHelpers.decorateForbiddenError(new Error('nope'))
      );

      const response = await call('get', DISCOVER_SESSION_HISTORY_API_PATH, {
        params: { id: 'session-id' },
      });

      expect(response.forbidden).toHaveBeenCalled();
      expect(mockGetHistory).not.toHaveBeenCalled();
    });

    it('returns 404 when the session is not accessible', async () => {
      core.savedObjects.client.get.mockRejectedValue(
        SavedObjectsErrorHelpers.createGenericNotFoundError(SavedSearchType, 'session-id')
      );

      const response = await call('get', DISCOVER_SESSION_HISTORY_API_PATH, {
        params: { id: 'session-id' },
      });

      expect(response.notFound).toHaveBeenCalled();
      expect(mockGetHistory).not.toHaveBeenCalled();
    });

    it('paginates with the default page size when per_page is omitted', async () => {
      await call('get', DISCOVER_SESSION_HISTORY_API_PATH, {
        params: { id: 'session-id' },
        query: { page: 2 },
      });

      expect(mockGetHistory).toHaveBeenCalledWith('default', 'discover_session', 'session-id', {
        size: 100,
        from: 100,
      });
    });

    it('rejects pages beyond the result window', () => {
      expect(listQuerySchema.safeParse({ page: 101, per_page: 100 }).success).toBe(false);
      expect(listQuerySchema.safeParse({ page: 100, per_page: 100 }).success).toBe(true);
      expect(listQuerySchema.safeParse({ page: 101 }).success).toBe(false);
      expect(listQuerySchema.safeParse({ page: 100 }).success).toBe(true);
    });
  });

  describe('details', () => {
    it('returns the snapshot of a version', async () => {
      const response = await call('get', `${DISCOVER_SESSION_HISTORY_API_PATH}/{changeId}`, {
        params,
      });

      expect(mockGetHistory).toHaveBeenCalledWith(
        'default',
        'discover_session',
        'session-id',
        expect.objectContaining({
          additionalFilters: [{ term: { 'event.id': 'change-1' } }],
        })
      );
      expect(response.ok).toHaveBeenCalledWith({
        body: expect.objectContaining({ id: 'change-1', snapshot, isCurrent: true }),
      });
    });

    it('returns 404 for an unknown version', async () => {
      mockGetHistory.mockResolvedValue({ total: 0, items: [] });

      const response = await call('get', `${DISCOVER_SESSION_HISTORY_API_PATH}/{changeId}`, {
        params,
      });

      expect(response.notFound).toHaveBeenCalled();
    });
  });

  describe('restore', () => {
    const path = `${DISCOVER_SESSION_HISTORY_API_PATH}/{changeId}/_restore`;

    it('saves the snapshot as an update recording the restored version', async () => {
      const existing = { id: 'session-id', attributes: {}, references: [] };
      mockGetStored.mockResolvedValue(existing);
      mockUpdateStored.mockResolvedValue({
        id: 'session-id',
        type: SavedSearchType,
        attributes: { title: 'Restored', tabs: [] },
        references: [],
        version: 'v',
      });

      await call('post', path, { params });

      expect(mockUpdateStored).toHaveBeenCalledWith(
        context,
        'session-id',
        expect.objectContaining({ attributes: expect.objectContaining({ title: 'Restored' }) }),
        existing,
        2
      );
      expect(trackUserAction).toHaveBeenCalledWith(
        expect.objectContaining({
          event: { action: 'discover_session_restore', type: ['change'] },
          object: expect.objectContaining({ id: 'session-id', name: 'Restored' }),
        })
      );
    });

    it('returns 404 for an unknown version without writing', async () => {
      mockGetHistory.mockResolvedValue({ total: 0, items: [] });

      const response = await call('post', path, { params });

      expect(response.notFound).toHaveBeenCalled();
      expect(mockUpdateStored).not.toHaveBeenCalled();
      expect(trackUserAction).not.toHaveBeenCalled();
    });

    it('rejects a snapshot that no longer matches the schema', async () => {
      mockGetHistory.mockResolvedValue({
        total: 1,
        items: [{ ...historyItem, object: { sequence: 2, snapshot: { tabs: [] } } }],
      });

      const response = await call('post', path, { params });

      expect(response.customError).toHaveBeenCalledWith(
        expect.objectContaining({ statusCode: 422 })
      );
      expect(mockUpdateStored).not.toHaveBeenCalled();
      expect(trackUserAction).not.toHaveBeenCalled();
    });
  });
});
