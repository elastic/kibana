/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { listAgentConnectors } from './agent_connectors';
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
});
