/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { KibanaRequest, RequestHandlerContext } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import { savedObjectsClientMock } from '@kbn/core/server/mocks';
import type { DashboardState } from '@kbn/as-code-dashboard-schema';

import { getChangeHistoryClient } from './change_history_service';
import { transformDashboardOut } from '../api/transforms';
import type { DashboardSavedObjectAttributes } from '../dashboard_saved_object';
import {
  addToHistory,
  countChangedLineBlocks,
  getHistorySequences,
  getChangeHistoryContext,
  getHistorySnapshot,
  getNextHistorySequence,
  hasContentChanged,
  replaceHistoryPanels,
} from './utils';

jest.mock('./change_history_service');
const mockUseRbacForRequest = jest.fn();
const mockWarn = jest.fn();
const mockGetTransforms = jest.fn();
jest.mock('../kibana_services', () => ({
  embeddableService: { getTransforms: (type: string) => mockGetTransforms(type) },
  logger: { warn: (...args: unknown[]) => mockWarn(...args) },
  securityService: {
    authz: { mode: { useRbacForRequest: (...args: unknown[]) => mockUseRbacForRequest(...args) } },
  },
  spacesService: { getSpaceId: (req: { id: string }) => `space-for-${req.id}` },
}));
jest.mock('../api/transforms');

const mockedGetClient = getChangeHistoryClient as jest.MockedFunction<
  typeof getChangeHistoryClient
>;

const baseArgs = {
  dashboardId: 'dash-1',
  spaceId: 'default',
  timestamp: '2026-01-01T00:00:00.000Z',
  snapshot: { title: 'New' } as DashboardState,
};

describe('getHistorySequences', () => {
  beforeEach(() => jest.resetAllMocks());

  it('continues after the latest existing sequence', async () => {
    const client = {
      getHistory: jest.fn().mockResolvedValue({ items: [{ object: { sequence: 2 } }] }),
    };
    mockedGetClient.mockResolvedValue(client as never);
    expect((await getHistorySequences({ spaceId: 'default', dashboardId: 'dash-1' })).next).toBe(3);
  });

  it('starts at the initial sequence when there is no history', async () => {
    const client = { getHistory: jest.fn().mockResolvedValue({ items: [] }) };
    mockedGetClient.mockResolvedValue(client as never);
    expect((await getHistorySequences({ spaceId: 'default', dashboardId: 'dash-1' })).next).toBe(1);
  });

  it('starts at the initial sequence when the client is unavailable', async () => {
    mockedGetClient.mockRejectedValue(new Error('not ready'));
    expect((await getHistorySequences({ spaceId: 'default', dashboardId: 'dash-1' })).next).toBe(1);
    expect(mockWarn).toHaveBeenCalledWith(expect.stringContaining('dash-1'));
  });
});

describe('getNextHistorySequence', () => {
  beforeEach(() => jest.resetAllMocks());

  it('continues from the stored sequence without reading history', async () => {
    expect(
      await getNextHistorySequence({
        spaceId: 'default',
        dashboardId: 'dash-1',
        currentSequence: 4,
      })
    ).toBe(5);
    expect(mockedGetClient).not.toHaveBeenCalled();
  });

  it('continues from the history when no sequence is stored', async () => {
    const client = {
      getHistory: jest.fn().mockResolvedValue({ items: [{ object: { sequence: 7 } }] }),
    };
    mockedGetClient.mockResolvedValue(client as never);
    expect(
      await getNextHistorySequence({
        spaceId: 'default',
        dashboardId: 'dash-1',
        currentSequence: undefined,
      })
    ).toBe(8);
  });
});

