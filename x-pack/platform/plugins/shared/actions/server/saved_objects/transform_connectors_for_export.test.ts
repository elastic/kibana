/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { transformConnectorsForExport } from './transform_connectors_for_export';
import { actionTypeRegistryMock } from '../action_type_registry.mock';
import { SpecVersionUnavailableError } from '../lib/errors';
import type { ActionTypeRegistryContract } from '../types';
import { getConnectorType } from '../fixtures';

describe('transform connector for export', () => {
  const connectorType = getConnectorType({
    id: 'test',
    name: 'Test',
  });
  const actionTypeRegistry: jest.Mocked<ActionTypeRegistryContract> =
    actionTypeRegistryMock.create();

  const connectorsWithNoSecrets = [
    {
      id: '1',
      type: 'action',
      attributes: {
        actionTypeId: '.email',
        name: 'email connector without auth',
        isMissingSecrets: false,
        config: {
          hasAuth: false,
          from: 'me@me.com',
          host: 'host',
          port: 22,
          service: null,
          secure: null,
        },
        secrets: 'asbqw4tqbef',
      },
      references: [],
    },
    {
      id: '2',
      type: 'action',
      attributes: {
        actionTypeId: '.index',
        name: 'index connector',
        isMissingSecrets: false,
        config: {
          index: 'test-index',
          refresh: false,
          executionTimeField: null,
        },
        secrets: 'asbqw4tqbef',
      },
      references: [],
    },
    {
      id: '3',
      type: 'action',
      attributes: {
        actionTypeId: '.server-log',
        name: 'server log connector',
        isMissingSecrets: false,
        config: {},
        secrets: 'asbqw4tqbef',
      },
      references: [],
    },
    {
      id: '4',
      type: 'action',
      attributes: {
        actionTypeId: '.webhook',
        name: 'webhook connector without auth',
        isMissingSecrets: false,
        config: {
          method: 'post',
          hasAuth: false,
          url: 'https://webhook',
          headers: {},
        },
        secrets: 'asbqw4tqbef',
      },
      references: [],
    },
  ];
  const connectorsWithSecrets = [
    {
      id: '1',
      type: 'action',
      attributes: {
        actionTypeId: '.email',
        name: 'email connector with auth',
        isMissingSecrets: false,
        config: {
          hasAuth: true,
          from: 'me@me.com',
          host: 'host',
          port: 22,
          service: null,
          secure: null,
        },
        secrets: 'asbqw4tqbef',
      },
      references: [],
    },
    {
      id: '2',
      type: 'action',
      attributes: {
        actionTypeId: '.resilient',
        name: 'resilient connector',
        isMissingSecrets: false,
        config: {
          apiUrl: 'https://resilient',
          orgId: 'origId',
        },
        secrets: 'asbqw4tqbef',
      },
      references: [],
    },
    {
      id: '3',
      type: 'action',
      attributes: {
        actionTypeId: '.servicenow',
        name: 'servicenow itsm connector',
        isMissingSecrets: false,
        config: {
          apiUrl: 'https://servicenow',
        },
        secrets: 'asbqw4tqbef',
      },
      references: [],
    },
    {
      id: '4',
      type: 'action',
      attributes: {
        actionTypeId: '.pagerduty',
        name: 'pagerduty connector',
        isMissingSecrets: false,
        config: {
          apiUrl: 'https://pagerduty',
        },
        secrets: 'asbqw4tqbef',
      },
      references: [],
    },
    {
      id: '5',
      type: 'action',
      attributes: {
        actionTypeId: '.jira',
        name: 'jira connector',
        isMissingSecrets: false,
        config: {
          apiUrl: 'https://jira',
          projectKey: 'foo',
        },
        secrets: 'asbqw4tqbef',
      },
      references: [],
    },
    {
      id: '6',
      type: 'action',
      attributes: {
        actionTypeId: '.teams',
        name: 'teams connector',
        isMissingSecrets: false,
        config: {},
        secrets: 'asbqw4tqbef',
      },
      references: [],
    },
    {
      id: '7',
      type: 'action',
      attributes: {
        actionTypeId: '.slack',
        name: 'slack connector',
        isMissingSecrets: false,
        config: {},
        secrets: 'asbqw4tqbef',
      },
      references: [],
    },
    {
      id: '8',
      type: 'action',
      attributes: {
        actionTypeId: '.servicenow-sir',
        name: 'servicenow sir connector',
        isMissingSecrets: false,
        config: {
          apiUrl: 'https://servicenow-sir',
        },
        secrets: 'asbqw4tqbef',
      },
      references: [],
    },
    {
      id: '8',
      type: 'action',
      attributes: {
        actionTypeId: '.webhook',
        name: 'webhook connector with auth',
        isMissingSecrets: false,
        config: {
          method: 'post',
          hasAuth: true,
          url: 'https://webhook',
          headers: {},
        },
        secrets: 'asbqw4tqbef',
      },
      references: [],
    },
  ];

  it('should not change connectors without secrets', () => {
    actionTypeRegistry.get.mockReturnValue(connectorType);
    expect(transformConnectorsForExport(connectorsWithNoSecrets, actionTypeRegistry)).toEqual(
      connectorsWithNoSecrets.map((connector) => ({
        ...connector,
        attributes: {
          ...connector.attributes,
          secrets: {},
          apiKey: null,
          uiamApiKey: null,
          hasInboundEventIdentity: false,
        },
      }))
    );
  });

  it('should remove secrets for connectors with secrets', () => {
    actionTypeRegistry.get.mockReturnValue({
      ...connectorType,
      validate: {
        config: { schema: z.object({}) },
        params: { schema: z.object({}) },
        secrets: {
          schema: z.object({}).refine(() => false, { message: 'i need secrets!' }),
        },
      },
    });
    expect(transformConnectorsForExport(connectorsWithSecrets, actionTypeRegistry)).toEqual(
      connectorsWithSecrets.map((connector) => ({
        ...connector,
        attributes: {
          ...connector.attributes,
          secrets: {},
          isMissingSecrets: true,
          apiKey: null,
          uiamApiKey: null,
          hasInboundEventIdentity: false,
        },
      }))
    );
  });

  it('clears last-saver identity fields on export', () => {
    actionTypeRegistry.get.mockReturnValue(connectorType);
    const connector = {
      id: 'inbound-1',
      type: 'action',
      attributes: {
        actionTypeId: '.inboundWebhook',
        name: 'inbound',
        isMissingSecrets: false,
        config: {},
        secrets: 'asbqw4tqbef',
        apiKey: 'encrypted-api-key',
        uiamApiKey: 'encrypted-uiam-key',
        uiamApiKeyExternal: false,
      },
      references: [],
    };

    expect(transformConnectorsForExport([connector], actionTypeRegistry)).toEqual([
      {
        ...connector,
        attributes: {
          actionTypeId: '.inboundWebhook',
          name: 'inbound',
          isMissingSecrets: false,
          config: {},
          secrets: {},
          apiKey: null,
          uiamApiKey: null,
          hasInboundEventIdentity: false,
        },
      },
    ]);
    expect(
      transformConnectorsForExport([connector], actionTypeRegistry)[0].attributes
    ).not.toHaveProperty('uiamApiKeyExternal');
  });

  it('exports connectors with unavailable spec versions as missing secrets without failing', () => {
    actionTypeRegistry.get.mockImplementation((id, version) => {
      if (version === '1.4') {
        throw new SpecVersionUnavailableError({
          reason: 'not_loaded',
          actionTypeId: id,
          specVersion: version,
        });
      }
      return connectorType;
    });

    const connectors = [
      {
        id: 'pinned-unloaded',
        type: 'action',
        attributes: {
          actionTypeId: '.catalog-connector',
          name: 'unloaded pin',
          specVersion: '1.4',
          isMissingSecrets: false,
          config: {},
          secrets: 'encrypted',
        },
        references: [],
      },
      connectorsWithNoSecrets[0],
    ];

    const exported = transformConnectorsForExport(connectors, actionTypeRegistry);

    expect(exported).toHaveLength(2);
    expect(exported[0].attributes).toMatchObject({
      actionTypeId: '.catalog-connector',
      specVersion: '1.4',
      isMissingSecrets: true,
      secrets: {},
    });
    expect(exported[1].attributes.isMissingSecrets).toBe(false);
  });

  it('exports a connector whose highest patch cannot be built as missing secrets', () => {
    actionTypeRegistry.get.mockImplementation((id, version) => {
      if (version === '1.4') {
        throw new SpecVersionUnavailableError({
          reason: 'cannot_build',
          actionTypeId: id,
          specVersion: '1.4.1',
        });
      }
      return connectorType;
    });

    const exported = transformConnectorsForExport(
      [
        {
          id: 'pinned-unbuildable',
          type: 'action',
          attributes: {
            actionTypeId: '.catalog-connector',
            name: 'unbuildable patch',
            specVersion: '1.4',
            isMissingSecrets: false,
            config: {},
            secrets: 'encrypted',
          },
          references: [],
        },
      ],
      actionTypeRegistry
    );

    expect(exported).toHaveLength(1);
    expect(exported[0].attributes).toMatchObject({
      specVersion: '1.4',
      isMissingSecrets: true,
      secrets: {},
    });
  });
});
