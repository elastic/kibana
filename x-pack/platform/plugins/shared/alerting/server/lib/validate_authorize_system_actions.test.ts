/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ActionsAuthorization, ActionsClient } from '@kbn/actions-plugin/server';
import { createMockConnector } from '@kbn/actions-plugin/server/application/connector/mocks';
import { actionsAuthorizationMock, actionsClientMock } from '@kbn/actions-plugin/server/mocks';
import Boom from '@hapi/boom';
import { schema } from '@kbn/config-schema';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import { ConnectorAdapterRegistry } from '../connector_adapters/connector_adapter_registry';
import type { ConnectorAdapter } from '../connector_adapters/types';
import type { NormalizedSystemAction } from '../rules_client';
import type { RuleSystemAction } from '../types';
import { validateAndAuthorizeSystemActions } from './validate_authorize_system_actions';

describe('validateAndAuthorizeSystemActions', () => {
  const connectorAdapter: ConnectorAdapter = {
    connectorTypeId: '.test',
    ruleActionParamsSchema: schema.object({ foo: schema.string() }),
    buildActionParams: jest.fn(),
  };

  const request = httpServerMock.createKibanaRequest();

  let registry: ConnectorAdapterRegistry;
  let actionsClient: jest.Mocked<ActionsClient>;
  let actionsAuthorization: jest.Mocked<ActionsAuthorization>;

  beforeEach(() => {
    registry = new ConnectorAdapterRegistry();
    actionsClient = actionsClientMock.create();
    actionsAuthorization = actionsAuthorizationMock.create();

    actionsClient.getBulk.mockResolvedValue([
      createMockConnector({
        id: 'system_action-id',
        actionTypeId: '.test',
        name: 'system action connector',
        isSystemAction: true,
      }),
    ]);
  });

  it('should not validate with empty system actions', async () => {
    const res = await validateAndAuthorizeSystemActions({
      connectorAdapterRegistry: registry,
      systemActions: [],
      actionsClient,
      actionsAuthorization,
      rule: { consumer: 'stackAlerts', producer: 'alerts' },
      request,
    });

    expect(res).toBe(undefined);
    expect(actionsClient.getBulk).not.toHaveBeenCalled();
    expect(actionsClient.isSystemAction).not.toHaveBeenCalled();
  });

  it('should throw an error if the action is not a system action even if it is declared as one', async () => {
    const systemActions: RuleSystemAction[] = [
      {
        id: 'not-exist',
        uuid: '123',
        params: { foo: 'test' },
        actionTypeId: '.test',
      },
    ];

    registry.register(connectorAdapter);

    actionsClient.isSystemAction.mockReturnValue(false);
    actionsClient.getBulk.mockResolvedValue([
      createMockConnector({
        id: 'not-exist',
        actionTypeId: '.test',
        name: 'not system action',
        isSystemAction: false,
      }),
    ]);
    actionsClient.listTypes.mockResolvedValue([
      {
        id: '.test',
        name: 'Test',
        enabled: true,
        enabledInConfig: true,
        enabledInLicense: true,
        minimumLicenseRequired: 'basic' as const,
        supportedFeatureIds: ['alerting'],
        isSystemActionType: true,
        isDeprecated: false,
        allowMultipleSystemActions: false,
        source: 'stack',
        isTestable: false,
      },
    ]);

    await expect(() =>
      validateAndAuthorizeSystemActions({
        connectorAdapterRegistry: registry,
        systemActions,
        actionsClient,
        actionsAuthorization,
        rule: { consumer: 'stackAlerts', producer: 'alerts' },
        request,
      })
    ).rejects.toThrowErrorMatchingInlineSnapshot(`"Action not-exist is not a system action"`);
  });

  it('should throw an error if the action is system action but is not returned from the actions client (getBulk)', async () => {
    const systemActions: RuleSystemAction[] = [
      {
        id: 'not-exist',
        uuid: '123',
        params: { foo: 'test' },
        actionTypeId: '.test',
      },
    ];

    registry.register(connectorAdapter);

    actionsClient.isSystemAction.mockReturnValue(true);
    actionsClient.getBulk.mockResolvedValue([]); // Override beforeEach mock - action not found
    actionsClient.listTypes.mockResolvedValue([
      {
        id: '.test',
        name: 'Test',
        enabled: true,
        enabledInConfig: true,
        enabledInLicense: true,
        minimumLicenseRequired: 'basic' as const,
        supportedFeatureIds: ['alerting'],
        isSystemActionType: true,
        isDeprecated: false,
        allowMultipleSystemActions: false,
        source: 'stack',
        isTestable: false,
      },
    ]);

    await expect(() =>
      validateAndAuthorizeSystemActions({
        connectorAdapterRegistry: registry,
        systemActions,
        actionsClient,
        actionsAuthorization,
        rule: { consumer: 'stackAlerts', producer: 'alerts' },
        request,
      })
    ).rejects.toThrowErrorMatchingInlineSnapshot(`"Action not-exist is not a system action"`);
  });

  it('should throw an error if the params are not valid', async () => {
    const systemActions: RuleSystemAction[] = [
      {
        id: 'system_action-id',
        uuid: '123',
        params: { 'not-exist': 'test' },
        actionTypeId: '.test',
      },
    ];

    registry.register(connectorAdapter);

    actionsClient.isSystemAction.mockReturnValue(true);
    actionsClient.listTypes.mockResolvedValue([
      {
        id: '.test',
        name: 'Test',
        enabled: true,
        enabledInConfig: true,
        enabledInLicense: true,
        minimumLicenseRequired: 'basic' as const,
        supportedFeatureIds: ['alerting'],
        isSystemActionType: true,
        isDeprecated: false,
        allowMultipleSystemActions: false,
        source: 'stack',
        isTestable: false,
      },
    ]);

    await expect(() =>
      validateAndAuthorizeSystemActions({
        connectorAdapterRegistry: registry,
        systemActions,
        actionsClient,
        actionsAuthorization,
        rule: { consumer: 'stackAlerts', producer: 'alerts' },
        request,
      })
    ).rejects.toThrowErrorMatchingInlineSnapshot(
      `"Invalid system action params. System action type: .test - [foo]: expected value of type [string] but got [undefined]"`
    );
  });

  it('should throw an error if the same system action is being used', async () => {
    const systemActions: RuleSystemAction[] = [
      {
        id: 'system_action-id',
        uuid: '123',
        params: { foo: 'test' },
        actionTypeId: '.test',
      },
      {
        id: 'system_action-id',
        uuid: '123',
        params: { foo: 'test' },
        actionTypeId: '.test',
      },
    ];

    registry.register(connectorAdapter);

    actionsClient.isSystemAction.mockReturnValue(true);
    actionsClient.listTypes.mockResolvedValue([
      {
        id: '.test',
        name: 'Test',
        enabled: true,
        enabledInConfig: true,
        enabledInLicense: true,
        minimumLicenseRequired: 'basic' as const,
        supportedFeatureIds: ['alerting'],
        isSystemActionType: true,
        isDeprecated: false,
        allowMultipleSystemActions: false,
        source: 'stack',
        isTestable: false,
      },
    ]);

    await expect(() =>
      validateAndAuthorizeSystemActions({
        connectorAdapterRegistry: registry,
        systemActions,
        actionsClient,
        actionsAuthorization,
        rule: { consumer: 'stackAlerts', producer: 'alerts' },
        request,
      })
    ).rejects.toThrowErrorMatchingInlineSnapshot(
      `"Cannot use action system_action-id more than once for this rule"`
    );
  });

  it('should allow multiple instances of the same system action if allowMultipleSystemActions is true', async () => {
    const systemActions: RuleSystemAction[] = [
      {
        id: 'system_action-id',
        uuid: '123',
        params: { foo: 'test' },
        actionTypeId: '.test',
      },
      {
        id: 'system_action-id',
        uuid: '456',
        params: { foo: 'test-2' },
        actionTypeId: '.test',
      },
    ];

    registry.register(connectorAdapter);

    actionsClient.isSystemAction.mockReturnValue(true);
    actionsClient.listTypes.mockResolvedValue([
      {
        id: '.test',
        name: 'Test',
        enabled: true,
        enabledInConfig: true,
        enabledInLicense: true,
        minimumLicenseRequired: 'basic' as const,
        supportedFeatureIds: ['alerting'],
        isSystemActionType: true,
        isDeprecated: false,
        allowMultipleSystemActions: true,
        source: 'stack',
        isTestable: false,
      },
    ]);

    const res = await validateAndAuthorizeSystemActions({
      connectorAdapterRegistry: registry,
      systemActions,
      actionsClient,
      actionsAuthorization,
      rule: { consumer: 'stackAlerts', producer: 'alerts' },
      request,
    });

    expect(res).toBe(undefined);
    expect(actionsAuthorization.ensureAuthorized).toHaveBeenCalledWith({
      operation: 'execute',
      additionalPrivileges: [],
    });
  });

  it('should call getBulk correctly', async () => {
    const systemActions: Array<RuleSystemAction | NormalizedSystemAction> = [
      {
        id: 'system_action-id',
        uuid: '123',
        params: { foo: 'test' },
      },
      {
        id: 'system_action-id-2',
        uuid: '123',
        params: { foo: 'test' },
        actionTypeId: '.test',
      },
    ];

    actionsClient.getBulk.mockResolvedValue([
      createMockConnector({
        id: 'system_action-id',
        actionTypeId: '.test',
        name: 'system action connector',
        isSystemAction: true,
      }),
      createMockConnector({
        id: 'system_action-id-2',
        actionTypeId: '.test',
        name: 'system action connector 2',
        isSystemAction: true,
      }),
    ]);

    registry.register(connectorAdapter);

    actionsClient.isSystemAction.mockReturnValue(true);
    actionsClient.listTypes.mockResolvedValue([
      {
        id: '.test',
        name: 'Test',
        enabled: true,
        enabledInConfig: true,
        enabledInLicense: true,
        minimumLicenseRequired: 'basic' as const,
        supportedFeatureIds: ['alerting'],
        isSystemActionType: true,
        isDeprecated: false,
        allowMultipleSystemActions: false,
        source: 'stack',
        isTestable: false,
      },
    ]);

    const res = await validateAndAuthorizeSystemActions({
      connectorAdapterRegistry: registry,
      systemActions,
      actionsClient,
      actionsAuthorization,
      rule: { consumer: 'stackAlerts', producer: 'alerts' },
      request,
    });

    expect(res).toBe(undefined);

    expect(actionsClient.getBulk).toHaveBeenCalledWith({
      ids: ['system_action-id', 'system_action-id-2'],
      throwIfSystemAction: false,
    });

    expect(actionsAuthorization.ensureAuthorized).toHaveBeenCalledWith({
      operation: 'execute',
      additionalPrivileges: [],
    });
  });

  it('should call ensureAuthorized correctly', async () => {
    const systemActions: Array<RuleSystemAction | NormalizedSystemAction> = [
      {
        id: 'system_action-id',
        uuid: '123',
        params: { foo: 'test' },
      },
      {
        id: 'system_action-id-2',
        uuid: '123',
        params: { foo: 'test' },
        actionTypeId: '.test-2',
      },
    ];

    actionsClient.getBulk.mockResolvedValue([
      createMockConnector({
        id: 'system_action-id',
        actionTypeId: '.test',
        name: 'system action connector',
        isSystemAction: true,
      }),
      createMockConnector({
        id: 'system_action-id-2',
        actionTypeId: '.test-2',
        name: 'system action connector 2',
        isSystemAction: true,
      }),
    ]);

    registry.register(connectorAdapter);
    registry.register({
      ...connectorAdapter,
      connectorTypeId: '.test-2',
      getKibanaPrivileges: (args) => [`my-priv-2:${args.consumer}`],
    });

    actionsClient.isSystemAction.mockReturnValue(true);
    actionsClient.listTypes.mockResolvedValue([
      {
        id: '.test',
        name: 'Test',
        enabled: true,
        enabledInConfig: true,
        enabledInLicense: true,
        minimumLicenseRequired: 'basic' as const,
        supportedFeatureIds: ['alerting'],
        isSystemActionType: true,
        isDeprecated: false,
        allowMultipleSystemActions: false,
        source: 'stack',
        isTestable: false,
      },
      {
        id: '.test-2',
        name: 'Test 2',
        enabled: true,
        enabledInConfig: true,
        enabledInLicense: true,
        minimumLicenseRequired: 'basic' as const,
        supportedFeatureIds: ['alerting'],
        isSystemActionType: true,
        isDeprecated: false,
        allowMultipleSystemActions: false,
        source: 'stack',
        isTestable: false,
      },
    ]);

    await validateAndAuthorizeSystemActions({
      connectorAdapterRegistry: registry,
      systemActions,
      actionsClient,
      actionsAuthorization,
      rule: { consumer: 'stackAlerts', producer: 'alerts' },
      request,
    });

    expect(actionsAuthorization.ensureAuthorized).toHaveBeenCalledWith({
      operation: 'execute',
      additionalPrivileges: ['my-priv-2:stackAlerts'],
    });
  });
  describe('validateRuleActionParams', () => {
    const systemActions: RuleSystemAction[] = [
      { id: 'system_action-id', uuid: '123', params: { foo: 'test' }, actionTypeId: '.test' },
    ];

    beforeEach(() => {
      actionsClient.isSystemAction.mockReturnValue(true);
      actionsClient.listTypes.mockResolvedValue([]);
    });

    it('calls the adapter validator with the params and request after authorizing', async () => {
      const validateRuleActionParams = jest.fn().mockResolvedValue(undefined);
      registry.register({ ...connectorAdapter, validateRuleActionParams });

      await validateAndAuthorizeSystemActions({
        connectorAdapterRegistry: registry,
        systemActions,
        actionsClient,
        actionsAuthorization,
        rule: { consumer: 'stackAlerts', producer: 'alerts' },
        request,
      });

      expect(validateRuleActionParams).toHaveBeenCalledWith({ params: { foo: 'test' }, request });
      expect(actionsAuthorization.ensureAuthorized.mock.invocationCallOrder[0]).toBeLessThan(
        validateRuleActionParams.mock.invocationCallOrder[0]
      );
    });

    it('rejects the save with a bad request when the adapter validator throws', async () => {
      registry.register({
        ...connectorAdapter,
        validateRuleActionParams: jest
          .fn()
          .mockRejectedValue(Boom.badRequest('referenced object is missing')),
      });

      await expect(
        validateAndAuthorizeSystemActions({
          connectorAdapterRegistry: registry,
          systemActions,
          actionsClient,
          actionsAuthorization,
          rule: { consumer: 'stackAlerts', producer: 'alerts' },
          request,
        })
      ).rejects.toMatchObject({
        message:
          'Invalid system action params. System action type: .test - referenced object is missing',
        output: { statusCode: 400 },
      });
    });

    it.each([
      ['an authorization error', Boom.forbidden('Unauthorized to get template')],
      ['an unexpected error', new Error('Request timed out')],
    ])('passes %s from the adapter validator through unchanged', async (_, error) => {
      registry.register({
        ...connectorAdapter,
        validateRuleActionParams: jest.fn().mockRejectedValue(error),
      });

      await expect(
        validateAndAuthorizeSystemActions({
          connectorAdapterRegistry: registry,
          systemActions,
          actionsClient,
          actionsAuthorization,
          rule: { consumer: 'stackAlerts', producer: 'alerts' },
          request,
        })
      ).rejects.toBe(error);
    });

    it('does not run the adapter validator when authorization fails', async () => {
      const validateRuleActionParams = jest.fn();
      registry.register({ ...connectorAdapter, validateRuleActionParams });
      actionsAuthorization.ensureAuthorized.mockRejectedValue(new Error('Unauthorized'));

      await expect(
        validateAndAuthorizeSystemActions({
          connectorAdapterRegistry: registry,
          systemActions,
          actionsClient,
          actionsAuthorization,
          rule: { consumer: 'stackAlerts', producer: 'alerts' },
          request,
        })
      ).rejects.toThrow('Unauthorized');
      expect(validateRuleActionParams).not.toHaveBeenCalled();
    });
  });
});
