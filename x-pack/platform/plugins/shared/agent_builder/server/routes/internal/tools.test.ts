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
  let mockGetAll: jest.Mock;
  let mockListTypes: jest.Mock;
  let mockStartListTypes: jest.Mock;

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

    mockGetAll = jest.fn().mockResolvedValue(connectorFixtures);
    mockGet = jest.fn();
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
      logger: loggingSystemMock.createLogger(),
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
    const catalogConnector = (id: string) => ({
      id,
      name: `Catalog ${id}`,
      actionTypeId: '.catalog-only',
      isPreconfigured: false,
    });

    interface ListedConnector {
      id: string;
      isEarsExperimental?: boolean;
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
    });

    it('lists isEarsExperimental and typeDisplayName from the spec', async () => {
      mockGetAll.mockResolvedValue([catalogConnector('c1'), connectorFixtures[0]]);

      const connectors = await list();

      expect(connectors.find(({ id }) => id === 'c1')).toMatchObject({
        isEarsExperimental: true,
        typeDisplayName: 'Catalog only',
        subActions: [{ name: 'listThings' }, { name: 'defaultOnly' }],
      });
      expect(connectors.find(({ id }) => id === 'conn-github')).toMatchObject({
        isEarsExperimental: false,
        typeDisplayName: 'GitHub',
      });
    });

    it('lists only sub-actions the auth type can run', async () => {
      mockStartListTypes.mockReturnValue([
        {
          id: '.catalog-only',
          specSummary: {
            id: '.catalog-only',
            displayName: 'Catalog only',
            description: 'Not in the in-tree package',
            isTechnicalPreview: false,
            authTypeIds: ['bearer', 'webhook'],
            isEarsExperimental: false,
            actions: [
              { name: 'search', isTool: true, scope: 'read', supportedAuthTypes: ['bearer'] },
              { name: 'send', isTool: true, scope: 'write', supportedAuthTypes: ['webhook'] },
            ],
          },
        },
      ]);
      mockGetAll.mockResolvedValue([
        { ...catalogConnector('saved'), config: { authType: 'webhook' } },
        { ...catalogConnector('preconfigured'), authType: 'bearer' },
        catalogConnector('unknown'),
      ]);

      const connectors = await list();

      expect(
        connectors.map(({ id, subActions }) => [id, subActions.map(({ name }) => name)])
      ).toEqual([
        ['saved', ['send']],
        ['preconfigured', ['search']],
        ['unknown', ['search', 'send']],
      ]);
    });

    it('returns the spec metadata and sub-actions from _get_connector', async () => {
      mockGet.mockResolvedValue(catalogConnector('c1'));

      const result = (await getConnectorHandler(
        mockCtx,
        { params: { connectorId: 'c1' } },
        mockResponse
      )) as { body: { connector: ListedConnector } };

      expect(result.body.connector).toMatchObject({
        id: 'c1',
        isEarsExperimental: true,
        typeDisplayName: 'Catalog only',
        subActions: [{ name: 'listThings' }, { name: 'defaultOnly' }],
      });
    });
  });
});