describe('addToHistory', () => {
  const user = { username: 'elastic', profile_uid: 'u_1' };

  const getClient = (latestHistorySnapshot?: DashboardState) => ({
    getHistory: jest.fn().mockResolvedValue({
      items: latestHistorySnapshot ? [{ object: { snapshot: latestHistorySnapshot } }] : [],
    }),
    log: jest.fn().mockResolvedValue(undefined),
  });

  beforeEach(() => jest.resetAllMocks());

  it('logs without an actor when there is no authenticated user (security disabled)', async () => {
    const client = getClient();
    mockedGetClient.mockResolvedValue(client as never);
    await addToHistory({ ...baseArgs, user: null, sequence: 1 });
    expect(client.log).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ username: '', userProfileId: undefined })
    );
  });

  it('does nothing when the change history client is not ready', async () => {
    mockedGetClient.mockRejectedValue(new Error('not ready'));
    await expect(addToHistory({ ...baseArgs, user, sequence: 1 })).resolves.toBeUndefined();
  });

  it('logs the first version without a change count', async () => {
    const client = getClient();
    mockedGetClient.mockResolvedValue(client as never);
    await addToHistory({ ...baseArgs, user, sequence: 1 });

    expect(client.log).toHaveBeenCalledWith(
      {
        objectType: 'dashboard',
        objectId: 'dash-1',
        sequence: 1,
        snapshot: baseArgs.snapshot,
        timestamp: baseArgs.timestamp,
      },
      expect.objectContaining({
        action: 'dashboard_update',
        username: 'elastic',
        userProfileId: 'u_1',
        spaceId: 'default',
        data: { metadata: {} },
      })
    );
  });

  it('logs deletes with their sequence and waits for refresh so that a recreated ID continues after it', async () => {
    const client = getClient();
    mockedGetClient.mockResolvedValue(client as never);
    await addToHistory({ ...baseArgs, user, sequence: 4, type: 'delete' });

    expect(client.log).toHaveBeenCalledWith(
      expect.objectContaining({ objectId: 'dash-1', sequence: 4 }),
      expect.objectContaining({ action: 'dashboard_delete', refresh: 'wait_for' })
    );
  });

  it('stores the change count compared with the previous snapshot', async () => {
    const client = getClient();
    mockedGetClient.mockResolvedValue(client as never);
    await addToHistory({
      ...baseArgs,
      user,
      sequence: 2,
      previousSnapshot: { title: 'Old' } as DashboardState,
    });

    expect(client.log.mock.calls[0][1].data.metadata).toEqual({ changeCount: 1 });
    expect(client.log.mock.calls[0][1].refresh).toBeUndefined();
  });

  it('counts adjacent changed lines as a single change', async () => {
    const client = getClient();
    mockedGetClient.mockResolvedValue(client as never);
    await addToHistory({
      ...baseArgs,
      user,
      sequence: 2,
      previousSnapshot: { title: 'Old', description: 'Old', panels: [{ x: 1, y: 1 }] } as never,
      snapshot: { title: 'New', description: 'New', panels: [{ x: 2, y: 2 }] } as never,
    });

    // title + description are adjacent lines, and x + y are adjacent lines: two blocks, four JSON patch operations
    expect(client.log.mock.calls[0][1].data.metadata).toEqual({ changeCount: 2 });
  });

  it('does not read history to compute the change count, since it lags behind saves', async () => {
    // e.g. v1 is still the latest searchable event while saving v3
    const client = getClient({ ...baseArgs.snapshot, title: 'v1' } as DashboardState);
    mockedGetClient.mockResolvedValue(client as never);
    await addToHistory({
      ...baseArgs,
      user,
      sequence: 3,
      previousSnapshot: baseArgs.snapshot,
    });

    expect(client.getHistory).not.toHaveBeenCalled();
  });

  it('records restoredFrom and waits for refresh on restore', async () => {
    const client = getClient();
    mockedGetClient.mockResolvedValue(client as never);
    await addToHistory({
      ...baseArgs,
      user,
      previousSnapshot: { title: 'Old' } as DashboardState,
      sequence: 5,
      restoredFrom: 2,
    });

    const options = client.log.mock.calls[0][1];
    expect(options.data.metadata).toEqual({ changeCount: 1, restoredFrom: 2 });
    expect(options.refresh).toBe('wait_for');
  });

  it('swallows history write failures', async () => {
    const client = getClient();
    client.log.mockRejectedValue(new Error('boom'));
    mockedGetClient.mockResolvedValue(client as never);
    await expect(addToHistory({ ...baseArgs, user, sequence: 1 })).resolves.toBeUndefined();
  });
});

describe('countChangedLineBlocks', () => {
  it('is 0 for identical snapshots', () => {
    expect(countChangedLineBlocks({ a: 1 }, { a: 1 })).toBe(0);
  });

  it('merges adjacent changed lines into one block', () => {
    expect(countChangedLineBlocks({ a: 1, b: 2, c: 3 }, { a: 9, b: 9, c: 3 })).toBe(1);
  });

  it('counts separated changes individually', () => {
    expect(countChangedLineBlocks({ a: 1, b: 2, c: 3 }, { a: 9, b: 2, c: 9 })).toBe(2);
  });

  it('counts added and removed lines', () => {
    expect(countChangedLineBlocks({ a: 1, b: 2 }, { a: 1, c: 3 })).toBe(1);
    expect(countChangedLineBlocks({ a: 1 }, { a: 1, b: 2 })).toBe(1);
  });

  it('is undefined when the line diff is too large to compute', () => {
    // every line differs, so the edit length (2000) exceeds the diff's maximum edit length
    const previous = Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`a${i}`, i]));
    const current = Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`b${i}`, i]));
    expect(countChangedLineBlocks(previous, current)).toBeUndefined();
  });
});

