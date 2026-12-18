/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  getAgentConnectorDetail,
  listAgentConnectors,
  listDynamicSubActions,
} from './agent_connectors';
import { createConnectorSpecProvider, type ConnectorSpecInfo } from './connector_spec_provider';

const buildSummary = (id: string, displayName: string): ConnectorSpecInfo => ({
  id,
  displayName,
  description: `${displayName} connector`,
  isTechnicalPreview: false,
  authTypeIds: ['api_key_header'],
  isEarsExperimental: false,
  actions: [{ name: 'listThings', description: 'List things', isTool: true, scope: 'read' }],
});

describe('agent connectors', () => {
  const buildClient = (
    connectors: Array<{
      id: string;
      name: string;
      actionTypeId: string;
      isOutboundActionsEnabled?: boolean;
    }>
  ) => ({
    getAll: jest.fn().mockResolvedValue(connectors),
    get: jest
      .fn()
      .mockImplementation(async ({ id }: { id: string }) => connectors.find((c) => c.id === id)),
  });

  const onConnector = { id: 'on', name: 'Slack on', actionTypeId: '.slack2' };
  const offConnector = {
    id: 'off',
    name: 'Slack off',
    actionTypeId: '.slack2',
    isOutboundActionsEnabled: false,
  };

  const catalogConnector = { id: 'catalog', name: 'Catalog one', actionTypeId: '.catalog-only' };

  const specProvider = createConnectorSpecProvider({
    actionsStart: {
      listTypes: () => [
        { id: '.slack2', specSummary: buildSummary('.slack2', 'Slack') },
        { id: '.catalog-only', specSummary: buildSummary('.catalog-only', 'Catalog only') },
        { id: '.stack' },
      ],
    },
  });

  describe('listAgentConnectors', () => {
    it('lists a connector with outbound on', async () => {
      const result = await listAgentConnectors(buildClient([onConnector]), { specProvider });

      expect(result.map(({ id }) => id)).toEqual(['on']);
    });

    it('does not list a connector with outbound off', async () => {
      const result = await listAgentConnectors(buildClient([onConnector, offConnector]), {
        specProvider,
      });

      expect(result.map(({ id }) => id)).toEqual(['on']);
    });

    it('lists a connector whose type only exists in the actions plugin', async () => {
      const result = await listAgentConnectors(buildClient([onConnector, catalogConnector]), {
        specProvider,
      });

      expect(result.map(({ id }) => id)).toEqual(['on', 'catalog']);
    });

    it('does not list a connector whose type has no spec', async () => {
      const result = await listAgentConnectors(
        buildClient([{ id: 'legacy', name: 'Legacy', actionTypeId: '.stack' }]),
        { specProvider }
      );

      expect(result).toEqual([]);
    });
  });
  describe('dynamic sub-actions', () => {
    const tools = [
      {
        name: 'get_issue',
        description: 'Get an issue',
        inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
      },
      { name: 'other_tool', description: 'Not selected' },
    ];
    const options = {
      connectorId: 'mcp',
      discoveryAction: 'listTools',
      knownNames: new Set(['listTools']),
    };

    it('returns the selected tools with their live description and schema', async () => {
      const execute = jest.fn().mockResolvedValue({ status: 'ok', data: tools });

      const result = await listDynamicSubActions(
        { ...buildClient([]), execute },
        { ...options, selectedActions: ['get_issue'] }
      );

      expect(execute).toHaveBeenCalledWith({
        actionId: 'mcp',
        params: { subAction: 'listTools', subActionParams: {} },
      });
      expect(result.note).toBeUndefined();
      expect(result.subActions).toEqual([
        expect.objectContaining({ name: 'get_issue', description: 'Get an issue' }),
      ]);
      expect(result.subActions[0].params).toContain('id');
    });

    it('lists nothing when selectedActions is null', async () => {
      const execute = jest.fn();

      const result = await listDynamicSubActions(
        { ...buildClient([]), execute },
        { ...options, selectedActions: null }
      );

      expect(result.subActions).toEqual([]);
      expect(execute).not.toHaveBeenCalled();
    });

    it('keeps the selected names and adds a note when the lookup fails', async () => {
      const execute = jest.fn().mockResolvedValue({
        status: 'error',
        message: 'an error occurred while running the action',
        serviceMessage: 'unauthorized',
      });

      const result = await listDynamicSubActions(
        { ...buildClient([]), execute },
        { ...options, selectedActions: ['get_issue'] }
      );

      expect(result.subActions.map(({ name }) => name)).toEqual(['get_issue']);
      expect(result.note).toContain('unauthorized');
    });

    it('adds the selected tools to the connector detail', async () => {
      const mcp = { id: 'mcp', name: 'GitHub MCP', actionTypeId: '.mcp_server' };
      const client = {
        ...buildClient([mcp]),
        get: jest.fn().mockResolvedValue({ ...mcp, config: { selectedActions: ['get_issue'] } }),
        execute: jest.fn().mockResolvedValue({ status: 'ok', data: tools }),
      };
      const provider = createConnectorSpecProvider({
        actionsStart: {
          listTypes: () => [
            {
              id: '.mcp_server',
              specSummary: {
                ...buildSummary('.mcp_server', 'MCP server'),
                actions: [{ name: 'listTools', isTool: false, scope: 'read' }],
                hasDynamicActions: true,
                dynamicDiscoveryAction: 'listTools',
              },
            },
          ],
        },
        actionsClient: {
          getConnectorSpec: async () => ({
            actions: [{ name: 'listTools', isTool: false, scope: 'read', inputSchema: {} }],
          }),
        },
      });

      const detail = await getAgentConnectorDetail(client, 'mcp', { specProvider: provider });

      expect(detail?.subActions.map(({ name }) => name)).toEqual(['get_issue']);
    });
  });
});
