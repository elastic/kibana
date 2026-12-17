/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getAvailableConnectors } from './workflow_connectors';

const mockActionType = (overrides: Record<string, unknown> = {}) => ({
  id: '.slack',
  name: 'Slack',
  enabled: true,
  enabledInConfig: true,
  enabledInLicense: true,
  minimumLicenseRequired: 'basic',
  ...overrides,
});

const mockConnector = (overrides: Record<string, unknown> = {}) => ({
  id: 'slack-1',
  name: 'Primary Slack',
  actionTypeId: '.slack',
  isPreconfigured: false,
  isDeprecated: false,
  config: {},
  ...overrides,
});

describe('getAvailableConnectors', () => {
  const request = {} as any;

  it('groups connectors by type and returns the configured action-type metadata', async () => {
    const actionsClient = { getAll: jest.fn().mockResolvedValue([mockConnector()]) };
    const actionsClientWithRequest = {
      listTypes: jest.fn().mockResolvedValue([mockActionType()]),
    };

    const result = await getAvailableConnectors({
      getActionsClient: jest.fn().mockResolvedValue(actionsClient),
      getActionsClientWithRequest: jest.fn().mockResolvedValue(actionsClientWithRequest),
      spaceId: 'default',
      request,
    });

    expect(result.totalConnectors).toBe(1);
    expect(result.connectorTypes['.slack']).toMatchObject({
      actionTypeId: '.slack',
      displayName: 'Slack',
      enabled: true,
      instances: [{ id: 'slack-1', name: 'Primary Slack', isPreconfigured: false }],
    });
  });

  it('includes action types that have no connector instances with an empty instances array', async () => {
    const actionsClient = { getAll: jest.fn().mockResolvedValue([]) };
    const actionsClientWithRequest = {
      listTypes: jest.fn().mockResolvedValue([mockActionType({ id: '.email', name: 'Email' })]),
    };

    const result = await getAvailableConnectors({
      getActionsClient: jest.fn().mockResolvedValue(actionsClient),
      getActionsClientWithRequest: jest.fn().mockResolvedValue(actionsClientWithRequest),
      spaceId: 'default',
      request,
    });

    expect(result.connectorTypes['.email'].instances).toEqual([]);
    expect(result.totalConnectors).toBe(0);
  });

  it('drops connectors whose actionTypeId is not in the allowed action-types list', async () => {
    const actionsClient = {
      getAll: jest
        .fn()
        .mockResolvedValue([
          mockConnector(),
          mockConnector({ id: 'legacy-1', actionTypeId: '.legacy' }),
        ]),
    };
    const actionsClientWithRequest = {
      listTypes: jest.fn().mockResolvedValue([mockActionType()]),
    };

    const result = await getAvailableConnectors({
      getActionsClient: jest.fn().mockResolvedValue(actionsClient),
      getActionsClientWithRequest: jest.fn().mockResolvedValue(actionsClientWithRequest),
      spaceId: 'default',
      request,
    });

    expect(Object.keys(result.connectorTypes)).toEqual(['.slack']);
    expect(result.connectorTypes['.slack'].instances).toHaveLength(1);
    // `totalConnectors` still reflects the raw connector count, even those we filter out — the
    // facade previously asserted this; preserving here as regression guard.
    expect(result.totalConnectors).toBe(2);
  });

  it('groups multiple instances of the same type together', async () => {
    const actionsClient = {
      getAll: jest
        .fn()
        .mockResolvedValue([mockConnector(), mockConnector({ id: 'slack-2', name: 'Secondary' })]),
    };
    const actionsClientWithRequest = {
      listTypes: jest.fn().mockResolvedValue([mockActionType()]),
    };

    const result = await getAvailableConnectors({
      getActionsClient: jest.fn().mockResolvedValue(actionsClient),
      getActionsClientWithRequest: jest.fn().mockResolvedValue(actionsClientWithRequest),
      spaceId: 'default',
      request,
    });

    expect(result.connectorTypes['.slack'].instances.map((i) => i.id)).toEqual([
      'slack-1',
      'slack-2',
    ]);
  });

  it('surfaces inference taskType config in the instance payload', async () => {
    const actionsClient = {
      getAll: jest.fn().mockResolvedValue([
        mockConnector({
          id: 'inf-1',
          name: 'Inference',
          actionTypeId: '.inference',
          config: { taskType: 'text_classification' },
        }),
      ]),
    };
    const actionsClientWithRequest = {
      listTypes: jest
        .fn()
        .mockResolvedValue([mockActionType({ id: '.inference', name: 'Inference' })]),
    };

    const result = await getAvailableConnectors({
      getActionsClient: jest.fn().mockResolvedValue(actionsClient),
      getActionsClientWithRequest: jest.fn().mockResolvedValue(actionsClientWithRequest),
      spaceId: 'default',
      request,
    });

    expect(result.connectorTypes['.inference'].instances[0]).toMatchObject({
      id: 'inf-1',
      config: { taskType: 'text_classification' },
    });
  });

  it('surfaces selectedActions config for any connector that has it', async () => {
    const actionsClient = {
      getAll: jest.fn().mockResolvedValue([
        mockConnector({
          id: 'pd-1',
          name: 'PagerDuty',
          actionTypeId: '.pagerduty_mcp',
          config: { selectedActions: ['listIncidents', 'getIncident'] },
        }),
      ]),
    };
    const actionsClientWithRequest = {
      listTypes: jest
        .fn()
        .mockResolvedValue([mockActionType({ id: '.pagerduty_mcp', name: 'PagerDuty MCP' })]),
    };

    const result = await getAvailableConnectors({
      getActionsClient: jest.fn().mockResolvedValue(actionsClient),
      getActionsClientWithRequest: jest.fn().mockResolvedValue(actionsClientWithRequest),
      spaceId: 'default',
      request,
    });

    expect(result.connectorTypes['.pagerduty_mcp'].instances[0]).toMatchObject({
      id: 'pd-1',
      config: { selectedActions: ['listIncidents', 'getIncident'] },
    });
  });

  it('omits config entirely for connectors with no taskType or selectedActions', async () => {
    const actionsClient = {
      getAll: jest
        .fn()
        .mockResolvedValue([mockConnector({ id: 'slack-1', actionTypeId: '.slack', config: {} })]),
    };
    const actionsClientWithRequest = {
      listTypes: jest.fn().mockResolvedValue([mockActionType({ id: '.slack', name: 'Slack' })]),
    };

    const result = await getAvailableConnectors({
      getActionsClient: jest.fn().mockResolvedValue(actionsClient),
      getActionsClientWithRequest: jest.fn().mockResolvedValue(actionsClientWithRequest),
      spaceId: 'default',
      request,
    });

    expect(result.connectorTypes['.slack'].instances[0].config).toBeUndefined();
  });

  it('surfaces both taskType and selectedActions for an inference connector that has both', async () => {
    const actionsClient = {
      getAll: jest.fn().mockResolvedValue([
        mockConnector({
          id: 'inf-2',
          actionTypeId: '.inference',
          config: { taskType: 'completion', selectedActions: ['chat'] },
        }),
      ]),
    };
    const actionsClientWithRequest = {
      listTypes: jest
        .fn()
        .mockResolvedValue([mockActionType({ id: '.inference', name: 'Inference' })]),
    };

    const result = await getAvailableConnectors({
      getActionsClient: jest.fn().mockResolvedValue(actionsClient),
      getActionsClientWithRequest: jest.fn().mockResolvedValue(actionsClientWithRequest),
      spaceId: 'default',
      request,
    });

    expect(result.connectorTypes['.inference'].instances[0]).toMatchObject({
      id: 'inf-2',
      config: { taskType: 'completion', selectedActions: ['chat'] },
    });
  });

  it('includes inbound webhook types omitted from the workflows feature list', async () => {
    const inboundType = mockActionType({
      id: '.inboundWebhook',
      name: 'Inbound Webhook',
      minimumLicenseRequired: 'gold',
    });
    const actionsClient = {
      getAll: jest.fn().mockResolvedValue([
        mockConnector({
          id: 'testyng',
          name: 'testyng',
          actionTypeId: '.inboundWebhook',
        }),
      ]),
    };
    const actionsClientWithRequest = {
      listTypes: jest
        .fn()
        .mockResolvedValueOnce([mockActionType()])
        .mockResolvedValueOnce([mockActionType(), inboundType]),
    };

    const result = await getAvailableConnectors({
      getActionsClient: jest.fn().mockResolvedValue(actionsClient),
      getActionsClientWithRequest: jest.fn().mockResolvedValue(actionsClientWithRequest),
      spaceId: 'default',
      request,
    });

    expect(actionsClientWithRequest.listTypes).toHaveBeenCalledTimes(2);
    expect(result.connectorTypes['.inboundWebhook']).toMatchObject({
      actionTypeId: '.inboundWebhook',
      displayName: 'Inbound Webhook',
      instances: [{ id: 'testyng', name: 'testyng', isPreconfigured: false }],
    });
  });

  it('returns an empty payload when there are neither connectors nor action types', async () => {
    const actionsClient = { getAll: jest.fn().mockResolvedValue([]) };
    const actionsClientWithRequest = { listTypes: jest.fn().mockResolvedValue([]) };

    const result = await getAvailableConnectors({
      getActionsClient: jest.fn().mockResolvedValue(actionsClient),
      getActionsClientWithRequest: jest.fn().mockResolvedValue(actionsClientWithRequest),
      spaceId: 'default',
      request,
    });

    expect(result).toEqual({ connectorTypes: {}, totalConnectors: 0 });
  });

  it('fires getAll and listTypes in parallel (both started before either resolves)', async () => {
    const order: string[] = [];
    const getAll = jest.fn().mockImplementation(async () => {
      order.push('getAll:start');
      await Promise.resolve();
      order.push('getAll:end');
      return [];
    });
    const listTypes = jest.fn().mockImplementation(async () => {
      order.push('listTypes:start');
      await Promise.resolve();
      order.push('listTypes:end');
      return [];
    });

    await getAvailableConnectors({
      getActionsClient: jest.fn().mockResolvedValue({ getAll }),
      getActionsClientWithRequest: jest.fn().mockResolvedValue({ listTypes }),
      spaceId: 'default',
      request,
    });

    // Both starts precede both ends — proves parallel, not sequential.
    expect(order.indexOf('getAll:start')).toBeLessThan(order.indexOf('listTypes:end'));
    expect(order.indexOf('listTypes:start')).toBeLessThan(order.indexOf('getAll:end'));
  });
  describe('connectors with actions discovered at runtime', () => {
    const run = async ({
      execute,
      connectors,
    }: {
      execute: jest.Mock;
      connectors: Array<Record<string, unknown>>;
    }) => {
      const actionsClient = { getAll: jest.fn().mockResolvedValue(connectors) };
      const actionsClientWithRequest = {
        listTypes: jest
          .fn()
          .mockResolvedValue([mockActionType({ id: '.mcp_server', name: 'MCP Server' })]),
        execute,
      };
      return getAvailableConnectors({
        getActionsClient: jest.fn().mockResolvedValue(actionsClient),
        getActionsClientWithRequest: jest.fn().mockResolvedValue(actionsClientWithRequest),
        spaceId: 'default',
        request,
      });
    };

    const mcpConnector = (id: string, selectedActions: string[]) =>
      mockConnector({ id, name: id, actionTypeId: '.mcp_server', config: { selectedActions } });

    it('adds each selected tool as a sub-action with its live description and schema', async () => {
      const inputSchema = { type: 'object', properties: { q: { type: 'string' } } };
      const execute = jest.fn().mockResolvedValue({
        status: 'ok',
        data: [
          { name: 'search_docs', description: 'Search the docs', inputSchema },
          { name: 'not_selected', description: 'Skipped' },
        ],
      });

      const result = await run({
        execute,
        connectors: [mcpConnector('mcp-live', ['search_docs'])],
      });

      expect(execute).toHaveBeenCalledWith({
        actionId: 'mcp-live',
        params: { subAction: 'listTools', subActionParams: {} },
      });
      expect(result.connectorTypes['.mcp_server'].subActions).toContainEqual({
        name: 'search_docs',
        displayName: 'search_docs',
        description: 'Search the docs',
        inputSchema,
      });
      expect(result.connectorTypes['.mcp_server'].subActions.map(({ name }) => name)).not.toContain(
        'not_selected'
      );
    });

    it('drops the description and schema when two connectors describe a tool differently', async () => {
      const execute = jest.fn(async ({ actionId }: { actionId: string }) => ({
        status: 'ok',
        data: [
          {
            name: 'search',
            description: `Search ${actionId}`,
            inputSchema: { type: 'object', properties: { [actionId]: { type: 'string' } } },
          },
        ],
      }));

      const result = await run({
        execute,
        connectors: [mcpConnector('mcp-a', ['search']), mcpConnector('mcp-b', ['search'])],
      });

      expect(result.connectorTypes['.mcp_server'].subActions).toContainEqual({
        name: 'search',
        displayName: 'search',
      });
    });

    it('keeps a selected tool available by name when the server cannot be reached', async () => {
      const execute = jest.fn().mockRejectedValue(new Error('connect ECONNREFUSED'));

      const result = await run({
        execute,
        connectors: [mcpConnector('mcp-down', ['search_docs'])],
      });

      expect(result.connectorTypes['.mcp_server'].subActions).toContainEqual({
        name: 'search_docs',
        displayName: 'search_docs',
      });
    });

    it('does not wait for a server that does not answer', async () => {
      jest.useFakeTimers();
      try {
        const execute = jest.fn().mockReturnValue(new Promise(() => {}));
        const pending = run({ execute, connectors: [mcpConnector('mcp-slow', ['search_docs'])] });

        await jest.advanceTimersByTimeAsync(5000);
        const result = await pending;

        expect(result.connectorTypes['.mcp_server'].subActions).toContainEqual({
          name: 'search_docs',
          displayName: 'search_docs',
        });
      } finally {
        jest.useRealTimers();
      }
    });
  });
});