describe('getHistorySnapshot', () => {
  const args = {
    dashboardId: 'dash-1',
    attributes: {} as never,
    references: [],
    strictValidationSchema: {} as never,
  };

  it('transforms the stored state using the dashboard-app panel format, without replacing panels', async () => {
    (transformDashboardOut as jest.Mock).mockResolvedValue({
      dashboardState: { title: 'New' },
      warnings: [],
    });
    const snapshot = await getHistorySnapshot(args);

    // no panel replacement: snapshots are recorded as stored
    expect(transformDashboardOut).toHaveBeenCalledWith(
      args.attributes,
      args.references,
      args.strictValidationSchema,
      { isDashboardAppRequest: true }
    );
    expect(snapshot).toEqual({ title: 'New' });
  });

  it('returns undefined when the state cannot be transformed', async () => {
    (transformDashboardOut as jest.Mock).mockRejectedValue(new Error('bad panel'));
    expect(await getHistorySnapshot(args)).toBeUndefined();
    expect(mockWarn).toHaveBeenCalledWith(expect.stringContaining('dash-1'));
  });
});

const getObject = (attributes: Partial<DashboardSavedObjectAttributes>, references = []) => ({
  attributes: { title: 'Dashboard', ...attributes } as DashboardSavedObjectAttributes,
  references,
});

describe('hasContentChanged', () => {
  it('is false when the content is unchanged', () => {
    expect(hasContentChanged(getObject({}), getObject({}))).toBe(false);
  });

  it('ignores the history sequence', () => {
    expect(
      hasContentChanged(getObject({ historySequence: 1 }), getObject({ historySequence: 2 }))
    ).toBe(false);
    expect(hasContentChanged(getObject({ historySequence: 1 }), getObject({}))).toBe(false);
  });

  it('is true when attributes change', () => {
    expect(hasContentChanged(getObject({}), getObject({ title: 'Changed' }))).toBe(true);
  });

  it('is true when references change', () => {
    const next = { ...getObject({}), references: [{ id: '1', name: 'panel_0', type: 'lens' }] };
    expect(hasContentChanged(getObject({}), next)).toBe(true);
  });
});

const hasPrivileges = jest.fn();
const getSavedObject = jest.fn();

const getRouteContext = (hasAllRequested: boolean) => {
  hasPrivileges.mockResolvedValue({ has_all_requested: hasAllRequested });
  return {
    core: Promise.resolve({
      elasticsearch: {
        client: {
          asCurrentUser: {
            security: { hasPrivileges },
          },
        },
      },
      savedObjects: { client: { get: getSavedObject } },
    }),
  } as unknown as RequestHandlerContext;
};

