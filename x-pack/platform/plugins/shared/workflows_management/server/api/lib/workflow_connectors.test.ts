/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SECURITY_EXTENSION_ID } from '@kbn/core/server';
import {
  httpServerMock,
  savedObjectsClientMock,
  savedObjectsServiceMock,
  securityServiceMock,
} from '@kbn/core/server/mocks';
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
  const request = httpServerMock.createKibanaRequest();
  const savedObjects = savedObjectsServiceMock.createStartContract();
  const ols = null;

  it('groups connectors by type and returns the configured action-type metadata', async () => {
    const actionsClient = { getAll: jest.fn().mockResolvedValue([mockConnector()]) };
    const actionsClientWithRequest = {
      listTypes: jest.fn().mockResolvedValue([mockActionType()]),
    };

    const result = await getAvailableConnectors({
      getActionsClient: jest.fn().mockResolvedValue(actionsClient),
      getActionsClientWithRequest: jest.fn().mockResolvedValue(actionsClientWithRequest),
      savedObjects,
      ols,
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
      savedObjects,
      ols,
      spaceId: 'default',
      request,
    });

    expect(result.connectorTypes['.email'].instances).toEqual([]);
    expect(result.connectorTypes['.email'].subActions).toEqual([]);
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
      savedObjects,
      ols,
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
      savedObjects,
      ols,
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
      savedObjects,
      ols,
      spaceId: 'default',
      request,
    });

    expect(result.connectorTypes['.inference'].instances[0]).toMatchObject({
      id: 'inf-1',
      config: { taskType: 'text_classification' },
    });
  });

  it('returns supported sub-actions based on the connector auth type', async () => {
    const actionsClient = {
      getAll: jest.fn().mockResolvedValue([
        mockConnector({
          id: 'slack-webhook',
          actionTypeId: '.slack2',
          config: { authType: 'webhook' },
        }),
        mockConnector({
          id: 'slack-bot',
          actionTypeId: '.slack2',
          config: { authType: 'bearer' },
        }),
        mockConnector({
          id: 'slack-preconfigured',
          actionTypeId: '.slack2',
          isPreconfigured: true,
          config: undefined,
          authType: 'webhook',
        }),
      ]),
    };
    const actionsClientWithRequest = {
      listTypes: jest.fn().mockResolvedValue([mockActionType({ id: '.slack2', name: 'Slack' })]),
    };

    const result = await getAvailableConnectors({
      getActionsClient: jest.fn().mockResolvedValue(actionsClient),
      getActionsClientWithRequest: jest.fn().mockResolvedValue(actionsClientWithRequest),
      savedObjects,
      ols,
      spaceId: 'default',
      request,
    });

    const [webhook, bot, preconfigured] = result.connectorTypes['.slack2'].instances;
    expect(webhook.supportedSubActions).toEqual(['sendMessage']);
    expect(bot.supportedSubActions).toContain('sendMessage');
    expect(bot.supportedSubActions).not.toContain('searchMessages');
    expect(preconfigured.supportedSubActions).toEqual(['sendMessage']);
  });

  it('omits action metadata when a saved connector has no authType in config', async () => {
    const actionsClient = {
      getAll: jest
        .fn()
        .mockResolvedValue([mockConnector({ id: 'slack-2', actionTypeId: '.slack2', config: {} })]),
    };
    const actionsClientWithRequest = {
      listTypes: jest.fn().mockResolvedValue([mockActionType({ id: '.slack2', name: 'Slack' })]),
    };

    const result = await getAvailableConnectors({
      getActionsClient: jest.fn().mockResolvedValue(actionsClient),
      getActionsClientWithRequest: jest.fn().mockResolvedValue(actionsClientWithRequest),
      savedObjects,
      ols,
      spaceId: 'default',
      request,
    });

    expect(result.connectorTypes['.slack2'].instances[0].supportedSubActions).toBeUndefined();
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
      savedObjects,
      ols,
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
      savedObjects,
      ols,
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
      savedObjects,
      ols,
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
      savedObjects,
      ols,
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
      savedObjects,
      ols,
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
      savedObjects,
      ols,
      spaceId: 'default',
      request,
    });

    // Both starts precede both ends — proves parallel, not sequential.
    expect(order.indexOf('getAll:start')).toBeLessThan(order.indexOf('listTypes:end'));
    expect(order.indexOf('listTypes:start')).toBeLessThan(order.indexOf('getAll:end'));
  });

  describe('object-level security', () => {
    const connectors = [
      mockConnector({ id: 'public', name: 'Public Slack' }),
      mockConnector({ id: 'private', name: 'Private Slack' }),
      mockConnector({ id: 'preconfigured', name: 'Preconfigured Slack', isPreconfigured: true }),
    ];

    const createScopedSavedObjects = (visibleIds: string[]) => {
      const namespaceClient = savedObjectsClientMock.create();
      namespaceClient.find.mockResolvedValue({
        saved_objects: visibleIds.map((id) => ({ id }) as any),
        total: visibleIds.length,
        page: 1,
        per_page: 10000,
      });
      const scopedClient = savedObjectsClientMock.create();
      scopedClient.asScopedToNamespace.mockReturnValue(namespaceClient);
      const soStart = savedObjectsServiceMock.createStartContract();
      soStart.getScopedClient.mockReturnValue(scopedClient);
      return { soStart, scopedClient, namespaceClient };
    };

    it('keeps an unrestricted list unchanged', async () => {
      const { soStart, scopedClient, namespaceClient } = createScopedSavedObjects([
        'public',
        'private',
      ]);
      const actionsClient = { getAll: jest.fn().mockResolvedValue(connectors) };

      const result = await getAvailableConnectors({
        getActionsClient: jest.fn().mockResolvedValue(actionsClient),
        getActionsClientWithRequest: jest.fn().mockResolvedValue({
          listTypes: jest.fn().mockResolvedValue([mockActionType()]),
        }),
        savedObjects: soStart,
        ols: securityServiceMock.createOls(),
        spaceId: 'my-space',
        request,
      });

      expect(soStart.getScopedClient).toHaveBeenCalledWith(request, {
        excludedExtensions: [SECURITY_EXTENSION_ID],
        includedHiddenTypes: ['action'],
      });
      expect(scopedClient.asScopedToNamespace).toHaveBeenCalledWith('my-space');
      expect(namespaceClient.find).toHaveBeenCalledWith({
        type: 'action',
        fields: ['name'],
        perPage: 10000,
      });
      expect(result.connectorTypes['.slack'].instances.map(({ id }) => id)).toEqual([
        'public',
        'private',
        'preconfigured',
      ]);
      expect(result.totalConnectors).toBe(3);
    });

    it('leaves out hidden restricted connectors and does not count them', async () => {
      const { soStart } = createScopedSavedObjects(['public']);
      const actionsClient = { getAll: jest.fn().mockResolvedValue(connectors) };

      const result = await getAvailableConnectors({
        getActionsClient: jest.fn().mockResolvedValue(actionsClient),
        getActionsClientWithRequest: jest.fn().mockResolvedValue({
          listTypes: jest.fn().mockResolvedValue([mockActionType()]),
        }),
        savedObjects: soStart,
        ols: securityServiceMock.createOls(),
        spaceId: 'my-space',
        request,
      });

      expect(result.connectorTypes['.slack'].instances.map(({ id }) => id)).toEqual([
        'public',
        'preconfigured',
      ]);
      expect(result.totalConnectors).toBe(2);
    });

    it('keeps every connector without calling savedObjects when OLS is disabled', async () => {
      const { soStart } = createScopedSavedObjects([]);
      const actionsClient = { getAll: jest.fn().mockResolvedValue(connectors) };

      const result = await getAvailableConnectors({
        getActionsClient: jest.fn().mockResolvedValue(actionsClient),
        getActionsClientWithRequest: jest.fn().mockResolvedValue({
          listTypes: jest.fn().mockResolvedValue([mockActionType()]),
        }),
        savedObjects: soStart,
        ols: null,
        spaceId: 'my-space',
        request,
      });

      expect(soStart.getScopedClient).not.toHaveBeenCalled();
      expect(result.connectorTypes['.slack'].instances.map(({ id }) => id)).toEqual([
        'public',
        'private',
        'preconfigured',
      ]);
      expect(result.totalConnectors).toBe(3);
    });

    it('passes through in-memory connectors without calling savedObjects', async () => {
      const { soStart } = createScopedSavedObjects([]);
      const actionsClient = {
        getAll: jest
          .fn()
          .mockResolvedValue([
            mockConnector({ id: 'preconfigured', name: 'Preconfigured', isPreconfigured: true }),
          ]),
      };

      const result = await getAvailableConnectors({
        getActionsClient: jest.fn().mockResolvedValue(actionsClient),
        getActionsClientWithRequest: jest.fn().mockResolvedValue({
          listTypes: jest.fn().mockResolvedValue([mockActionType()]),
        }),
        savedObjects: soStart,
        ols: securityServiceMock.createOls(),
        spaceId: 'my-space',
        request,
      });

      expect(soStart.getScopedClient).not.toHaveBeenCalled();
      expect(result.connectorTypes['.slack'].instances.map(({ id }) => id)).toEqual([
        'preconfigured',
      ]);
      expect(result.totalConnectors).toBe(1);
    });
  });
});
