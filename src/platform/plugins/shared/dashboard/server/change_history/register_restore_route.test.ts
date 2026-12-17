/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { httpServerMock, httpServiceMock } from '@kbn/core-http-server-mocks';
import { savedObjectsClientMock } from '@kbn/core/server/mocks';

import { update } from '../api/update/update';
import { registerRestoreChangeRoute } from './register_restore_route';
import { getChangeHistoryContext } from './utils';

jest.mock('../api/update/update');
jest.mock('./utils', () => ({
  ...jest.requireActual('./utils'),
  getChangeHistoryContext: jest.fn(),
}));

const mockGetTransforms = jest.fn();
jest.mock('../kibana_services', () => ({
  embeddableService: {
    getTransforms: (type: string) => mockGetTransforms(type),
    getAllEmbeddableSchemas: () => ({}),
  },
  logger: { warn: jest.fn() },
}));

const mockedGetContext = getChangeHistoryContext as jest.Mock;
const mockedUpdate = update as jest.MockedFunction<typeof update>;

const getHandler = () => {
  const router = httpServiceMock.createRouter();
  registerRestoreChangeRoute(router);
  expect(router.post).toHaveBeenCalledWith(
    expect.objectContaining({
      path: '/internal/dashboard/change_history/{id}/{changeId}/_restore',
    }),
    expect.any(Function)
  );
  return router.post.mock.calls[0][1];
};

const request = () =>
  httpServerMock.createKibanaRequest({
    method: 'post',
    params: { id: 'dash-1', changeId: 'c2' },
  });

describe('restore route', () => {
  beforeEach(() => jest.resetAllMocks());

  it('returns the error response from the context check', async () => {
    const error = { status: 403 };
    mockedGetContext.mockResolvedValue({ error });

    await expect(
      getHandler()({} as never, request(), httpServerMock.createResponseFactory())
    ).resolves.toBe(error);
    expect(mockedUpdate).not.toHaveBeenCalled();
  });

  it('returns 404 when the change does not exist', async () => {
    const client = { getHistory: jest.fn().mockResolvedValue({ items: [] }) };
    mockedGetContext.mockResolvedValue({ client, spaceId: 'my-space' });
    const res = httpServerMock.createResponseFactory();

    await getHandler()({} as never, request(), res);

    expect(res.notFound).toHaveBeenCalledTimes(1);
    expect(mockedUpdate).not.toHaveBeenCalled();
  });

  it('updates the dashboard with the snapshot and records the restored version', async () => {
    const snapshot = { title: 'Old title' };
    const client = {
      getHistory: jest.fn().mockResolvedValue({ items: [{ object: { snapshot, sequence: 2 } }] }),
    };
    mockedGetContext.mockResolvedValue({ client, spaceId: 'my-space' });
    mockedUpdate.mockResolvedValue({
      body: { data: { title: 'Old title' } },
      operation: 'update',
    } as never);
    const core = { savedObjects: { client: savedObjectsClientMock.create() } };
    const ctx = { resolve: async () => ({ core }) } as never;
    const res = httpServerMock.createResponseFactory();

    await getHandler()(ctx, request(), res);

    expect(client.getHistory).toHaveBeenCalledWith('my-space', 'dashboard', 'dash-1', {
      additionalFilters: [{ term: { 'event.id': 'c2' } }],
      size: 1,
    });
    expect(mockedUpdate).toHaveBeenCalledWith(core, expect.anything(), 'dash-1', snapshot, {
      spaceId: 'my-space',
      isDashboardAppRequest: true,
      restoredFrom: 2,
    });
    expect(res.ok).toHaveBeenCalledWith({ body: { data: { title: 'Old title' } } });
  });

  it('stores the snapshot as it was and responds with its panels replaced', async () => {
    const grid = { x: 0, y: 0, w: 10, h: 10 };
    const legacyPanel = { id: 'legacy', type: 'legacy', grid, config: { stored: true } };
    const snapshot = { title: 'Old title', panels: [legacyPanel] };
    const client = {
      getHistory: jest.fn().mockResolvedValue({ items: [{ object: { snapshot, sequence: 2 } }] }),
    };
    mockedGetContext.mockResolvedValue({ client, spaceId: 'my-space' });
    // the update responds with the dashboard as it stored it
    mockedUpdate.mockResolvedValue({
      body: { data: { title: 'Old title', panels: [legacyPanel] } },
      operation: 'update',
    } as never);
    const getReplacementPanel = jest
      .fn()
      .mockResolvedValue({ type: 'replacement', config: { replaced: true } });
    mockGetTransforms.mockImplementation((type: string) =>
      type === 'legacy' ? { getReplacementPanel } : undefined
    );
    const core = { savedObjects: { client: savedObjectsClientMock.create() } };
    const ctx = { resolve: async () => ({ core }) } as never;
    const res = httpServerMock.createResponseFactory();

    await getHandler()(ctx, request(), res);

    expect(mockedUpdate).toHaveBeenCalledWith(
      core,
      expect.anything(),
      'dash-1',
      { title: 'Old title', panels: [legacyPanel] },
      expect.anything()
    );
    expect(getReplacementPanel).toHaveBeenCalledWith(
      { stored: true },
      { savedObjectsClient: core.savedObjects.client }
    );
    expect(res.ok).toHaveBeenCalledWith({
      body: {
        data: {
          title: 'Old title',
          panels: [{ id: 'legacy', type: 'replacement', grid, config: { replaced: true } }],
        },
      },
    });
  });

  it('responds with a warning for a panel whose replacement throws', async () => {
    const grid = { x: 0, y: 0, w: 10, h: 10 };
    const legacyPanel = { id: 'legacy', type: 'legacy', grid, config: { stored: true } };
    const snapshot = { title: 'Old title', panels: [legacyPanel] };
    const client = {
      getHistory: jest.fn().mockResolvedValue({ items: [{ object: { snapshot, sequence: 2 } }] }),
    };
    mockedGetContext.mockResolvedValue({ client, spaceId: 'my-space' });
    mockedUpdate.mockResolvedValue({ body: { data: snapshot }, operation: 'update' } as never);
    const getReplacementPanel = jest.fn().mockRejectedValue(new Error('read failed'));
    mockGetTransforms.mockImplementation((type: string) =>
      type === 'legacy' ? { getReplacementPanel } : undefined
    );
    const core = { savedObjects: { client: savedObjectsClientMock.create() } };
    const ctx = { resolve: async () => ({ core }) } as never;
    const res = httpServerMock.createResponseFactory();

    await getHandler()(ctx, request(), res);

    expect(res.ok).toHaveBeenCalledWith({
      body: {
        data: { title: 'Old title', panels: [] },
        warnings: [
          {
            type: 'dropped_panel',
            panel_type: 'legacy',
            panel_config: { stored: true },
            message: 'Unable to replace panel. Error: read failed',
          },
        ],
      },
    });
  });
});
