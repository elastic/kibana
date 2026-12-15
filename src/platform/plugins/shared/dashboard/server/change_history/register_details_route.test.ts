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

import { registerChangeDetailsRoute } from './register_details_route';
import { getChangeHistoryContext } from './utils';

jest.mock('./utils', () => ({
  ...jest.requireActual('./utils'),
  getChangeHistoryContext: jest.fn(),
}));

const mockGetTransforms = jest.fn();
const mockWarn = jest.fn();
jest.mock('../kibana_services', () => ({
  embeddableService: { getTransforms: (type: string) => mockGetTransforms(type) },
  logger: { warn: (...args: unknown[]) => mockWarn(...args) },
}));

const mockedGetContext = getChangeHistoryContext as jest.Mock;
const userSavedObjectsClient = savedObjectsClientMock.create();
const ctx = { core: Promise.resolve({ savedObjects: { client: userSavedObjectsClient } }) };

const getHandler = () => {
  const router = httpServiceMock.createRouter();
  registerChangeDetailsRoute(router);
  expect(router.get).toHaveBeenCalledWith(
    expect.objectContaining({ path: '/internal/dashboard/change_history/{id}/{changeId}' }),
    expect.any(Function)
  );
  return router.get.mock.calls[0][1];
};

const getItem = (id: string) => ({
  '@timestamp': '2026-01-01T00:00:00.000Z',
  user: { name: 'Hannah', id: 'u_1' },
  event: { id, action: 'dashboard_update' },
  object: { sequence: Number(id.replace('c', '')), snapshot: { title: `Snapshot ${id}` } },
});

const runHandler = async (client: unknown, currentSequence: number | undefined = 2) => {
  mockedGetContext.mockResolvedValue({ client, spaceId: 'my-space', currentSequence });
  const res = httpServerMock.createResponseFactory();
  await getHandler()(
    ctx as never,
    httpServerMock.createKibanaRequest({ params: { id: 'dash-1', changeId: 'c2' } }),
    res
  );
  return res;
};

describe('details route', () => {
  beforeEach(() => jest.resetAllMocks());

  it('returns the error response from the context check', async () => {
    const error = { status: 403 };
    mockedGetContext.mockResolvedValue({ error });
    const res = httpServerMock.createResponseFactory();

    await expect(
      getHandler()({} as never, httpServerMock.createKibanaRequest(), res)
    ).resolves.toBe(error);
  });

  it('returns 404 when the change does not exist', async () => {
    const client = { getHistory: jest.fn().mockResolvedValue({ items: [] }) };
    const res = await runHandler(client);

    expect(res.notFound).toHaveBeenCalledTimes(1);
    expect(res.ok).not.toHaveBeenCalled();
  });

  it('returns the change and flags it as current when it matches the saved sequence', async () => {
    const client = {
      getHistory: jest.fn().mockResolvedValue({ items: [getItem('c2')] }),
    };
    const res = await runHandler(client);

    expect(client.getHistory).toHaveBeenCalledWith('my-space', 'dashboard', 'dash-1', {
      additionalFilters: [{ term: { 'event.id': 'c2' } }],
      size: 1,
    });
    expect(res.ok).toHaveBeenCalledWith({
      body: {
        id: 'c2',
        timestamp: '2026-01-01T00:00:00.000Z',
        actor: { name: 'Hannah', id: 'u_1' },
        action: 'dashboard_update',
        snapshot: { title: 'Snapshot c2' },
        isCurrent: true,
        metadata: { version: 2 },
      },
    });
  });

  describe('panel replacement', () => {
    const grid = { x: 0, y: 0, w: 10, h: 10 };
    const legacyPanel = { id: 'legacy', type: 'legacy', grid, config: { stored: true } };
    const otherPanel = { id: 'other', type: 'other', grid, config: { untouched: true } };
    const replacedPanel = {
      id: 'legacy',
      type: 'replacement',
      grid,
      config: { replaced: true, validated: true },
    };
    const getReplacementPanel = jest.fn();

    // a fake registry: `legacy` panels are replaced with `replacement` panels
    const registerTransforms = () =>
      mockGetTransforms.mockImplementation((type: string) => {
        if (type === 'legacy') return { getReplacementPanel };
        if (type === 'replacement') {
          return { schema: { parse: (config: object) => ({ ...config, validated: true }) } };
        }
      });

    const expectSnapshotPanels = async (panels: unknown[], expected: unknown[]) => {
      registerTransforms();
      const item = getItem('c2');
      const client = {
        getHistory: jest.fn().mockResolvedValue({
          items: [{ ...item, object: { ...item.object, snapshot: { title: 'Snapshot', panels } } }],
        }),
      };
      const res = await runHandler(client);
      expect(res.ok).toHaveBeenCalledWith({
        body: expect.objectContaining({ snapshot: { title: 'Snapshot', panels: expected } }),
      });
    };

    it("returns the version's panels replaced, using the requesting user's client", async () => {
      getReplacementPanel.mockResolvedValue({ type: 'replacement', config: { replaced: true } });

      await expectSnapshotPanels([legacyPanel, otherPanel], [replacedPanel, otherPanel]);
      expect(getReplacementPanel).toHaveBeenCalledWith(
        { stored: true },
        { savedObjectsClient: userSavedObjectsClient }
      );
    });

    it('replaces panels in sections', async () => {
      getReplacementPanel.mockResolvedValue({ type: 'replacement', config: { replaced: true } });
      const section = { id: 'section', title: 'Section', collapsed: false, grid: { y: 0 } };

      await expectSnapshotPanels(
        [{ ...section, panels: [legacyPanel] }],
        [{ ...section, panels: [replacedPanel] }]
      );
    });

    it('keeps a panel whose hook returns nothing', async () => {
      getReplacementPanel.mockResolvedValue(undefined);

      await expectSnapshotPanels([legacyPanel], [legacyPanel]);
      expect(mockWarn).not.toHaveBeenCalled();
    });

    it('drops a panel whose hook throws and logs a warning', async () => {
      getReplacementPanel.mockRejectedValue(new Error('read failed'));

      await expectSnapshotPanels([legacyPanel, otherPanel], [otherPanel]);
      expect(mockWarn).toHaveBeenCalledWith(
        'Change history version c2 of dashboard dash-1: Unable to replace panel. Error: read failed'
      );
    });
  });

  it('does not flag changes that differ from the saved sequence as current', async () => {
    const client = { getHistory: jest.fn().mockResolvedValue({ items: [getItem('c2')] }) };
    // history is best-effort: the dashboard can be ahead of the newest recorded event
    const res = await runHandler(client, 3);

    expect(res.ok).toHaveBeenCalledWith({
      body: expect.objectContaining({ isCurrent: false }),
    });
  });
});
