/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getAgentConnectorDetail, listAgentConnectors } from './agent_connectors';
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

  describe('getAgentConnectorDetail', () => {
    const summary: ConnectorSpecInfo = {
      ...buildSummary('.pagerduty', 'PagerDuty'),
      actions: [
        { name: 'listIncidents', isTool: true, scope: 'read', supportedAuthTypes: ['api_key'] },
        {
          name: 'sendEvent',
          isTool: true,
          scope: 'destroy',
          supportedAuthTypes: ['integration_key'],
        },
        { name: 'ping', isTool: true, scope: 'read' },
      ],
    };
    const detailProvider = createConnectorSpecProvider({
      actionsStart: { listTypes: () => [{ id: '.pagerduty', specSummary: summary }] },
      actionsClient: {
        getConnectorSpec: async () => ({
          actions: summary.actions.map((action) => ({
            ...action,
            inputSchema: { type: 'object', properties: {} },
          })),
        }),
      },
    });

    const getSubActionNames = async (connector: {
      authType?: string;
      config?: Record<string, unknown>;
    }) => {
      const detail = await getAgentConnectorDetail(
        buildClient([{ id: 'pd', name: 'PD', actionTypeId: '.pagerduty', ...connector }]),
        'pd',
        { specProvider: detailProvider }
      );
      return detail?.subActions.map(({ name }) => name);
    };

    it('lists only actions the auth type of the connector can run', async () => {
      expect(await getSubActionNames({ config: { authType: 'integration_key' } })).toEqual([
        'sendEvent',
        'ping',
      ]);
      expect(await getSubActionNames({ config: { authType: 'api_key' } })).toEqual([
        'listIncidents',
        'ping',
      ]);
    });

    it('uses the auth type of preconfigured connectors, which can hide their config', async () => {
      expect(await getSubActionNames({ authType: 'integration_key' })).toEqual([
        'sendEvent',
        'ping',
      ]);
    });

    it('applies the selected actions on top of the auth type', async () => {
      expect(
        await getSubActionNames({
          config: { authType: 'integration_key', selectedActions: ['listIncidents', 'sendEvent'] },
        })
      ).toEqual(['sendEvent']);
    });

    it('lists every action when the auth type is unknown', async () => {
      expect(await getSubActionNames({ config: {} })).toEqual([
        'listIncidents',
        'sendEvent',
        'ping',
      ]);
    });
  });
});
