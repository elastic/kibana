/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IRouter, CoreSetup } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { CONNECTOR_ID as MCP_CONNECTOR_ID } from '@kbn/connector-schemas/mcp/constants';
import { registerInternalToolsRoutes } from './tools';
import type { RouteDependencies } from '../types';
import { internalApiPath } from '../../../common/constants';

type Handler = (ctx: unknown, req: unknown, res: unknown) => Promise<unknown>;

describe('registerInternalToolsRoutes - _list_connectors', () => {
  const ROUTE_PATH = `${internalApiPath}/tools/_list_connectors`;

  const GET_ROUTE_PATH = `${internalApiPath}/tools/_get_connector/{connectorId}`;

  let handler: Handler;
  let getConnectorHandler: Handler;
  let mockGet: jest.Mock;
  let mockGetConnectorSpec: jest.Mock;
  let mockGetAll: jest.Mock;
  let mockListTypes: jest.Mock;
  let mockStartListTypes: jest.Mock;
  let mockLogger: ReturnType<typeof loggingSystemMock.createLogger>;

  const mockCtx = {
    licensing: Promise.resolve({
      license: { status: 'active', hasAtLeast: jest.fn().mockReturnValue(true) },
    }),
  };

  const mockResponse = {
    ok: jest.fn((params?: { body?: unknown }) => ({ type: 'ok', ...(params ?? {}) })),
  };

  const makeRequest = (query: { type?: string } = {}) => ({ query });

  const connectorFixtures = [
    { id: 'conn-github', name: 'GitHub', actionTypeId: '.github', isPreconfigured: false },
    {
      id: 'conn-mcp',
      name: 'My MCP server',
      actionTypeId: MCP_CONNECTOR_ID,
      isPreconfigured: false,
    },
    { id: 'conn-slack', name: 'Slack', actionTypeId: '.slack', isPreconfigured: false },
  ];

  beforeEach(() => {
    jest.clearAllMocks();

    mockLogger = loggingSystemMock.createLogger();
    mockGetAll = jest.fn().mockResolvedValue(connectorFixtures);
    mockGet = jest.fn();
    mockGetConnectorSpec = jest.fn();
    // Mirrors production: the MCP connector type doesn't carry the AgentBuilderConnectorFeatureId,
    // since it can't actually be used as a generic agent tool.
    mockListTypes = jest.fn().mockResolvedValue([{ id: '.github' }]);

    // The registry serves a spec summary for each spec-backed connector type.
    mockStartListTypes = jest.fn().mockReturnValue([
      {
        id: '.github',
        specSummary: {
          id: '.github',
          displayName: 'GitHub',
          description: 'GitHub connector',
          isTechnicalPreview: false,
          authTypeIds: [],
          isEarsExperimental: false,
          actions: [
            { name: 'searchIssues', description: 'Search issues', isTool: true, scope: 'read' },
          ],
        },
      },
      {
        id: '.catalog-only',
        specSummary: {
          id: '.catalog-only',
          displayName: 'Catalog only',
          description: 'Not in the in-tree package',
          icon: '/internal/actions/icons/catalog-only',
          isTechnicalPreview: false,
          authTypeIds: ['ears'],
          isEarsExperimental: true,
          actions: [
            { name: 'listThings', description: 'List things', isTool: true, scope: 'read' },
            { name: 'defaultOnly', description: 'Default only', isTool: true, scope: 'read' },
          ],
        },
      },
    ]);

    const mockRouter = {
      get: jest.fn().mockImplementation((config: { path: string }, routeHandler: Handler) => {
        if (config.path === ROUTE_PATH) handler = routeHandler;
        if (config.path === GET_ROUTE_PATH) getConnectorHandler = routeHandler;
      }),
      post: jest.fn(),
      delete: jest.fn(),
      versioned: { get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn() },
    } as unknown as IRouter;

    const coreSetup = {
      getStartServices: jest.fn().mockResolvedValue([
        { security: { authc: { getCurrentUser: jest.fn() } } },
        {
          actions: {
            getActionsClientWithRequest: jest.fn().mockResolvedValue({
              getAll: mockGetAll,
              get: mockGet,
              getConnectorSpec: mockGetConnectorSpec,
              listTypes: mockListTypes,
            }),
            getUsableUserOAuthConnectorIds: jest.fn().mockResolvedValue(new Set<string>()),
            listTypes: mockStartListTypes,
          },
        },
      ]),
    } as unknown as CoreSetup;

    registerInternalToolsRoutes({
      router: mockRouter,
      coreSetup,
      getInternalServices: jest.fn(),
      logger: mockLogger,
      pluginsSetup: {},
    } as unknown as RouteDependencies);
  });

  it('excludes the MCP connector from the unfiltered connector list', async () => {
    const result = (await handler(mockCtx, makeRequest(), mockResponse)) as {
      body: { connectors: Array<{ actionTypeId: string }> };
    };

    expect(result.body.connectors.map((c) => c.actionTypeId)).toEqual(['.github']);
  });

  it('still returns the MCP connector when explicitly requested by type', async () => {
    const result = (await handler(
      mockCtx,
      makeRequest({ type: MCP_CONNECTOR_ID }),
      mockResponse
    )) as {
      body: { connectors: Array<{ actionTypeId: string }> };
    };

    expect(result.body.connectors.map((c) => c.actionTypeId)).toEqual([MCP_CONNECTOR_ID]);
  });

  it('does not regress filtering by a non-MCP type', async () => {
    const result = (await handler(mockCtx, makeRequest({ type: '.github' }), mockResponse)) as {
      body: { connectors: Array<{ actionTypeId: string }> };
    };

    expect(result.body.connectors.map((c) => c.actionTypeId)).toEqual(['.github']);
  });

  it('does not return a non-MCP, AB-incompatible type even when explicitly requested', async () => {
    const result = (await handler(mockCtx, makeRequest({ type: '.slack' }), mockResponse)) as {
      body: { connectors: Array<{ actionTypeId: string }> };
    };

    expect(result.body.connectors).toEqual([]);
  });
  describe('connector spec metadata', () => {
    const catalogConnector = (id: string, specVersion?: string) => ({
      id,
      name: `Catalog ${id}`,
      actionTypeId: '.catalog-only',
      isPreconfigured: false,
      ...(specVersion ? { specVersion } : {}),
    });

    interface ListedConnector {
      id: string;
      isEarsExperimental?: boolean;
      icon?: string;
      typeDisplayName?: string;
      subActions: Array<{ name: string }>;
    }

    const list = async () =>
      (
        (await handler(mockCtx, makeRequest(), mockResponse)) as {
          body: { connectors: ListedConnector[] };
        }
      ).body.connectors;

    beforeEach(() => {
      mockListTypes.mockResolvedValue([{ id: '.github' }, { id: '.catalog-only' }]);
      mockGetConnectorSpec.mockResolvedValue({
        metadata: { displayName: 'Catalog only 1.0' },
        actions: [
          {
            name: 'listThings',
            description: 'List things (1.0)',
            isTool: true,
            scope: 'read',
            inputSchema: {},
          },
        ],
      });
    });

    it('lists isEarsExperimental, icon and typeDisplayName from the spec', async () => {
      mockGetAll.mockResolvedValue([catalogConnector('c1'), connectorFixtures[0]]);

      const connectors = await list();

      expect(connectors.find(({ id }) => id === 'c1')).toMatchObject({
        isEarsExperimental: true,
        icon: '/internal/actions/icons/catalog-only',
        typeDisplayName: 'Catalog only',
        subActions: [{ name: 'listThings' }, { name: 'defaultOnly' }],
      });
      expect(connectors.find(({ id }) => id === 'conn-github')).toMatchObject({
        isEarsExperimental: false,
        typeDisplayName: 'GitHub',
      });
      expect(mockGetConnectorSpec).not.toHaveBeenCalled();
    });

    it('lists the sub-actions of the pinned spec version, with one lookup per type and version', async () => {
      mockGetAll.mockResolvedValue([
        catalogConnector('pinned-a', '1.0'),
        catalogConnector('pinned-b', '1.0'),
        catalogConnector('unpinned'),
      ]);

      const connectors = await list();

      expect(mockGetConnectorSpec).toHaveBeenCalledTimes(1);
      expect(mockGetConnectorSpec).toHaveBeenCalledWith({
        id: '.catalog-only',
        specVersion: '1.0',
      });
      expect(connectors.find(({ id }) => id === 'pinned-a')?.subActions).toEqual([
        { name: 'listThings', description: 'List things (1.0)' },
      ]);
      expect(connectors.find(({ id }) => id === 'pinned-b')?.subActions).toEqual([
        { name: 'listThings', description: 'List things (1.0)' },
      ]);
      expect(connectors.find(({ id }) => id === 'unpinned')?.subActions).toHaveLength(2);
    });

    it('lists no sub-actions but keeps the spec metadata for a connector whose pinned version cannot be resolved', async () => {
      mockGetAll.mockResolvedValue([catalogConnector('pinned', '9.9'), catalogConnector('ok')]);
      mockGetConnectorSpec.mockRejectedValue(new Error('Unknown spec_version'));

      const connectors = await list();

      expect(connectors.find(({ id }) => id === 'pinned')).toMatchObject({
        subActions: [],
        isEarsExperimental: true,
        icon: '/internal/actions/icons/catalog-only',
        typeDisplayName: 'Catalog only',
      });
      expect(connectors.find(({ id }) => id === 'ok')?.subActions).toHaveLength(2);
      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining("Failed to resolve spec '9.9'")
      );
    });

    it('returns the spec metadata and pinned sub-actions from _get_connector', async () => {
      mockGet.mockResolvedValue(catalogConnector('c1', '1.0'));

      const result = (await getConnectorHandler(
        mockCtx,
        { params: { connectorId: 'c1' } },
        mockResponse
      )) as { body: { connector: ListedConnector } };

      expect(mockGetConnectorSpec).toHaveBeenCalledWith({
        id: '.catalog-only',
        specVersion: '1.0',
      });
      expect(result.body.connector).toMatchObject({
        id: 'c1',
        isEarsExperimental: true,
        typeDisplayName: 'Catalog only 1.0',
        icon: '/internal/actions/icons/catalog-only',
        subActions: [{ name: 'listThings' }],
      });
    });

    it('returns no sub-actions but keeps the spec metadata from _get_connector when the pinned version cannot be resolved', async () => {
      mockGet.mockResolvedValue(catalogConnector('c1', '9.9'));
      mockGetConnectorSpec.mockRejectedValue(new Error('Unknown spec_version'));

      const result = (await getConnectorHandler(
        mockCtx,
        { params: { connectorId: 'c1' } },
        mockResponse
      )) as { body: { connector: ListedConnector } };

      expect(result.body.connector).toMatchObject({
        id: 'c1',
        subActions: [],
        isEarsExperimental: true,
        icon: '/internal/actions/icons/catalog-only',
        typeDisplayName: 'Catalog only',
      });
      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining("Failed to resolve spec '9.9'")
      );
    });

    it('returns the default spec from _get_connector for an unpinned connector', async () => {
      mockGet.mockResolvedValue(catalogConnector('c1'));

      const result = (await getConnectorHandler(
        mockCtx,
        { params: { connectorId: 'c1' } },
        mockResponse
      )) as { body: { connector: ListedConnector } };

      expect(mockGetConnectorSpec).not.toHaveBeenCalled();
      expect(result.body.connector.subActions).toHaveLength(2);
    });
  });
});
