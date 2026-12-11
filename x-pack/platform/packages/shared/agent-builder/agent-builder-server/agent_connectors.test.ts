/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getAgentConnectorDetail, listAgentConnectors } from './agent_connectors';
import {
  createConnectorSpecProvider,
  type ConnectorSpecInfo,
  type SpecActionsClient,
} from './connector_spec_provider';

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
      specVersion?: string;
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
    const toolAction = (name: string) => ({
      name,
      description: `${name} description`,
      isTool: true,
      scope: 'read' as const,
      inputSchema: {
        type: 'object',
        properties: { query: { type: 'string', description: 'Search text' } },
        required: ['query'],
      },
    });

    const buildDetailProvider = (getConnectorSpec: SpecActionsClient['getConnectorSpec']) =>
      createConnectorSpecProvider({
        actionsStart: {
          listTypes: () => [
            { id: '.catalog-only', specSummary: buildSummary('.catalog-only', 'Catalog only') },
          ],
        },
        actionsClient: { getConnectorSpec },
      });

    it('returns the tool sub-actions of a connector type that only exists in the actions plugin', async () => {
      const getConnectorSpec = jest.fn().mockResolvedValue({
        actions: [toolAction('listThings'), { ...toolAction('hidden'), isTool: false }],
      });

      const detail = await getAgentConnectorDetail(buildClient([catalogConnector]), 'catalog', {
        specProvider: buildDetailProvider(getConnectorSpec),
      });

      expect(detail).toMatchObject({
        id: 'catalog',
        type: '.catalog-only',
        description: 'Catalog only connector',
        subActions: [{ name: 'listThings', description: 'listThings description' }],
      });
      expect(detail?.subActions).toHaveLength(1);
      expect(getConnectorSpec).toHaveBeenCalledWith({ id: '.catalog-only' });
    });

    it('forwards the connector specVersion and returns the pinned version sub-actions', async () => {
      const getConnectorSpec = jest.fn().mockResolvedValue({
        actions: [toolAction('listThingsV1')],
      });
      const pinned = { ...catalogConnector, specVersion: '1.0' };

      const detail = await getAgentConnectorDetail(buildClient([pinned]), 'catalog', {
        specProvider: buildDetailProvider(getConnectorSpec),
      });

      expect(getConnectorSpec).toHaveBeenCalledWith({ id: '.catalog-only', specVersion: '1.0' });
      expect(detail?.subActions.map(({ name }) => name)).toEqual(['listThingsV1']);
    });

    it('does not pin a version for a connector without a specVersion', async () => {
      const getConnectorSpec = jest.fn().mockResolvedValue({ actions: [] });

      await getAgentConnectorDetail(buildClient([catalogConnector]), 'catalog', {
        specProvider: buildDetailProvider(getConnectorSpec),
      });

      expect(getConnectorSpec).toHaveBeenCalledWith({ id: '.catalog-only' });
    });

    it('returns null for a connector outside allowedIds, without reading it', async () => {
      const client = buildClient([catalogConnector]);

      const detail = await getAgentConnectorDetail(client, 'catalog', {
        allowedIds: ['other'],
        specProvider: buildDetailProvider(jest.fn()),
      });

      expect(detail).toBeNull();
      expect(client.get).not.toHaveBeenCalled();
    });
  });
});