describe('getChangeHistoryContext', () => {
  const req = { id: 'req-1' } as unknown as KibanaRequest<unknown, unknown, unknown, 'get'>;

  beforeEach(() => {
    jest.resetAllMocks();
    mockUseRbacForRequest.mockReturnValue(true);
    getSavedObject.mockResolvedValue({ attributes: {} });
  });

  it('skips the privileges check when security is disabled', async () => {
    mockUseRbacForRequest.mockReturnValue(false);
    const client = { getHistory: jest.fn().mockResolvedValue({ items: [] }) };
    mockedGetClient.mockResolvedValue(client as never);
    const res = httpServerMock.createResponseFactory();
    const result = await getChangeHistoryContext(getRouteContext(false), req, res, 'dash-1');

    expect(hasPrivileges).not.toHaveBeenCalled();
    expect(result).toEqual({ client, spaceId: 'space-for-req-1', currentSequence: undefined });
  });

  it('returns a forbidden response without dashboard edit privileges', async () => {
    const res = httpServerMock.createResponseFactory();
    const forbidden = { status: 403 };
    res.forbidden.mockReturnValue(forbidden as never);
    const result = await getChangeHistoryContext(getRouteContext(false), req, res, 'dash-1');

    expect(result).toEqual({ error: forbidden });
    expect(mockedGetClient).not.toHaveBeenCalled();
  });

  it('returns forbidden when the user cannot access the dashboard saved object', async () => {
    getSavedObject.mockRejectedValue(SavedObjectsErrorHelpers.decorateForbiddenError(new Error()));
    const res = httpServerMock.createResponseFactory();
    const forbidden = { status: 403 };
    res.forbidden.mockReturnValue(forbidden as never);
    const result = await getChangeHistoryContext(getRouteContext(true), req, res, 'dash-1');

    expect(getSavedObject).toHaveBeenCalledWith('dashboard', 'dash-1');
    expect(result).toEqual({ error: forbidden });
    expect(mockedGetClient).not.toHaveBeenCalled();
  });

  it('returns not found when the dashboard saved object does not exist', async () => {
    getSavedObject.mockRejectedValue(
      SavedObjectsErrorHelpers.createGenericNotFoundError('dashboard', 'dash-1')
    );
    const res = httpServerMock.createResponseFactory();
    const notFound = { status: 404 };
    res.notFound.mockReturnValue(notFound as never);
    const result = await getChangeHistoryContext(getRouteContext(true), req, res, 'dash-1');

    expect(result).toEqual({ error: notFound });
    expect(mockedGetClient).not.toHaveBeenCalled();
  });

  it('checks dashboard edit privileges on the space of the request', async () => {
    mockedGetClient.mockResolvedValue({} as never);
    await getChangeHistoryContext(
      getRouteContext(true),
      req,
      httpServerMock.createResponseFactory(),
      'dash-1'
    );

    expect(hasPrivileges).toHaveBeenCalledWith({
      application: [
        {
          application: 'kibana-.kibana',
          resources: ['space:space-for-req-1'],
          privileges: ['saved_object:dashboard/update'],
        },
      ],
    });
  });

  it('does not require the complete feature_dashboard_v2.all bundle (customized editor role)', async () => {
    mockedGetClient.mockResolvedValue({} as never);
    await getChangeHistoryContext(
      getRouteContext(true),
      req,
      httpServerMock.createResponseFactory(),
      'dash-1'
    );

    const [{ application }] = hasPrivileges.mock.calls[0];
    expect(application[0].privileges).not.toContain('feature_dashboard_v2.all');
  });

  it('returns a 503 when the change history client is not ready', async () => {
    mockedGetClient.mockRejectedValue(new Error('not ready'));
    const res = httpServerMock.createResponseFactory();
    const unavailable = { status: 503 };
    res.customError.mockReturnValue(unavailable as never);
    const result = await getChangeHistoryContext(getRouteContext(true), req, res, 'dash-1');

    expect(res.customError).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 503 }));
    expect(result).toEqual({ error: unavailable });
  });

  it('uses the saved object history sequence even when history is behind', async () => {
    getSavedObject.mockResolvedValue({ attributes: { historySequence: 5 } });
    const client = {
      getHistory: jest.fn().mockResolvedValue({ items: [{ object: { sequence: 3 } }] }),
    };
    mockedGetClient.mockResolvedValue(client as never);
    const res = httpServerMock.createResponseFactory();
    const result = await getChangeHistoryContext(getRouteContext(true), req, res, 'dash-1');

    expect(result).toEqual({ client, spaceId: 'space-for-req-1', currentSequence: 5 });
  });

  it('falls back to the latest history sequence when the saved object has none', async () => {
    const client = {
      getHistory: jest.fn().mockResolvedValue({ items: [{ object: { sequence: 3 } }] }),
    };
    mockedGetClient.mockResolvedValue(client as never);
    const res = httpServerMock.createResponseFactory();
    const result = await getChangeHistoryContext(getRouteContext(true), req, res, 'dash-1');

    expect(result).toEqual({ client, spaceId: 'space-for-req-1', currentSequence: 3 });
  });
});

