/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';

import { loggerMock } from '@kbn/logging-mocks';
import { ActionTypeRegistry } from '../../../../action_type_registry';
import { ActionsClient } from '../../../../actions_client/actions_client';
import { ActionExecutor, TaskRunnerFactory } from '../../../../lib';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { actionsConfigMock } from '../../../../actions_config.mock';
import { licenseStateMock } from '../../../../lib/license_state.mock';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import {
  httpServerMock,
  elasticsearchServiceMock,
  savedObjectsClientMock,
  securityServiceMock,
} from '@kbn/core/server/mocks';
import type { StoredAcl } from '@kbn/ols';
import { auditLoggerMock } from '@kbn/security-plugin/server/audit/mocks';
import { usageCountersServiceMock } from '@kbn/usage-collection-plugin/server/usage_counters/usage_counters_service.mock';
import { actionExecutorMock } from '../../../../lib/action_executor.mock';
import type { ActionsAuthorization } from '../../../../authorization/actions_authorization';
import { actionsAuthorizationMock } from '../../../../authorization/actions_authorization.mock';
import { encryptedSavedObjectsMock } from '@kbn/encrypted-saved-objects-plugin/server/mocks';
import type { SavedObject } from '@kbn/core/server';
import { connectorTokenClientMock } from '../../../../lib/connector_token_client.mock';
import { inMemoryMetricsMock } from '../../../../monitoring/in_memory_metrics.mock';
import { eventLogClientMock } from '@kbn/event-log-plugin/server/event_log_client.mock';
import { ConnectorRateLimiter } from '../../../../lib/connector_rate_limiter';
import { getConnectorType } from '../../../../fixtures';
import { createMockInMemoryConnector } from '../../mocks';
import type { AuthTypeRegistry } from '../../../../auth_types/auth_type_registry';
import { authTypeRegistryMock } from '../../../../auth_types/auth_type_registry.mock';

const defaultConnectorTypeId = '.connector-type-id';
const defaultConnectorId = 'connector-id';
const inMemoryConnectorTypeId = '.in-memory-type-id';
const inMemoryConnectorId = 'in-memory-id';

const kibanaIndices = ['.kibana'];
const unsecuredSavedObjectsClient = savedObjectsClientMock.create();
const scopedClusterClient = elasticsearchServiceMock.createScopedClusterClient();
const actionExecutor = actionExecutorMock.create();
const authorization = actionsAuthorizationMock.create();
const bulkExecutionEnqueuer = jest.fn();
const request = httpServerMock.createKibanaRequest();
const auditLogger = auditLoggerMock.create();
const mockUsageCountersSetup = usageCountersServiceMock.createSetupContract();
const mockUsageCounter = mockUsageCountersSetup.createUsageCounter('test');
const taskManager = taskManagerMock.createSetup();
const eventLogClient = eventLogClientMock.create();
const getEventLogClient = jest.fn();
const encryptedSavedObjectsClient = encryptedSavedObjectsMock.createClient();
const getAxiosInstanceWithAuth = jest.fn();
const isESOCanEncrypt = true;
const licenseState = licenseStateMock.create();
const licensing = licensingMock.createSetup();
const logger = loggerMock.create();
const connectorTokenClient = connectorTokenClientMock.create();
const inMemoryMetrics = inMemoryMetricsMock.create();

let actionsClient: ActionsClient;
let actionTypeRegistry: ActionTypeRegistry;
let authTypeRegistry: AuthTypeRegistry;
const actionTypeIdFromSavedObjectMock = (actionTypeId = defaultConnectorTypeId) => {
  return {
    attributes: {
      actionTypeId,
    },
  } as SavedObject;
};

const connectorSavedObject = {
  id: defaultConnectorId,
  type: 'action',
  attributes: {
    name: '1',
    actionTypeId: 'test',
    config: {
      bar: true,
    },
    secrets: {
      foobar: true,
    },
    isMissingSecrets: false,
  },
  references: [],
};

