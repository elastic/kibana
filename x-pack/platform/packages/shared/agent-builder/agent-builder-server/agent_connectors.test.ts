/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { listAgentConnectors } from './agent_connectors';
import { createPackageConnectorSpecProvider } from './connector_spec_provider';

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

  const specProvider = createPackageConnectorSpecProvider();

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
  });
});