describe('replaceHistoryPanels', () => {
  const grid = { x: 0, y: 0, w: 10, h: 10 };
  const sourcePanel = { id: 'panel-1', type: 'source', grid, config: { foo: 'bar' } };
  const otherPanel = { id: 'panel-2', type: 'other', grid, config: { untouched: true } };
  const ids = { dashboardId: 'dash-1', changeId: 'c1' };

  const throwingSchema = {
    parse: () => {
      throw new Error('schema changed since this version');
    },
  };

  const registerTransforms = (getReplacementPanel: jest.Mock | (() => unknown)) =>
    mockGetTransforms.mockImplementation((type: string) => {
      if (type === 'source') return { schema: throwingSchema, getReplacementPanel };
      if (type === 'target') {
        return { schema: { parse: (config: object) => ({ ...config, defaulted: true }) } };
      }
      // a schema that rejects stored panels must not drop panels that were not replaced
      if (type === 'other') return { schema: throwingSchema };
    });

  const replace = (panels: unknown[], savedObjectsClient = savedObjectsClientMock.create()) =>
    replaceHistoryPanels({ title: 'Dashboard', panels } as DashboardState, savedObjectsClient, ids);

  const replaceState = async (panels: unknown[]) => (await replace(panels)).state;

  beforeEach(() => {
    mockGetTransforms.mockReset();
    mockWarn.mockReset();
  });

  it('returns a state without panels as it is', async () => {
    const state = { title: 'Dashboard' } as DashboardState;
    expect(await replaceHistoryPanels(state, savedObjectsClientMock.create(), ids)).toEqual({
      state,
      warnings: [],
    });
  });

  it('replaces panels and validates each replacement with its target schema', async () => {
    const getReplacementPanel = jest
      .fn()
      .mockResolvedValue({ type: 'target', config: { migrated: true } });
    registerTransforms(getReplacementPanel);
    const savedObjectsClient = savedObjectsClientMock.create();

    expect(await replace([sourcePanel, otherPanel], savedObjectsClient)).toEqual({
      warnings: [],
      state: {
        title: 'Dashboard',
        panels: [
          { id: 'panel-1', type: 'target', grid, config: { migrated: true, defaulted: true } },
          otherPanel,
        ],
      },
    });
    expect(getReplacementPanel).toHaveBeenCalledWith({ foo: 'bar' }, { savedObjectsClient });
    expect(mockWarn).not.toHaveBeenCalled();
  });

  it('replaces panels in sections', async () => {
    registerTransforms(async () => ({ type: 'target', config: { migrated: true } }));
    const section = { id: 'section-1', title: 'Section', collapsed: false, grid: { y: 0 } };

    const { panels } = await replaceState([{ ...section, panels: [sourcePanel, otherPanel] }]);
    expect(panels).toEqual([
      {
        ...section,
        panels: [
          { id: 'panel-1', type: 'target', grid, config: { migrated: true, defaulted: true } },
          otherPanel,
        ],
      },
    ]);
  });

  it('keeps a panel as it is when its hook returns nothing', async () => {
    registerTransforms(async () => undefined);

    expect((await replaceState([sourcePanel])).panels).toEqual([sourcePanel]);
  });

  it('drops a panel, logs a warning and returns it when its hook throws', async () => {
    registerTransforms(async () => {
      throw new Error('read failed');
    });

    const { state, warnings } = await replace([sourcePanel, otherPanel]);
    expect(state.panels).toEqual([otherPanel]);
    expect(warnings).toEqual([
      {
        type: 'dropped_panel',
        panel_type: 'source',
        panel_config: { foo: 'bar' },
        message: 'Unable to replace panel. Error: read failed',
      },
    ]);
    expect(mockWarn).toHaveBeenCalledWith(
      'Unable to replace a panel of change history version c1 of dashboard dash-1: read failed'
    );
  });

  it('drops a panel and logs a warning when its replacement fails the target schema', async () => {
    mockGetTransforms.mockImplementation((type: string) =>
      type === 'source'
        ? { getReplacementPanel: () => ({ type: 'target', config: {} }) }
        : { schema: throwingSchema }
    );

    expect((await replaceState([sourcePanel])).panels).toEqual([]);
    expect(mockWarn).toHaveBeenCalledWith(
      'Unable to replace a panel of change history version c1 of dashboard dash-1: schema changed since this version'
    );
  });

  it('uses the Dashboard app Lens transforms for Lens panels', async () => {
    const getReplacementPanel = jest.fn();
    mockGetTransforms.mockImplementation((type: string) =>
      type === 'lens-dashboard-app' ? { getReplacementPanel } : undefined
    );
    const lensPanel = { id: 'lens', type: 'vis', grid, config: { attributes: {} } };

    expect((await replaceState([lensPanel])).panels).toEqual([lensPanel]);
    expect(getReplacementPanel).toHaveBeenCalledWith({ attributes: {} }, expect.anything());
  });
});