const inMemoryConnectors = [
  createMockInMemoryConnector({
    id: inMemoryConnectorId,
    actionTypeId: inMemoryConnectorTypeId,
    isPreconfigured: true,
    secrets: {
      foobar: true,
    },
  }),
];

describe('getAxiosInstance()', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    actionTypeRegistry = new ActionTypeRegistry({
      licensing,
      taskManager,
      taskRunnerFactory: new TaskRunnerFactory(
        new ActionExecutor({
          isESOCanEncrypt,
          connectorRateLimiter: new ConnectorRateLimiter({
            config: { email: { limit: 100, lookbackWindow: '1m' } },
          }),
        }),
        inMemoryMetrics
      ),
      actionsConfigUtils: actionsConfigMock.create(),
      licenseState,
      inMemoryConnectors,
    });
    actionTypeRegistry.register(
      getConnectorType({
        id: defaultConnectorTypeId,
        isSystemActionType: true,
        supportedFeatureIds: ['workflows'],
        globalAuthHeaders: { foo: 'bar' },
        validate: {
          config: { schema: z.object({}) },
          secrets: { schema: z.object({ foobar: z.boolean() }) },
        },
        executor: undefined,
      })
    );
    authTypeRegistry = authTypeRegistryMock.create() as unknown as AuthTypeRegistry;
    encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
      connectorSavedObject
    );
    actionsClient = new ActionsClient({
      logger,
      actionTypeRegistry,
      authTypeRegistry,
      unsecuredSavedObjectsClient,
      scopedClusterClient,
      kibanaIndices,
      inMemoryConnectors,
      actionExecutor,
      bulkExecutionEnqueuer,
      request,
      authorization: authorization as unknown as ActionsAuthorization,
      auditLogger,
      usageCounter: mockUsageCounter,
      connectorTokenClient,
      getEventLogClient,
      encryptedSavedObjectsClient,
      isESOCanEncrypt,
      getAxiosInstanceWithAuth,
    });
    getEventLogClient.mockResolvedValue(eventLogClient);
  });

  it('calls getAxiosInstanceWithAuth with the correct params', async () => {
    unsecuredSavedObjectsClient.get.mockResolvedValueOnce(actionTypeIdFromSavedObjectMock());
    await actionsClient.getAxiosInstance(defaultConnectorId);
    expect(getAxiosInstanceWithAuth).toHaveBeenCalledWith({
      connectorId: defaultConnectorId,
      connectorTypeId: defaultConnectorTypeId,
      connectorTokenClient,
      secrets: { foobar: true },
      additionalHeaders: { foo: 'bar' },
    });
  });

  describe('inMemoryConnectors', () => {
    it('calls the getAxiosInstanceWithAuth with the connector secrets for preconfigured inMemoryConnectors', async () => {
      actionTypeRegistry.register(
        getConnectorType({
          id: inMemoryConnectorTypeId,
          supportedFeatureIds: ['workflows'],
          validate: {
            config: { schema: z.object({}) },
            secrets: { schema: z.object({ foobar: z.boolean() }) },
          },
          executor: undefined,
        })
      );
      await actionsClient.getAxiosInstance(inMemoryConnectorId);
      expect(getAxiosInstanceWithAuth).toHaveBeenCalledWith({
        connectorId: inMemoryConnectorId,
        connectorTypeId: inMemoryConnectorTypeId,
        connectorTokenClient,
        secrets: { foobar: true },
      });
    });

    it('calls the getAxiosInstanceWithAuth with the connector secrets for system action inMemoryConnectors', async () => {
      actionsClient = new ActionsClient({
        logger,
        actionTypeRegistry,
        authTypeRegistry,
        unsecuredSavedObjectsClient,
        scopedClusterClient,
        kibanaIndices,
        inMemoryConnectors: [
          createMockInMemoryConnector({
            id: inMemoryConnectorId,
            actionTypeId: inMemoryConnectorTypeId,
            isSystemAction: true, // TESTING THIS
            secrets: {
              foobar: true,
            },
          }),
        ],
        actionExecutor,
        bulkExecutionEnqueuer,
        request,
        authorization: authorization as unknown as ActionsAuthorization,
        auditLogger,
        usageCounter: mockUsageCounter,
        connectorTokenClient,
        getEventLogClient,
        encryptedSavedObjectsClient,
        isESOCanEncrypt,
        getAxiosInstanceWithAuth,
      });

      actionTypeRegistry.register(
        getConnectorType({
          id: inMemoryConnectorTypeId,
          supportedFeatureIds: ['workflows'],
          validate: {
            config: { schema: z.object({}) },
            secrets: { schema: z.object({ foobar: z.boolean() }) },
          },
          executor: undefined,
        })
      );
      await actionsClient.getAxiosInstance(inMemoryConnectorId);
      expect(getAxiosInstanceWithAuth).toHaveBeenCalledWith({
        connectorId: inMemoryConnectorId,
        connectorTypeId: inMemoryConnectorTypeId,
        connectorTokenClient,
        secrets: { foobar: true },
      });
    });
  });

  describe('outbound actions off', () => {
    const dualTypeId = '.slack2';
    const message =
      'Outbound actions are turned off for this connector. Turn them on to run or test actions.';

    beforeEach(() => {
      actionTypeRegistry.register(
        getConnectorType({
          id: dualTypeId,
          supportedFeatureIds: ['workflows'],
          validate: {
            config: { schema: z.object({}) },
            secrets: { schema: z.object({ foobar: z.boolean() }) },
          },
          executor: undefined,
        })
      );
    });

    const savedDualConnector = (config: Record<string, unknown>): SavedObject => ({
      id: defaultConnectorId,
      type: 'action',
      references: [],
      attributes: { actionTypeId: dualTypeId, config },
    });

    it('refuses a saved dual connector with outbound off and reads no secrets', async () => {
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce(
        savedDualConnector({ outboundEnabled: false })
      );

      await expect(actionsClient.getAxiosInstance(defaultConnectorId)).rejects.toThrow(message);

      expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).not.toHaveBeenCalled();
      expect(getAxiosInstanceWithAuth).not.toHaveBeenCalled();
    });

    it('still checks authorization first', async () => {
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce(
        savedDualConnector({ outboundEnabled: false })
      );
      authorization.ensureAuthorized.mockRejectedValue(new Error('Unauthorized to execute'));

      await expect(actionsClient.getAxiosInstance(defaultConnectorId)).rejects.toThrow(
        'Unauthorized to execute'
      );
    });

    const decryptedDualConnectorOff = {
      ...connectorSavedObject,
      attributes: {
        ...connectorSavedObject.attributes,
        actionTypeId: dualTypeId,
        config: { outboundEnabled: false },
      },
    };

    it('refuses when outbound was turned off between the two reads', async () => {
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockReset();
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        decryptedDualConnectorOff
      );
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce(savedDualConnector({}));

      await expect(actionsClient.getAxiosInstance(defaultConnectorId)).rejects.toThrow(message);

      expect(getAxiosInstanceWithAuth).not.toHaveBeenCalled();
    });

    it('checks the type of the decrypted connector when it changed between the two reads', async () => {
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockReset();
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        decryptedDualConnectorOff
      );
      // The first read saw a connector that is not dual.
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce(actionTypeIdFromSavedObjectMock());

      await expect(actionsClient.getAxiosInstance(defaultConnectorId)).rejects.toThrow(message);

      expect(getAxiosInstanceWithAuth).not.toHaveBeenCalled();
    });

    it('gives an instance for a dual connector that has no config key', async () => {
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockReset();
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        connectorSavedObject
      );
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce(savedDualConnector({}));

      await actionsClient.getAxiosInstance(defaultConnectorId);

      expect(getAxiosInstanceWithAuth).toHaveBeenCalled();
    });
  });

  describe('authorization', () => {
    it('ensures user is authorised to get an axios instance for execution', async () => {
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce(actionTypeIdFromSavedObjectMock());
      await actionsClient.getAxiosInstance(defaultConnectorId);
      expect(authorization.ensureAuthorized).toHaveBeenCalledWith({
        actionTypeId: defaultConnectorTypeId,
        operation: 'execute',
        additionalPrivileges: [],
      });
    });

    it('throws when user is not authorised to get an axios instance for execution', async () => {
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce(actionTypeIdFromSavedObjectMock());
      authorization.ensureAuthorized.mockRejectedValue(
        new Error(`Unauthorized to execute all actions`)
      );

      await expect(
        actionsClient.getAxiosInstance(defaultConnectorId)
      ).rejects.toMatchInlineSnapshot(`[Error: Unauthorized to execute all actions]`);

      expect(authorization.ensureAuthorized).toHaveBeenCalledWith({
        actionTypeId: defaultConnectorTypeId,
        operation: 'execute',
        additionalPrivileges: [],
      });
    });

    it('ensures that system actions privileges are being authorized correctly', async () => {
      const newActionTypeId = '.foobar';
      actionTypeRegistry.register(
        getConnectorType({
          id: newActionTypeId,
          supportedFeatureIds: ['workflows'],
          getKibanaPrivileges: () => ['test/other'],
          isSystemActionType: true,
          validate: {
            config: { schema: z.object({}) },
            secrets: { schema: z.object({ foobar: z.boolean() }) },
          },
          executor: undefined,
        })
      );
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce(
        actionTypeIdFromSavedObjectMock(newActionTypeId)
      );

      await actionsClient.getAxiosInstance(defaultConnectorId);

      expect(authorization.ensureAuthorized).toHaveBeenCalledWith({
        actionTypeId: newActionTypeId,
        operation: 'execute',
        additionalPrivileges: ['test/other'],
      });
    });
  });

  describe('validation', () => {
    it('fails validation if secrets schema does not match saved values', async () => {
      const newActionTypeId = '.validate-secrets';
      actionTypeRegistry.register(
        getConnectorType({
          id: newActionTypeId,
          supportedFeatureIds: ['workflows'],
          validate: {
            config: { schema: z.object({}) },
            secrets: { schema: z.object({ foobar: z.string() }) },
          },
          executor: undefined,
        })
      );

      unsecuredSavedObjectsClient.get.mockResolvedValueOnce(
        actionTypeIdFromSavedObjectMock(newActionTypeId)
      );
      await expect(actionsClient.getAxiosInstance(defaultConnectorId)).rejects
        .toMatchInlineSnapshot(`
        [Error: error validating connector type secrets: ✖ Invalid input: expected string, received boolean
          → at foobar]
      `);
    });

    it('fails validation if the connector is not exclusive to workflows', async () => {
      const newActionTypeId = '.validate-secrets';
      actionTypeRegistry.register(
        getConnectorType({
          id: newActionTypeId,
          validate: {
            config: { schema: z.object({}) },
            secrets: { schema: z.object({ foobar: z.string() }) },
            params: { schema: z.object({}) },
          },
        })
      );

      unsecuredSavedObjectsClient.get.mockResolvedValueOnce(
        actionTypeIdFromSavedObjectMock(newActionTypeId)
      );
      await expect(
        actionsClient.getAxiosInstance(defaultConnectorId)
      ).rejects.toMatchInlineSnapshot(
        `[Error: Unable to get axios instance for .validate-secrets. This function is exclusive for workflows-only connectors.]`
      );
    });
  });

  describe('object-level security', () => {
    const acl: StoredAcl = {
      version: [1],
      owner: { type: ['user'], id: ['u_owner'] },
      general: { access: ['edit'] },
      entries: [],
    };
    const restrictedConnector: SavedObject & { acl: StoredAcl } = {
      id: defaultConnectorId,
      type: 'action',
      references: [],
      attributes: { actionTypeId: defaultConnectorTypeId, name: '1', config: {} },
      acl,
    };
    const securityService = securityServiceMock.createStart();
    const scopedOls = securityServiceMock.createScopedOls();
    const ols = securityServiceMock.createOls();

    beforeEach(() => {
      ols.asScoped.mockReturnValue(scopedOls);
      securityService.authz.ols = ols;
      actionsClient = new ActionsClient({
        logger,
        actionTypeRegistry,
        authTypeRegistry,
        unsecuredSavedObjectsClient,
        scopedClusterClient,
        kibanaIndices,
        inMemoryConnectors,
        actionExecutor,
        bulkExecutionEnqueuer,
        request,
        authorization: authorization as unknown as ActionsAuthorization,
        auditLogger,
        usageCounter: mockUsageCounter,
        connectorTokenClient,
        getEventLogClient,
        encryptedSavedObjectsClient,
        isESOCanEncrypt,
        getAxiosInstanceWithAuth,
        securityService,
      });
    });

    afterEach(() => {
      securityService.authz.ols = null;
    });

    it('decides execute with the stored ACL after the feature privilege check', async () => {
      const callOrder: string[] = [];
      authorization.ensureAuthorized.mockImplementation(async () => {
        callOrder.push('privilege');
      });
      scopedOls.authorizeObjectAccess.mockImplementation(async () => {
        callOrder.push('ols');
        return new Map([[defaultConnectorId, { status: 'allowed' as const }]]);
      });
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce(restrictedConnector);

      await actionsClient.getAxiosInstance(defaultConnectorId);

      expect(callOrder).toEqual(['privilege', 'ols']);
      expect(scopedOls.authorizeObjectAccess).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'action',
          operation: 'execute',
          objects: [{ id: defaultConnectorId, acl, name: '1' }],
        })
      );
      expect(getAxiosInstanceWithAuth).toHaveBeenCalled();
    });

    it('decrypts nothing when the caller cannot execute the connector', async () => {
      scopedOls.authorizeObjectAccess.mockResolvedValue(
        new Map([[defaultConnectorId, { status: 'forbidden' as const, operation: 'execute' }]])
      );
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce(restrictedConnector);

      await expect(actionsClient.getAxiosInstance(defaultConnectorId)).rejects.toMatchObject({
        output: { statusCode: 403 },
      });

      expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).not.toHaveBeenCalled();
      expect(getAxiosInstanceWithAuth).not.toHaveBeenCalled();
    });

    it('reports a hidden connector as missing and decrypts nothing', async () => {
      scopedOls.authorizeObjectAccess.mockResolvedValue(
        new Map([[defaultConnectorId, { status: 'not_found' as const }]])
      );
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce(restrictedConnector);

      await expect(actionsClient.getAxiosInstance(defaultConnectorId)).rejects.toMatchObject({
        output: { statusCode: 404 },
      });

      expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).not.toHaveBeenCalled();
    });

    it('makes no OLS call for a preconfigured connector', async () => {
      actionTypeRegistry.register(
        getConnectorType({
          id: inMemoryConnectorTypeId,
          supportedFeatureIds: ['workflows'],
          validate: {
            config: { schema: z.object({}) },
            secrets: { schema: z.object({ foobar: z.boolean() }) },
          },
          executor: undefined,
        })
      );

      await actionsClient.getAxiosInstance(inMemoryConnectorId);

      expect(ols.asScoped).not.toHaveBeenCalled();
      expect(getAxiosInstanceWithAuth).toHaveBeenCalled();
    });

    it('makes no OLS call while object-level security is disabled', async () => {
      securityService.authz.ols = null;
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce(restrictedConnector);

      await actionsClient.getAxiosInstance(defaultConnectorId);

      expect(ols.asScoped).not.toHaveBeenCalled();
      expect(getAxiosInstanceWithAuth).toHaveBeenCalled();
    });
  });
});
