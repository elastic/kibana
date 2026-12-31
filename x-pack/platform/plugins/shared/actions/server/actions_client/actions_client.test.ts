/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import moment from 'moment';
import { ByteSizeValue } from '@kbn/config-schema';
import type { MockedLogger } from '@kbn/logging-mocks';
import { loggerMock } from '@kbn/logging-mocks';
import {
  DEFAULT_MICROSOFT_EXCHANGE_URL,
  DEFAULT_MICROSOFT_GRAPH_API_SCOPE,
  DEFAULT_MICROSOFT_GRAPH_API_URL,
} from '../../common';
import type { ActionTypeRegistryOpts } from '../action_type_registry';
import { ActionTypeRegistry } from '../action_type_registry';
import { ActionsClient } from './actions_client';
import type { AclObjectDecision } from '@kbn/ols';
import type { ActionType, InMemoryConnector } from '../types';
import type { ILicenseState } from '../lib';
import { ActionExecutor, TaskRunnerFactory, asHttpRequestExecutionSource } from '../lib';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { actionsConfigMock } from '../actions_config.mock';
import { getActionsConfigurationUtilities } from '../actions_config';
import { defaultInboundEventsLimitConfigs } from '../config';
import { licenseStateMock } from '../lib/license_state.mock';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import {
  httpServerMock,
  loggingSystemMock,
  elasticsearchServiceMock,
  savedObjectsClientMock,
} from '@kbn/core/server/mocks';
import { auditLoggerMock } from '@kbn/security-plugin/server/audit/mocks';
import { usageCountersServiceMock } from '@kbn/usage-collection-plugin/server/usage_counters/usage_counters_service.mock';
import { actionExecutorMock } from '../lib/action_executor.mock';
import { v4 as uuidv4 } from 'uuid';
import type { ActionsAuthorization } from '../authorization/actions_authorization';
import { actionsAuthorizationMock } from '../authorization/actions_authorization.mock';
import { ConnectorTokenClient } from '../lib/connector_token_client';
import { encryptedSavedObjectsMock } from '@kbn/encrypted-saved-objects-plugin/server/mocks';
import type { SavedObject } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { connectorTokenClientMock } from '../lib/connector_token_client.mock';
import { inMemoryMetricsMock } from '../monitoring/in_memory_metrics.mock';
import { getOAuthJwtAccessToken } from '../lib/get_oauth_jwt_access_token';
import { getOAuthClientCredentialsAccessToken } from '../lib/get_oauth_client_credentials_access_token';
import type { OAuthParams } from '../routes/get_oauth_access_token';
import { eventLogClientMock } from '@kbn/event-log-plugin/server/event_log_client.mock';
import { fromKueryExpression, nodeBuilder } from '@kbn/es-query';
import type { GetGlobalExecutionKPIParams, GetGlobalExecutionLogParams } from '../../common';
import type { estypes } from '@elastic/elasticsearch';
import { ConnectorRateLimiter } from '../lib/connector_rate_limiter';
import { getConnectorType } from '../fixtures';
import { createMockInMemoryConnector } from '../application/connector/mocks';
import { authTypeRegistryMock } from '../auth_types/auth_type_registry.mock';
import type { AuthTypeRegistry } from '../auth_types/auth_type_registry';
import { securityServiceMock } from '@kbn/core/server/mocks';
import { encodeApiKey } from '../inbound/event_identity/encode_api_key';

jest.mock('@kbn/core-saved-objects-utils-server', () => {
  const actual = jest.requireActual('@kbn/core-saved-objects-utils-server');
  return {
    ...actual,
    SavedObjectsUtils: {
      generateId: () => 'mock-saved-object-id',
    },
  };
});

jest.mock('../lib/get_oauth_jwt_access_token', () => ({
  getOAuthJwtAccessToken: jest.fn(),
}));
jest.mock('../lib/get_oauth_client_credentials_access_token', () => ({
  getOAuthClientCredentialsAccessToken: jest.fn(),
}));

jest.mock('uuid', () => ({
  v4: () => 'uuidv4',
}));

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
const mockTaskManager = taskManagerMock.createSetup();
const configurationUtilities = actionsConfigMock.create();
const eventLogClient = eventLogClientMock.create();
const getEventLogClient = jest.fn();
const preSaveHook = jest.fn();
const postSaveHook = jest.fn();
const postDeleteHook = jest.fn();
const encryptedSavedObjectsClient = encryptedSavedObjectsMock.createClient();
const getAxiosInstanceWithAuth = jest.fn();
const isESOCanEncrypt = true;

let actionsClient: ActionsClient;
let mockedLicenseState: jest.Mocked<ILicenseState>;
let actionTypeRegistry: ActionTypeRegistry;
let actionTypeRegistryParams: ActionTypeRegistryOpts;
let authTypeRegistry: AuthTypeRegistry;
const connectorTokenClient = connectorTokenClientMock.create();
const inMemoryMetrics = inMemoryMetricsMock.create();
const securityService = securityServiceMock.createStart();

const actionTypeIdFromSavedObjectMock = (actionTypeId = 'my-connector-type') => {
  return {
    attributes: {
      actionTypeId,
    },
  } as SavedObject;
};

let logger: MockedLogger;

beforeEach(() => {
  jest.resetAllMocks();
  authorization.getFindAuthorizationFilter.mockResolvedValue({
    filter: fromKueryExpression('*'),
  });
  logger = loggerMock.create();
  mockedLicenseState = licenseStateMock.create();
  actionTypeRegistryParams = {
    licensing: licensingMock.createSetup(),
    taskManager: mockTaskManager,
    taskRunnerFactory: new TaskRunnerFactory(
      new ActionExecutor({
        isESOCanEncrypt: true,
        connectorRateLimiter: new ConnectorRateLimiter({
          config: { email: { limit: 100, lookbackWindow: '1m' } },
        }),
      }),
      inMemoryMetrics
    ),
    actionsConfigUtils: actionsConfigMock.create(),
    licenseState: mockedLicenseState,
    inMemoryConnectors: [],
  };
  actionTypeRegistry = new ActionTypeRegistry(actionTypeRegistryParams);
  authTypeRegistry = authTypeRegistryMock.create() as unknown as AuthTypeRegistry;
  actionsClient = new ActionsClient({
    logger,
    actionTypeRegistry,
    authTypeRegistry,
    unsecuredSavedObjectsClient,
    scopedClusterClient,
    kibanaIndices,
    inMemoryConnectors: [],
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
  (getOAuthJwtAccessToken as jest.Mock).mockResolvedValue(`Bearer jwttokentokentoken`);
  (getOAuthClientCredentialsAccessToken as jest.Mock).mockResolvedValue(
    `Bearer clienttokentokentoken`
  );
  getEventLogClient.mockResolvedValue(eventLogClient);
});

describe('create()', () => {
  describe('authorization', () => {
    test('ensures user is authorised to create this type of action', async () => {
      const savedObjectCreateResult = {
        id: '1',
        type: 'action',
        attributes: {
          name: 'my name',
          actionTypeId: 'my-connector-type',
          isMissingSecrets: false,
          config: {},
        },
        references: [],
      };
      actionTypeRegistry.register(getConnectorType());
      unsecuredSavedObjectsClient.create.mockResolvedValueOnce(savedObjectCreateResult);

      await actionsClient.create({
        action: {
          name: 'my name',
          actionTypeId: 'my-connector-type',
          config: {},
          secrets: {},
        },
      });

      expect(authorization.ensureAuthorized).toHaveBeenCalledWith({
        operation: 'create',
        actionTypeId: 'my-connector-type',
      });
    });

    test('throws when user is not authorised to create this type of action', async () => {
      const savedObjectCreateResult = {
        id: '1',
        type: 'action',
        attributes: {
          name: 'my name',
          actionTypeId: 'my-connector-type',
          isMissingSecrets: false,
          config: {},
        },
        references: [],
      };
      actionTypeRegistry.register(getConnectorType());
      unsecuredSavedObjectsClient.create.mockResolvedValueOnce(savedObjectCreateResult);

      authorization.ensureAuthorized.mockRejectedValue(
        new Error(`Unauthorized to create a "my-connector-type" action`)
      );

      await expect(
        actionsClient.create({
          action: {
            name: 'my name',
            actionTypeId: 'my-connector-type',
            config: {},
            secrets: {},
          },
        })
      ).rejects.toMatchInlineSnapshot(
        `[Error: Unauthorized to create a "my-connector-type" action]`
      );

      expect(authorization.ensureAuthorized).toHaveBeenCalledWith({
        operation: 'create',
        actionTypeId: 'my-connector-type',
      });
    });
  });

  describe('auditLogger', () => {
    test('logs audit event when creating a connector', async () => {
      const savedObjectCreateResult = {
        id: '1',
        type: 'action',
        attributes: {
          name: 'my name',
          actionTypeId: 'my-connector-type',
          isMissingSecrets: false,
          config: {},
        },
        references: [],
      };
      actionTypeRegistry.register(
        getConnectorType({
          id: savedObjectCreateResult.attributes.actionTypeId,
        })
      );
      unsecuredSavedObjectsClient.create.mockResolvedValueOnce(savedObjectCreateResult);

      await actionsClient.create({
        action: {
          ...savedObjectCreateResult.attributes,
          secrets: {},
        },
      });

      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({
            action: 'connector_create',
            outcome: 'unknown',
          }),
          kibana: { saved_object: { id: 'mock-saved-object-id', type: 'action' } },
        })
      );
    });

    test('logs audit event when not authorised to create a connector', async () => {
      const savedObjectCreateResult = {
        id: '1',
        type: 'action',
        attributes: {
          name: 'my name',
          actionTypeId: 'my-connector-type',
          isMissingSecrets: false,
          config: {},
        },
        references: [],
      };
      actionTypeRegistry.register(
        getConnectorType({
          id: savedObjectCreateResult.attributes.actionTypeId,
        })
      );
      unsecuredSavedObjectsClient.create.mockResolvedValueOnce(savedObjectCreateResult);

      authorization.ensureAuthorized.mockRejectedValue(new Error('Unauthorized'));

      await expect(
        async () =>
          await actionsClient.create({
            action: {
              ...savedObjectCreateResult.attributes,
              secrets: {},
            },
          })
      ).rejects.toThrow();
      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({
            action: 'connector_create',
            outcome: 'failure',
          }),
          kibana: {
            saved_object: {
              id: 'mock-saved-object-id',
              type: 'action',
            },
          },
          error: {
            code: 'Error',
            message: 'Unauthorized',
          },
        })
      );
    });
  });

  test('creates an action with all given properties', async () => {
    const savedObjectCreateResult = {
      id: '1',
      type: 'type',
      attributes: {
        name: 'my name',
        actionTypeId: 'my-connector-type',
        isMissingSecrets: false,
        config: {},
      },
      references: [],
    };
    actionTypeRegistry.register(
      getConnectorType({
        preSaveHook,
        postSaveHook,
      })
    );
    unsecuredSavedObjectsClient.create.mockResolvedValueOnce(savedObjectCreateResult);
    const result = await actionsClient.create({
      action: {
        name: 'my name',
        actionTypeId: 'my-connector-type',
        config: {},
        secrets: {},
      },
    });
    expect(result).toContainConnector({
      id: '1',
      name: 'my name',
      actionTypeId: 'my-connector-type',
      isMissingSecrets: false,
      config: {},
    });
    expect(unsecuredSavedObjectsClient.create).toHaveBeenCalledTimes(1);
    expect(unsecuredSavedObjectsClient.create.mock.calls[0]).toMatchInlineSnapshot(`
      Array [
        "action",
        Object {
          "actionTypeId": "my-connector-type",
          "config": Object {},
          "hasInboundEventIdentity": false,
          "isMissingSecrets": false,
          "name": "my name",
          "secrets": Object {},
        },
        Object {
          "id": "mock-saved-object-id",
        },
      ]
    `);
    expect(preSaveHook).toHaveBeenCalledTimes(1);
    expect(postSaveHook).toHaveBeenCalledTimes(1);
  });

  test('validates config', async () => {
    actionTypeRegistry.register(
      getConnectorType({
        validate: {
          secrets: { schema: z.object({}) },
          params: { schema: z.object({}) },
          config: {
            schema: z.object({
              param1: z.string(),
            }),
          },
        },
      })
    );
    await expect(
      actionsClient.create({
        action: {
          name: 'my name',
          actionTypeId: 'my-connector-type',
          config: {},
          secrets: {},
        },
      })
    ).rejects.toThrowErrorMatchingInlineSnapshot(`
      "error validating connector type config: ✖ Invalid input: expected string, received undefined
        → at param1"
    `);
  });

  test('validates connector: config and secrets', async () => {
    const connectorValidator = () => {
      return '[param1] is required';
    };
    actionTypeRegistry.register(
      getConnectorType({
        validate: {
          config: { schema: z.object({}) },
          secrets: { schema: z.object({ param1: z.string() }) },
          params: { schema: z.object({}) },
          connector: connectorValidator,
        },
      })
    );
    await expect(
      actionsClient.create({
        action: {
          name: 'my name',
          actionTypeId: 'my-connector-type',
          config: {},
          secrets: { param1: '1' },
        },
      })
    ).rejects.toThrowErrorMatchingInlineSnapshot(
      `"error validating action type connector: [param1] is required"`
    );
  });

  test(`throws an error when an action type doesn't exist`, async () => {
    await expect(
      actionsClient.create({
        action: {
          name: 'my name',
          actionTypeId: 'unregistered-action-type',
          config: {},
          secrets: {},
        },
      })
    ).rejects.toThrowErrorMatchingInlineSnapshot(
      `"Action type \\"unregistered-action-type\\" is not registered."`
    );
  });

  test('encrypts action type options unless specified not to', async () => {
    actionTypeRegistry.register(
      getConnectorType({
        validate: {
          config: {
            schema: z.object({ a: z.boolean(), b: z.boolean(), c: z.boolean() }),
          },
          secrets: { schema: z.object({}) },
          params: { schema: z.object({}) },
        },
      })
    );
    unsecuredSavedObjectsClient.create.mockResolvedValueOnce({
      id: '1',
      type: 'type',
      attributes: {
        name: 'my name',
        actionTypeId: 'my-connector-type',
        isMissingSecrets: false,
        config: {
          a: true,
          b: true,
          c: true,
        },
        secrets: {},
      },
      references: [],
    });
    const result = await actionsClient.create({
      action: {
        name: 'my name',
        actionTypeId: 'my-connector-type',
        config: {
          a: true,
          b: true,
          c: true,
        },
        secrets: {},
      },
    });
    expect(result).toContainConnector({
      id: '1',
      name: 'my name',
      actionTypeId: 'my-connector-type',
      isMissingSecrets: false,
      config: {
        a: true,
        b: true,
        c: true,
      },
    });
    expect(unsecuredSavedObjectsClient.create).toHaveBeenCalledTimes(1);
    expect(unsecuredSavedObjectsClient.create.mock.calls[0]).toMatchInlineSnapshot(`
      Array [
        "action",
        Object {
          "actionTypeId": "my-connector-type",
          "config": Object {
            "a": true,
            "b": true,
            "c": true,
          },
          "hasInboundEventIdentity": false,
          "isMissingSecrets": false,
          "name": "my name",
          "secrets": Object {},
        },
        Object {
          "id": "mock-saved-object-id",
        },
      ]
    `);
  });

  test('throws error creating action with disabled actionType', async () => {
    const localConfigUtils = getActionsConfigurationUtilities({
      enabledActionTypes: ['some-not-ignored-action-type'],
      allowedHosts: ['*'],
      preconfiguredAlertHistoryEsIndex: false,
      preconfigured: {},
      proxyBypassHosts: undefined,
      proxyOnlyHosts: undefined,
      maxResponseContentLength: new ByteSizeValue(1000000),
      responseTimeout: moment.duration('60s'),
      ssl: {
        verificationMode: 'full',
        proxyVerificationMode: 'full',
      },
      enableFooterInEmail: true,
      microsoftGraphApiUrl: DEFAULT_MICROSOFT_GRAPH_API_URL,
      microsoftGraphApiScope: DEFAULT_MICROSOFT_GRAPH_API_SCOPE,
      microsoftExchangeUrl: DEFAULT_MICROSOFT_EXCHANGE_URL,
      auth: {
        oauth_authorization_code: {
          rate_limits: {
            authorize: { lookbackWindow: '1h', limit: 100 },
            callback: { lookbackWindow: '1h', limit: 100 },
          },
        },
      },
      inboundEvents: {
        enabled: false,
        maxBodyBytes: new ByteSizeValue(1024 * 1024),
        maxEmitted: 25,
        ...defaultInboundEventsLimitConfigs,
      },
      connectorSigningKeys: { enabled: false },
      catalog: {
        enabled: false,
        epr: {
          packageName: 'kibana_connector_type_catalog',
          maxPackageSize: ByteSizeValue.parse('10mb'),
          includePrerelease: false,
        },
      },
    });

    const localActionTypeRegistryParams = {
      licensing: licensingMock.createSetup(),
      taskManager: mockTaskManager,
      taskRunnerFactory: new TaskRunnerFactory(
        new ActionExecutor({
          isESOCanEncrypt: true,
          connectorRateLimiter: new ConnectorRateLimiter({
            config: { email: { limit: 100, lookbackWindow: '1m' } },
          }),
        }),
        inMemoryMetrics
      ),
      actionsConfigUtils: localConfigUtils,
      licenseState: licenseStateMock.create(),
      inMemoryConnectors: [],
    };

    actionTypeRegistry = new ActionTypeRegistry(localActionTypeRegistryParams);
    actionsClient = new ActionsClient({
      logger,
      actionTypeRegistry,
      authTypeRegistry,
      unsecuredSavedObjectsClient,
      scopedClusterClient,
      kibanaIndices,
      inMemoryConnectors: [],
      actionExecutor,
      bulkExecutionEnqueuer,
      request,
      authorization: authorization as unknown as ActionsAuthorization,
      connectorTokenClient: connectorTokenClientMock.create(),
      getEventLogClient,
      encryptedSavedObjectsClient,
      isESOCanEncrypt,
      getAxiosInstanceWithAuth,
    });

    const savedObjectCreateResult = {
      id: '1',
      type: 'type',
      attributes: {
        name: 'my name',
        actionTypeId: 'my-connector-type',
        isMissingSecrets: false,
        config: {},
      },
      references: [],
    };
    actionTypeRegistry.register(getConnectorType());
    unsecuredSavedObjectsClient.create.mockResolvedValueOnce(savedObjectCreateResult);

    await expect(
      actionsClient.create({
        action: {
          name: 'my name',
          actionTypeId: 'my-connector-type',
          config: {},
          secrets: {},
        },
      })
    ).rejects.toThrowErrorMatchingInlineSnapshot(
      `"action type \\"my-connector-type\\" is not enabled in the Kibana config xpack.actions.enabledActionTypes"`
    );
  });

  test('throws error when ensureActionTypeEnabled throws', async () => {
    const savedObjectCreateResult = {
      id: '1',
      type: 'type',
      attributes: {
        name: 'my name',
        actionTypeId: 'my-connector-type',
        isMissingSecrets: false,
        config: {},
      },
      references: [],
    };
    actionTypeRegistry.register(getConnectorType());
    mockedLicenseState.ensureLicenseForActionType.mockImplementation(() => {
      throw new Error('Fail');
    });
    unsecuredSavedObjectsClient.create.mockResolvedValueOnce(savedObjectCreateResult);
    await expect(
      actionsClient.create({
        action: {
          name: 'my name',
          actionTypeId: 'my-connector-type',
          config: {},
          secrets: {},
        },
      })
    ).rejects.toThrowErrorMatchingInlineSnapshot(`"Fail"`);
  });

  test('throws error when predefined id match a pre-configure action id', async () => {
    const preDefinedId = 'mySuperRadTestPreconfiguredId';
    actionTypeRegistry.register(getConnectorType());

    actionsClient = new ActionsClient({
      logger,
      actionTypeRegistry,
      authTypeRegistry,
      unsecuredSavedObjectsClient,
      scopedClusterClient,
      kibanaIndices,
      inMemoryConnectors: [
        createMockInMemoryConnector({
          id: preDefinedId,
          actionTypeId: 'my-connector-type',
          secrets: {
            test: 'test1',
          },
          isPreconfigured: true,
          name: 'test',
          config: {
            foo: 'bar',
          },
        }),
      ],
      encryptedSavedObjectsClient,
      isESOCanEncrypt,
      getAxiosInstanceWithAuth,
      actionExecutor,
      bulkExecutionEnqueuer,
      request,
      authorization: authorization as unknown as ActionsAuthorization,
      connectorTokenClient: connectorTokenClientMock.create(),
      getEventLogClient,
    });

    await expect(
      actionsClient.create({
        action: {
          name: 'my name',
          actionTypeId: 'my-connector-type',
          config: {},
          secrets: {},
        },
        options: {
          id: preDefinedId,
        },
      })
    ).rejects.toThrowErrorMatchingInlineSnapshot(
      `"This mySuperRadTestPreconfiguredId already exists in a preconfigured action."`
    );
  });

  it('throws when creating a system connector', async () => {
    actionTypeRegistry.register(
      getConnectorType({
        id: '.cases',
        name: 'Cases',
        minimumLicenseRequired: 'platinum',
        isSystemActionType: true,
      })
    );

    await expect(
      actionsClient.create({
        action: {
          name: 'my name',
          actionTypeId: '.cases',
          config: {},
          secrets: {},
        },
      })
    ).rejects.toThrowErrorMatchingInlineSnapshot(
      `"System action creation is forbidden. Action type: .cases."`
    );
  });

  it('throws when creating a system connector where the action type is not registered but a system connector exists in the in-memory list', async () => {
    actionsClient = new ActionsClient({
      logger,
      actionTypeRegistry,
      authTypeRegistry,
      unsecuredSavedObjectsClient,
      scopedClusterClient,
      kibanaIndices,
      actionExecutor,
      bulkExecutionEnqueuer,
      request,
      authorization: authorization as unknown as ActionsAuthorization,
      inMemoryConnectors: [
        createMockInMemoryConnector({
          actionTypeId: '.cases',
          id: 'system-connector-.cases',
          name: 'System action: .cases',
          isSystemAction: true,
        }),
      ],
      connectorTokenClient: connectorTokenClientMock.create(),
      getEventLogClient,
      encryptedSavedObjectsClient,
      isESOCanEncrypt,
      getAxiosInstanceWithAuth,
    });

    await expect(
      actionsClient.create({
        action: {
          name: 'my name',
          actionTypeId: '.cases',
          config: {},
          secrets: {},
        },
      })
    ).rejects.toThrowErrorMatchingInlineSnapshot(`"Action type \\".cases\\" is not registered."`);
  });
});

describe('get()', () => {
  describe('authorization', () => {
    test('ensures user is authorised to get the type of action', async () => {
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce({
        id: '1',
        type: 'type',
        attributes: {
          name: 'my name',
          actionTypeId: 'my-connector-type',
          isMissingSecrets: false,
          config: {},
        },
        references: [],
      });

      await actionsClient.get({ id: '1' });

      expect(authorization.ensureAuthorized).toHaveBeenCalledWith({ operation: 'get' });
    });

    test('ensures user is authorised to get preconfigured type of action', async () => {
      actionsClient = new ActionsClient({
        logger,
        actionTypeRegistry,
        authTypeRegistry,
        unsecuredSavedObjectsClient,
        scopedClusterClient,
        kibanaIndices,
        actionExecutor,
        bulkExecutionEnqueuer,
        request,
        authorization: authorization as unknown as ActionsAuthorization,
        inMemoryConnectors: [
          createMockInMemoryConnector({
            id: 'testPreconfigured',
            actionTypeId: 'my-connector-type',
            secrets: {
              test: 'test1',
            },
            isPreconfigured: true,
            name: 'test',
            config: {
              foo: 'bar',
            },
          }),
        ],
        connectorTokenClient: connectorTokenClientMock.create(),
        getEventLogClient,
        encryptedSavedObjectsClient,
        isESOCanEncrypt,
        getAxiosInstanceWithAuth,
      });

      await actionsClient.get({ id: 'testPreconfigured' });

      expect(authorization.ensureAuthorized).toHaveBeenCalledWith({ operation: 'get' });
    });

    test('ensures user is authorised to get a system action', async () => {
      actionsClient = new ActionsClient({
        logger,
        actionTypeRegistry,
        authTypeRegistry,
        unsecuredSavedObjectsClient,
        scopedClusterClient,
        kibanaIndices,
        actionExecutor,
        bulkExecutionEnqueuer,
        request,
        authorization: authorization as unknown as ActionsAuthorization,
        inMemoryConnectors: [
          createMockInMemoryConnector({
            actionTypeId: '.cases',
            id: 'system-connector-.cases',
            name: 'System action: .cases',
            isSystemAction: true,
          }),
        ],
        connectorTokenClient: connectorTokenClientMock.create(),
        getEventLogClient,
        encryptedSavedObjectsClient,
        isESOCanEncrypt,
        getAxiosInstanceWithAuth,
      });

      await expect(actionsClient.get({ id: 'system-connector-.cases' })).rejects.toThrow();

      expect(authorization.ensureAuthorized).toHaveBeenCalledWith({ operation: 'get' });
    });

    test('throws when user is not authorised to get the type of action', async () => {
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce({
        id: '1',
        type: 'type',
        attributes: {
          name: 'my name',
          actionTypeId: 'my-connector-type',
          isMissingSecrets: false,
          config: {},
        },
        references: [],
      });

      authorization.ensureAuthorized.mockRejectedValue(
        new Error(`Unauthorized to get a "my-connector-type" action`)
      );

      await expect(actionsClient.get({ id: '1' })).rejects.toMatchInlineSnapshot(
        `[Error: Unauthorized to get a "my-connector-type" action]`
      );

      expect(authorization.ensureAuthorized).toHaveBeenCalledWith({ operation: 'get' });
    });

    test('throws when user is not authorised to get preconfigured of action', async () => {
      actionsClient = new ActionsClient({
        logger,
        actionTypeRegistry,
        authTypeRegistry,
        unsecuredSavedObjectsClient,
        scopedClusterClient,
        kibanaIndices,
        actionExecutor,
        bulkExecutionEnqueuer,
        request,
        authorization: authorization as unknown as ActionsAuthorization,
        inMemoryConnectors: [
          createMockInMemoryConnector({
            id: 'testPreconfigured',
            actionTypeId: 'my-connector-type',
            secrets: {
              test: 'test1',
            },
            isPreconfigured: true,
            name: 'test',
            config: {
              foo: 'bar',
            },
          }),
        ],
        connectorTokenClient: connectorTokenClientMock.create(),
        getEventLogClient,
        encryptedSavedObjectsClient,
        isESOCanEncrypt,
        getAxiosInstanceWithAuth,
      });

      authorization.ensureAuthorized.mockRejectedValue(
        new Error(`Unauthorized to get a "my-connector-type" action`)
      );

      await expect(actionsClient.get({ id: 'testPreconfigured' })).rejects.toMatchInlineSnapshot(
        `[Error: Unauthorized to get a "my-connector-type" action]`
      );

      expect(authorization.ensureAuthorized).toHaveBeenCalledWith({ operation: 'get' });
    });

    test('throws when user is not authorised to get a system action', async () => {
      actionsClient = new ActionsClient({
        logger,
        actionTypeRegistry,
        authTypeRegistry,
        unsecuredSavedObjectsClient,
        scopedClusterClient,
        kibanaIndices,
        actionExecutor,
        bulkExecutionEnqueuer,
        request,
        authorization: authorization as unknown as ActionsAuthorization,
        inMemoryConnectors: [
          createMockInMemoryConnector({
            actionTypeId: '.cases',
            id: 'system-connector-.cases',
            name: 'System action: .cases',
            isSystemAction: true,
          }),
        ],
        connectorTokenClient: connectorTokenClientMock.create(),
        getEventLogClient,
        encryptedSavedObjectsClient,
        isESOCanEncrypt,
        getAxiosInstanceWithAuth,
      });

      authorization.ensureAuthorized.mockRejectedValue(
        new Error(`Unauthorized to get a "system-connector-.cases" action`)
      );

      await expect(
        actionsClient.get({ id: 'system-connector-.cases' })
      ).rejects.toMatchInlineSnapshot(
        `[Error: Unauthorized to get a "system-connector-.cases" action]`
      );

      expect(authorization.ensureAuthorized).toHaveBeenCalledWith({ operation: 'get' });
    });
  });

  describe('auditLogger', () => {
    test('logs audit event when getting a connector', async () => {
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce({
        id: '1',
        type: 'type',
        attributes: {
          name: 'my name',
          actionTypeId: 'my-connector-type',
          isMissingSecrets: false,
          config: {},
        },
        references: [],
      });

      await actionsClient.get({ id: '1' });

      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({
            action: 'connector_get',
            outcome: 'success',
          }),
          kibana: { saved_object: { id: '1', type: 'action' } },
        })
      );
    });

    test('logs audit event when not authorised to get a connector', async () => {
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce({
        id: '1',
        type: 'type',
        attributes: {
          name: 'my name',
          actionTypeId: 'my-connector-type',
          isMissingSecrets: false,
          config: {},
        },
        references: [],
      });

      authorization.ensureAuthorized.mockRejectedValue(new Error('Unauthorized'));

      await expect(actionsClient.get({ id: '1' })).rejects.toThrow();

      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({
            action: 'connector_get',
            outcome: 'failure',
          }),
          kibana: { saved_object: { id: '1', type: 'action' } },
          error: { code: 'Error', message: 'Unauthorized' },
        })
      );
    });
  });

  test('calls unsecuredSavedObjectsClient with id', async () => {
    unsecuredSavedObjectsClient.get.mockResolvedValueOnce({
      id: '1',
      type: 'type',
      attributes: {
        name: 'Test Connector',
        actionTypeId: '.test-connector-type',
        isMissingSecrets: false,
      },
      references: [],
    });
    const result = await actionsClient.get({ id: '1' });

    expect(result).toContainConnector({
      id: '1',
      isMissingSecrets: false,
      authMode: 'shared',
    });
    expect(unsecuredSavedObjectsClient.get).toHaveBeenCalledTimes(1);
    expect(unsecuredSavedObjectsClient.get.mock.calls[0]).toMatchInlineSnapshot(`
      Array [
        "action",
        "1",
      ]
    `);
  });

  test('return predefined action with id', async () => {
    actionsClient = new ActionsClient({
      logger,
      actionTypeRegistry,
      authTypeRegistry,
      unsecuredSavedObjectsClient,
      scopedClusterClient,
      kibanaIndices,
      actionExecutor,
      bulkExecutionEnqueuer,
      request,
      authorization: authorization as unknown as ActionsAuthorization,
      inMemoryConnectors: [
        createMockInMemoryConnector({
          id: 'testPreconfigured',
          actionTypeId: '.slack',
          secrets: {
            test: 'test1',
          },
          isPreconfigured: true,
          name: 'test',
          config: {
            foo: 'bar',
          },
        }),
      ],
      connectorTokenClient: connectorTokenClientMock.create(),
      getEventLogClient,
      encryptedSavedObjectsClient,
      isESOCanEncrypt,
      getAxiosInstanceWithAuth,
    });

    const result = await actionsClient.get({ id: 'testPreconfigured' });
    expect(result).toContainConnector({
      id: 'testPreconfigured',
      actionTypeId: '.slack',
      isPreconfigured: true,
      name: 'test',
      config: undefined, // in memory connectors do not return unless exposeConfig is true
      authMode: 'shared',
    });
    expect(unsecuredSavedObjectsClient.get).not.toHaveBeenCalled();
  });

  it('throws when getting a system action by default', async () => {
    actionsClient = new ActionsClient({
      logger,
      actionTypeRegistry,
      authTypeRegistry,
      unsecuredSavedObjectsClient,
      scopedClusterClient,
      kibanaIndices,
      actionExecutor,
      bulkExecutionEnqueuer,
      request,
      authorization: authorization as unknown as ActionsAuthorization,
      inMemoryConnectors: [
        createMockInMemoryConnector({
          id: 'system-connector-.cases',
          actionTypeId: '.cases',
          name: 'System action: .cases',
          isSystemAction: true,
        }),
      ],
      connectorTokenClient: connectorTokenClientMock.create(),
      getEventLogClient,
      encryptedSavedObjectsClient,
      isESOCanEncrypt,
      getAxiosInstanceWithAuth,
    });

    await expect(
      actionsClient.get({ id: 'system-connector-.cases' })
    ).rejects.toThrowErrorMatchingInlineSnapshot(`"Connector system-connector-.cases not found"`);
  });

  it('does not throw when getting a system action if throwIfSystemAction=false', async () => {
    actionsClient = new ActionsClient({
      logger,
      actionTypeRegistry,
      authTypeRegistry,
      unsecuredSavedObjectsClient,
      scopedClusterClient,
      kibanaIndices,
      actionExecutor,
      bulkExecutionEnqueuer,
      request,
      authorization: authorization as unknown as ActionsAuthorization,
      inMemoryConnectors: [
        createMockInMemoryConnector({
          id: 'system-connector-.cases',
          actionTypeId: '.cases',
          name: 'System action: .cases',
          isSystemAction: true,
        }),
      ],
      connectorTokenClient: connectorTokenClientMock.create(),
      getEventLogClient,
      encryptedSavedObjectsClient,
      isESOCanEncrypt,
      getAxiosInstanceWithAuth,
    });

    expect(
      await actionsClient.get({ id: 'system-connector-.cases', throwIfSystemAction: false })
    ).toContainConnector({
      actionTypeId: '.cases',
      id: 'system-connector-.cases',
      isSystemAction: true,
      name: 'System action: .cases',
      authMode: 'shared',
    });
  });
});

describe('getBulk()', () => {
  describe('authorization', () => {
    function getBulkOperation(): ReturnType<ActionsClient['getBulk']> {
      unsecuredSavedObjectsClient.bulkGet.mockResolvedValueOnce({
        saved_objects: [
          {
            id: '1',
            type: 'action',
            attributes: {
              actionTypeId: 'test',
              name: 'test',
              config: {
                foo: 'bar',
              },
              isMissingSecrets: false,
            },
            references: [],
          },
        ],
      });
      scopedClusterClient.asInternalUser.search.mockResponse(
        // @ts-expect-error not full search response
        {
          aggregations: {
            '1': { doc_count: 6 },
            testPreconfigured: { doc_count: 2 },
          },
        }
      );

      actionsClient = new ActionsClient({
        logger,
        actionTypeRegistry,
        authTypeRegistry,
        unsecuredSavedObjectsClient,
        scopedClusterClient,
        kibanaIndices,
        actionExecutor,
        bulkExecutionEnqueuer,
        request,
        authorization: authorization as unknown as ActionsAuthorization,
        inMemoryConnectors: [
          createMockInMemoryConnector({
            id: 'testPreconfigured',
            actionTypeId: '.slack',
            isPreconfigured: true,
            name: 'test',
            config: {
              foo: 'bar',
            },
          }),
        ],
        connectorTokenClient: connectorTokenClientMock.create(),
        getEventLogClient,
        encryptedSavedObjectsClient,
        isESOCanEncrypt,
        getAxiosInstanceWithAuth,
      });
      return actionsClient.getBulk({ ids: ['1', 'testPreconfigured'] });
    }

    test('ensures user is authorised to get the type of action', async () => {
      await getBulkOperation();
      expect(authorization.ensureAuthorized).toHaveBeenCalledWith({ operation: 'get' });
    });

    test('throws when user is not authorised to create the type of action', async () => {
      authorization.ensureAuthorized.mockRejectedValue(
        new Error(`Unauthorized to get all actions`)
      );

      await expect(getBulkOperation()).rejects.toMatchInlineSnapshot(
        `[Error: Unauthorized to get all actions]`
      );

      expect(authorization.ensureAuthorized).toHaveBeenCalledWith({ operation: 'get' });
    });
  });

  describe('auditLogger', () => {
    test('logs audit event when bulk getting connectors', async () => {
      unsecuredSavedObjectsClient.bulkGet.mockResolvedValueOnce({
        saved_objects: [
          {
            id: '1',
            type: 'action',
            attributes: {
              actionTypeId: 'test',
              name: 'test',
              config: {
                foo: 'bar',
              },
              isMissingSecrets: false,
            },
            references: [],
          },
        ],
      });
      scopedClusterClient.asInternalUser.search.mockResponse(
        // @ts-expect-error not full search response
        {
          aggregations: {
            '1': { doc_count: 6 },
            testPreconfigured: { doc_count: 2 },
          },
        }
      );

      await actionsClient.getBulk({ ids: ['1'] });

      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({
            action: 'connector_get',
            outcome: 'success',
          }),
          kibana: { saved_object: { id: '1', type: 'action' } },
        })
      );
    });

    test('logs audit event when not authorised to bulk get connectors', async () => {
      authorization.ensureAuthorized.mockRejectedValue(new Error('Unauthorized'));

      await expect(actionsClient.getBulk({ ids: ['1'] })).rejects.toThrow();

      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({
            action: 'connector_get',
            outcome: 'failure',
          }),
          kibana: { saved_object: { id: '1', type: 'action' } },
          error: { code: 'Error', message: 'Unauthorized' },
        })
      );
    });
  });

  test('calls getBulk unsecuredSavedObjectsClient with parameters and return inMemoryConnectors correctly', async () => {
    unsecuredSavedObjectsClient.bulkGet.mockResolvedValueOnce({
      saved_objects: [
        {
          id: '1',
          type: 'action',
          attributes: {
            actionTypeId: 'test',
            name: 'test',
            config: {
              foo: 'bar',
            },
            isMissingSecrets: false,
          },
          references: [],
        },
      ],
    });
    scopedClusterClient.asInternalUser.search.mockResponse(
      // @ts-expect-error not full search response
      {
        aggregations: {
          '1': { doc_count: 6 },
          testPreconfigured: { doc_count: 2 },
          'system-connector-.cases': { doc_count: 2 },
        },
      }
    );

    actionsClient = new ActionsClient({
      logger,
      actionTypeRegistry,
      authTypeRegistry,
      unsecuredSavedObjectsClient,
      scopedClusterClient,
      kibanaIndices,
      actionExecutor,
      bulkExecutionEnqueuer,
      request,
      authorization: authorization as unknown as ActionsAuthorization,
      inMemoryConnectors: [
        createMockInMemoryConnector({
          id: 'testPreconfigured',
          actionTypeId: '.slack',
          isPreconfigured: true,
          secrets: {
            test: 'test1',
          },
          isDeprecated: false,
          isSystemAction: false,
          name: 'test',
          config: {
            foo: 'bar',
          },
        }),
        createMockInMemoryConnector({
          id: 'system-connector-.cases',
          actionTypeId: '.cases',
          name: 'System action: .cases',
          isSystemAction: true,
        }),
      ],
      connectorTokenClient: connectorTokenClientMock.create(),
      getEventLogClient,
      encryptedSavedObjectsClient,
      isESOCanEncrypt,
      getAxiosInstanceWithAuth,
    });

    const result = await actionsClient.getBulk({ ids: ['1', 'testPreconfigured'] });

    expect(result).toContainConnectors([
      {
        id: 'testPreconfigured',
        actionTypeId: '.slack',
        isPreconfigured: true,
        name: 'test',
        authMode: 'shared',
      },
      {
        id: '1',
        actionTypeId: 'test',
        name: 'test',
        config: { foo: 'bar' },
        isMissingSecrets: false,
        authMode: 'shared',
      },
    ]);
  });

  test('should throw an error if a system action is requested by default', async () => {
    unsecuredSavedObjectsClient.bulkGet.mockResolvedValueOnce({
      saved_objects: [
        {
          id: '1',
          type: 'action',
          attributes: {
            actionTypeId: 'test',
            name: 'test',
            config: {
              foo: 'bar',
            },
            isMissingSecrets: false,
          },
          references: [],
        },
      ],
    });
    scopedClusterClient.asInternalUser.search.mockResponse(
      // @ts-expect-error not full search response
      {
        aggregations: {
          '1': { doc_count: 6 },
          testPreconfigured: { doc_count: 2 },
          'system-connector-.cases': { doc_count: 2 },
        },
      }
    );

    actionsClient = new ActionsClient({
      logger,
      actionTypeRegistry,
      authTypeRegistry,
      unsecuredSavedObjectsClient,
      scopedClusterClient,
      kibanaIndices,
      actionExecutor,
      bulkExecutionEnqueuer,
      request,
      authorization: authorization as unknown as ActionsAuthorization,
      inMemoryConnectors: [
        createMockInMemoryConnector({
          id: 'testPreconfigured',
          actionTypeId: '.slack',
          isPreconfigured: true,
          name: 'test',
          config: {
            foo: 'bar',
          },
        }),
        createMockInMemoryConnector({
          id: 'system-connector-.cases',
          actionTypeId: '.cases',
          name: 'System action: .cases',
          isSystemAction: true,
        }),
      ],
      connectorTokenClient: connectorTokenClientMock.create(),
      getEventLogClient,
      encryptedSavedObjectsClient,
      isESOCanEncrypt,
      getAxiosInstanceWithAuth,
    });

    await expect(
      actionsClient.getBulk({ ids: ['1', 'testPreconfigured', 'system-connector-.cases'] })
    ).rejects.toThrowErrorMatchingInlineSnapshot(`"Connector system-connector-.cases not found"`);
  });

  test('should throw an error if a system action is requested', async () => {
    unsecuredSavedObjectsClient.bulkGet.mockResolvedValueOnce({
      saved_objects: [
        {
          id: '1',
          type: 'action',
          attributes: {
            actionTypeId: 'test',
            name: 'test',
            config: {
              foo: 'bar',
            },
            isMissingSecrets: false,
          },
          references: [],
        },
      ],
    });
    scopedClusterClient.asInternalUser.search.mockResponse(
      // @ts-expect-error not full search response
      {
        aggregations: {
          '1': { doc_count: 6 },
          testPreconfigured: { doc_count: 2 },
          'system-connector-.cases': { doc_count: 2 },
        },
      }
    );

    actionsClient = new ActionsClient({
      logger,
      actionTypeRegistry,
      authTypeRegistry,
      unsecuredSavedObjectsClient,
      scopedClusterClient,
      kibanaIndices,
      actionExecutor,
      bulkExecutionEnqueuer,
      request,
      authorization: authorization as unknown as ActionsAuthorization,
      inMemoryConnectors: [
        createMockInMemoryConnector({
          id: 'testPreconfigured',
          actionTypeId: '.slack',
          isPreconfigured: true,
          name: 'test',
          config: {
            foo: 'bar',
          },
        }),
        createMockInMemoryConnector({
          id: 'system-connector-.cases',
          actionTypeId: '.cases',
          name: 'System action: .cases',
          isSystemAction: true,
          isMissingSecrets: false,
        }),
      ],
      connectorTokenClient: connectorTokenClientMock.create(),
      getEventLogClient,
      encryptedSavedObjectsClient,
      isESOCanEncrypt,
      getAxiosInstanceWithAuth,
    });

    expect(
      await actionsClient.getBulk({
        ids: ['1', 'testPreconfigured', 'system-connector-.cases'],
        throwIfSystemAction: false,
      })
    ).toContainConnectors([
      {
        actionTypeId: '.slack',
        id: 'testPreconfigured',
        isPreconfigured: true,
        name: 'test',
        authMode: 'shared',
      },
      {
        actionTypeId: '.cases',
        id: 'system-connector-.cases',
        isSystemAction: true,
        name: 'System action: .cases',
        authMode: 'shared',
      },
      {
        actionTypeId: 'test',
        config: { foo: 'bar' },
        id: '1',
        isMissingSecrets: false,
        name: 'test',
        authMode: 'shared',
      },
    ]);
  });
});

describe('getOAuthAccessToken()', () => {
  function getOAuthAccessToken(
    requestBody: OAuthParams
  ): ReturnType<ActionsClient['getOAuthAccessToken']> {
    actionsClient = new ActionsClient({
      logger,
      actionTypeRegistry,
      authTypeRegistry,
      unsecuredSavedObjectsClient,
      scopedClusterClient,
      kibanaIndices,
      actionExecutor,
      bulkExecutionEnqueuer,
      request,
      authorization: authorization as unknown as ActionsAuthorization,
      inMemoryConnectors: [
        createMockInMemoryConnector({
          id: 'testPreconfigured',
          actionTypeId: '.slack',
          isPreconfigured: true,
          name: 'test',
          config: {
            foo: 'bar',
          },
        }),
      ],
      connectorTokenClient: connectorTokenClientMock.create(),
      getEventLogClient,
      encryptedSavedObjectsClient,
      isESOCanEncrypt,
      getAxiosInstanceWithAuth,
    });
    return actionsClient.getOAuthAccessToken(requestBody, configurationUtilities);
  }

  describe('authorization', () => {
    test('ensures user is authorised to get the type of action', async () => {
      await getOAuthAccessToken({
        type: 'jwt',
        options: {
          tokenUrl: 'https://testurl.service-now.com/oauth_token.do',
          config: {
            clientId: 'abc',
            jwtKeyId: 'def',
            userIdentifierValue: 'userA',
          },
          secrets: {
            clientSecret: 'iamasecret',
            privateKey: 'xyz',
          },
        },
      });
      expect(authorization.ensureAuthorized).toHaveBeenCalledWith({ operation: 'update' });
    });

    test('throws when user is not authorised to create the type of action', async () => {
      authorization.ensureAuthorized.mockRejectedValue(new Error(`Unauthorized to update actions`));

      await expect(
        getOAuthAccessToken({
          type: 'jwt',
          options: {
            tokenUrl: 'https://testurl.service-now.com/oauth_token.do',
            config: {
              clientId: 'abc',
              jwtKeyId: 'def',
              userIdentifierValue: 'userA',
            },
            secrets: {
              clientSecret: 'iamasecret',
              privateKey: 'xyz',
            },
          },
        })
      ).rejects.toMatchInlineSnapshot(`[Error: Unauthorized to update actions]`);

      expect(authorization.ensureAuthorized).toHaveBeenCalledWith({ operation: 'update' });
    });
  });

  test('throws when tokenUrl is not using http or https', async () => {
    await expect(
      getOAuthAccessToken({
        type: 'jwt',
        options: {
          tokenUrl: 'ftp://testurl.service-now.com/oauth_token.do',
          config: {
            clientId: 'abc',
            jwtKeyId: 'def',
            userIdentifierValue: 'userA',
          },
          secrets: {
            clientSecret: 'iamasecret',
            privateKey: 'xyz',
          },
        },
      })
    ).rejects.toMatchInlineSnapshot(`[Error: Token URL must use http or https]`);

    expect(authorization.ensureAuthorized).toHaveBeenCalledWith({ operation: 'update' });
  });

  test('throws when tokenUrl does not contain hostname', async () => {
    await expect(
      getOAuthAccessToken({
        type: 'jwt',
        options: {
          tokenUrl: '/path/to/myfile',
          config: {
            clientId: 'abc',
            jwtKeyId: 'def',
            userIdentifierValue: 'userA',
          },
          secrets: {
            clientSecret: 'iamasecret',
            privateKey: 'xyz',
          },
        },
      })
    ).rejects.toMatchInlineSnapshot(`[Error: Token URL must contain hostname]`);

    expect(authorization.ensureAuthorized).toHaveBeenCalledWith({ operation: 'update' });
  });

  test('throws when tokenUrl is not in allowed hosts', async () => {
    configurationUtilities.ensureUriAllowed.mockImplementationOnce(() => {
      throw new Error('URI not allowed');
    });

    await expect(
      getOAuthAccessToken({
        type: 'jwt',
        options: {
          tokenUrl: 'https://testurl.service-now.com/oauth_token.do',
          config: {
            clientId: 'abc',
            jwtKeyId: 'def',
            userIdentifierValue: 'userA',
          },
          secrets: {
            clientSecret: 'iamasecret',
            privateKey: 'xyz',
          },
        },
      })
    ).rejects.toMatchInlineSnapshot(`[Error: URI not allowed]`);

    expect(authorization.ensureAuthorized).toHaveBeenCalledWith({ operation: 'update' });
    expect(configurationUtilities.ensureUriAllowed).toHaveBeenCalledWith(
      `https://testurl.service-now.com/oauth_token.do`
    );
  });

  test('calls getOAuthJwtAccessToken when type="jwt"', async () => {
    const result = await getOAuthAccessToken({
      type: 'jwt',
      options: {
        tokenUrl: 'https://testurl.service-now.com/oauth_token.do',
        config: {
          clientId: 'abc',
          jwtKeyId: 'def',
          userIdentifierValue: 'userA',
        },
        secrets: {
          clientSecret: 'iamasecret',
          privateKey: 'xyz',
        },
      },
    });
    expect(result).toEqual({
      accessToken: 'Bearer jwttokentokentoken',
    });
    expect(getOAuthJwtAccessToken as jest.Mock).toHaveBeenCalledWith({
      logger,
      configurationUtilities,
      credentials: {
        config: {
          clientId: 'abc',
          jwtKeyId: 'def',
          userIdentifierValue: 'userA',
        },
        secrets: {
          clientSecret: 'iamasecret',
          privateKey: 'xyz',
        },
      },
      tokenUrl: 'https://testurl.service-now.com/oauth_token.do',
    });
    expect(getOAuthClientCredentialsAccessToken).not.toHaveBeenCalled();
    expect(loggingSystemMock.collect(logger).debug).toMatchInlineSnapshot(`
      Array [
        Array [
          "Successfully retrieved access token using JWT OAuth with tokenUrl https://testurl.service-now.com/oauth_token.do and config {\\"clientId\\":\\"abc\\",\\"jwtKeyId\\":\\"def\\",\\"userIdentifierValue\\":\\"userA\\"}",
        ],
      ]
    `);
  });

  test('calls getOAuthClientCredentialsAccessToken when type="client"', async () => {
    const result = await getOAuthAccessToken({
      type: 'client',
      options: {
        tokenUrl: 'https://login.microsoftonline.com/98765/oauth2/v2.0/token',
        scope: 'https://graph.microsoft.com/.default',
        config: {
          clientId: 'abc',
        },
        secrets: {
          clientSecret: 'iamasecret',
        },
      },
    });
    expect(result).toEqual({
      accessToken: 'Bearer clienttokentokentoken',
    });
    expect(getOAuthClientCredentialsAccessToken as jest.Mock).toHaveBeenCalledWith({
      logger,
      configurationUtilities,
      credentials: {
        type: 'client_secret',
        config: {
          clientId: 'abc',
        },
        secrets: {
          clientSecret: 'iamasecret',
        },
      },
      tokenUrl: 'https://login.microsoftonline.com/98765/oauth2/v2.0/token',
      oAuthScope: 'https://graph.microsoft.com/.default',
    });
    expect(getOAuthJwtAccessToken).not.toHaveBeenCalled();
    expect(loggingSystemMock.collect(logger).debug).toMatchInlineSnapshot(`
      Array [
        Array [
          "Successfully retrieved access token using Client Credentials OAuth with tokenUrl https://login.microsoftonline.com/98765/oauth2/v2.0/token, scope https://graph.microsoft.com/.default and config {\\"clientId\\":\\"abc\\"}",
        ],
      ]
    `);
  });

  test('throws when getOAuthJwtAccessToken throws error', async () => {
    (getOAuthJwtAccessToken as jest.Mock).mockRejectedValue(new Error(`Something went wrong!`));

    await expect(
      getOAuthAccessToken({
        type: 'jwt',
        options: {
          tokenUrl: 'https://testurl.service-now.com/oauth_token.do',
          config: {
            clientId: 'abc',
            jwtKeyId: 'def',
            userIdentifierValue: 'userA',
          },
          secrets: {
            clientSecret: 'iamasecret',
            privateKey: 'xyz',
          },
        },
      })
    ).rejects.toMatchInlineSnapshot(`[Error: Failed to retrieve access token]`);

    expect(getOAuthJwtAccessToken as jest.Mock).toHaveBeenCalled();
    expect(loggingSystemMock.collect(logger).debug).toMatchInlineSnapshot(`
      Array [
        Array [
          "Failed to retrieve access token using JWT OAuth with tokenUrl https://testurl.service-now.com/oauth_token.do and config {\\"clientId\\":\\"abc\\",\\"jwtKeyId\\":\\"def\\",\\"userIdentifierValue\\":\\"userA\\"} - Something went wrong!",
        ],
      ]
    `);
  });

  test('throws when getOAuthClientCredentialsAccessToken throws error', async () => {
    (getOAuthClientCredentialsAccessToken as jest.Mock).mockRejectedValue(
      new Error(`Something went wrong!`)
    );

    await expect(
      getOAuthAccessToken({
        type: 'client',
        options: {
          tokenUrl: 'https://login.microsoftonline.com/98765/oauth2/v2.0/token',
          scope: 'https://graph.microsoft.com/.default',
          config: {
            clientId: 'abc',
          },
          secrets: {
            clientSecret: 'iamasecret',
          },
        },
      })
    ).rejects.toMatchInlineSnapshot(`[Error: Failed to retrieve access token]`);

    expect(getOAuthClientCredentialsAccessToken as jest.Mock).toHaveBeenCalled();
    expect(loggingSystemMock.collect(logger).debug).toMatchInlineSnapshot(`
      Array [
        Array [
          "Failed to retrieved access token using Client Credentials OAuth with tokenUrl https://login.microsoftonline.com/98765/oauth2/v2.0/token, scope https://graph.microsoft.com/.default and config {\\"clientId\\":\\"abc\\"} - Something went wrong!",
        ],
      ]
    `);
  });
});

describe('delete()', () => {
  beforeEach(() => {
    actionTypeRegistry.register(
      getConnectorType({
        id: 'my-action-delete',
        postDeleteHook: async (options: unknown) => postDeleteHook(options),
      })
    );
    unsecuredSavedObjectsClient.get.mockResolvedValueOnce({
      id: '1',
      type: 'action',
      attributes: {
        actionTypeId: 'my-action-delete',
        isMissingSecrets: false,
        config: {},
        secrets: {},
      },
      references: [],
    });
    unsecuredSavedObjectsClient.find.mockResolvedValue({
      saved_objects: [],
      total: 0,
      page: 1,
      per_page: 10,
    } as never);
  });

  describe('authorization', () => {
    test('ensures user is authorised to delete actions', async () => {
      await actionsClient.delete({ id: '1' });
      expect(authorization.ensureAuthorized).toHaveBeenCalledWith({ operation: 'delete' });
    });

    test('throws when user is not authorised to create the type of action', async () => {
      authorization.ensureAuthorized.mockRejectedValue(
        new Error(`Unauthorized to delete all actions`)
      );

      await expect(actionsClient.delete({ id: '1' })).rejects.toMatchInlineSnapshot(
        `[Error: Unauthorized to delete all actions]`
      );

      expect(authorization.ensureAuthorized).toHaveBeenCalledWith({ operation: 'delete' });
    });

    test(`deletes any existing authorization tokens`, async () => {
      await actionsClient.delete({ id: '1' });
      expect(connectorTokenClient.deleteConnectorTokens).toHaveBeenCalledTimes(1);
    });

    test('revokes tokens before deleting the saved object', async () => {
      const callOrder: string[] = [];
      connectorTokenClient.deleteConnectorTokens.mockImplementationOnce(async () => {
        callOrder.push('deleteConnectorTokens');
      });
      unsecuredSavedObjectsClient.delete.mockImplementationOnce(async () => {
        callOrder.push('soDelete');
        return {};
      });

      await actionsClient.delete({ id: '1' });

      expect(callOrder).toEqual(['deleteConnectorTokens', 'soDelete']);
    });

    test('does not delete a signing key record when connector signing keys are disabled', async () => {
      await actionsClient.delete({ id: '1' });

      expect(unsecuredSavedObjectsClient.delete).not.toHaveBeenCalledWith(
        'connector_signing_key',
        '1'
      );
    });

    test('deletes any signing key record when connector signing keys are enabled, also when the stored type does not publish keys', async () => {
      const client = new ActionsClient({
        logger,
        actionTypeRegistry,
        authTypeRegistry,
        unsecuredSavedObjectsClient,
        scopedClusterClient,
        kibanaIndices,
        inMemoryConnectors: [],
        actionExecutor,
        bulkExecutionEnqueuer,
        request,
        authorization: authorization as unknown as ActionsAuthorization,
        connectorTokenClient,
        getEventLogClient,
        encryptedSavedObjectsClient,
        isESOCanEncrypt,
        getAxiosInstanceWithAuth,
        connectorSigningKeysEnabled: true,
      });
      unsecuredSavedObjectsClient.delete.mockImplementation(async (type, id) => {
        if (type === 'connector_signing_key') {
          throw SavedObjectsErrorHelpers.createGenericNotFoundError(type, id);
        }
        return {};
      });

      await client.delete({ id: '1' });

      expect(unsecuredSavedObjectsClient.delete.mock.calls).toEqual([
        ['action', '1'],
        ['connector_signing_key', '1'],
      ]);
    });

    test('keeps the signing key when the connector delete fails', async () => {
      const client = new ActionsClient({
        logger,
        actionTypeRegistry,
        authTypeRegistry,
        unsecuredSavedObjectsClient,
        scopedClusterClient,
        kibanaIndices,
        inMemoryConnectors: [],
        actionExecutor,
        bulkExecutionEnqueuer,
        request,
        authorization: authorization as unknown as ActionsAuthorization,
        connectorTokenClient,
        getEventLogClient,
        encryptedSavedObjectsClient,
        isESOCanEncrypt,
        getAxiosInstanceWithAuth,
        connectorSigningKeysEnabled: true,
      });
      unsecuredSavedObjectsClient.delete.mockRejectedValueOnce(new Error('delete failed'));

      await expect(client.delete({ id: '1' })).rejects.toThrow('delete failed');

      expect(unsecuredSavedObjectsClient.delete).not.toHaveBeenCalledWith(
        'connector_signing_key',
        '1'
      );
    });

    describe('when connector has authMode per-user', () => {
      beforeEach(() => {
        unsecuredSavedObjectsClient.get.mockReset();
        unsecuredSavedObjectsClient.get.mockResolvedValueOnce({
          id: '1',
          type: 'action',
          attributes: {
            actionTypeId: 'my-action-delete',
            isMissingSecrets: false,
            config: {},
            secrets: {},
            authMode: 'per-user',
          },
          references: [],
        });
      });

      test(`passes authMode per-user to deleteConnectorTokens`, async () => {
        await actionsClient.delete({ id: '1' });
        expect(connectorTokenClient.deleteConnectorTokens).toHaveBeenCalledWith({
          connectorId: '1',
          authMode: 'per-user',
        });
      });
    });

    describe('when connector has authMode shared', () => {
      beforeEach(() => {
        unsecuredSavedObjectsClient.get.mockReset();
        unsecuredSavedObjectsClient.get.mockResolvedValueOnce({
          id: '1',
          type: 'action',
          attributes: {
            actionTypeId: 'my-action-delete',
            isMissingSecrets: false,
            config: {},
            secrets: {},
            authMode: 'shared',
          },
          references: [],
        });
      });

      test(`passes authMode shared to deleteConnectorTokens`, async () => {
        await actionsClient.delete({ id: '1' });
        expect(connectorTokenClient.deleteConnectorTokens).toHaveBeenCalledWith({
          connectorId: '1',
          authMode: 'shared',
        });
      });
    });

    test(`failing to delete tokens logs error instead of throw`, async () => {
      connectorTokenClient.deleteConnectorTokens.mockRejectedValueOnce(new Error('Fail'));
      await expect(actionsClient.delete({ id: '1' })).resolves.toBeUndefined();
      expect(logger.error).toHaveBeenCalledWith(
        `Failed to delete auth tokens for connector "1": Fail`
      );
    });

    test('evicts clients before deleting connector tokens', async () => {
      const callOrder: string[] = [];
      const evictClientPool = jest.fn().mockImplementation(async () => {
        callOrder.push('evictClientPoolStarted');
        await Promise.resolve();
        callOrder.push('evictClientPoolFinished');
      });
      connectorTokenClient.deleteConnectorTokens.mockImplementationOnce(async () => {
        callOrder.push('deleteConnectorTokens');
      });
      const client = new ActionsClient({
        logger,
        actionTypeRegistry,
        authTypeRegistry,
        unsecuredSavedObjectsClient,
        scopedClusterClient,
        kibanaIndices,
        inMemoryConnectors: [],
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
        evictClientPool,
      });

      await client.delete({ id: '1' });

      expect(evictClientPool).toHaveBeenCalledWith('1');
      expect(callOrder).toEqual([
        'evictClientPoolStarted',
        'evictClientPoolFinished',
        'deleteConnectorTokens',
      ]);
    });
  });

  describe('auditLogger', () => {
    test('logs audit event when deleting a connector', async () => {
      await actionsClient.delete({ id: '1' });

      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({
            action: 'connector_delete',
            outcome: 'unknown',
          }),
          kibana: { saved_object: { id: '1', type: 'action' } },
        })
      );
    });

    test('logs audit event when not authorised to delete a connector', async () => {
      authorization.ensureAuthorized.mockRejectedValue(new Error('Unauthorized'));

      await expect(actionsClient.delete({ id: '1' })).rejects.toThrow();

      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({
            action: 'connector_delete',
            outcome: 'failure',
          }),
          kibana: { saved_object: { id: '1', type: 'action' } },
          error: { code: 'Error', message: 'Unauthorized' },
        })
      );
    });
  });

  test('calls unsecuredSavedObjectsClient with id', async () => {
    const expectedResult = Symbol();
    unsecuredSavedObjectsClient.delete.mockResolvedValueOnce(expectedResult);
    const result = await actionsClient.delete({ id: '1' });
    expect(result).toEqual(expectedResult);
    expect(unsecuredSavedObjectsClient.delete).toHaveBeenCalledTimes(1);
    expect(unsecuredSavedObjectsClient.delete.mock.calls[0]).toMatchInlineSnapshot(`
      Array [
        "action",
        "1",
      ]
    `);
  });

  test('calls postDeleteHook', async () => {
    const expectedResult = Symbol();
    unsecuredSavedObjectsClient.delete.mockResolvedValueOnce(expectedResult);

    const result = await actionsClient.delete({ id: '1' });
    expect(result).toEqual(expectedResult);
    expect(unsecuredSavedObjectsClient.delete).toHaveBeenCalledTimes(1);
    expect(postDeleteHook).toHaveBeenCalledTimes(1);
  });

  it('throws when trying to delete a preconfigured connector', async () => {
    unsecuredSavedObjectsClient.get.mockReset();
    unsecuredSavedObjectsClient.get.mockRejectedValue(new Error('Not found'));

    actionsClient = new ActionsClient({
      logger,
      actionTypeRegistry,
      authTypeRegistry,
      unsecuredSavedObjectsClient,
      scopedClusterClient,
      kibanaIndices,
      inMemoryConnectors: [
        createMockInMemoryConnector({
          id: 'testPreconfigured',
          actionTypeId: 'my-connector-type',
          secrets: {
            test: 'test1',
          },
          isPreconfigured: true,
          name: 'test',
          config: {
            foo: 'bar',
          },
        }),
      ],
      actionExecutor,
      bulkExecutionEnqueuer,
      request,
      authorization: authorization as unknown as ActionsAuthorization,
      connectorTokenClient: connectorTokenClientMock.create(),
      getEventLogClient,
      encryptedSavedObjectsClient,
      isESOCanEncrypt,
      getAxiosInstanceWithAuth,
    });

    await expect(
      actionsClient.delete({ id: 'testPreconfigured' })
    ).rejects.toThrowErrorMatchingInlineSnapshot(
      `"Preconfigured action testPreconfigured is not allowed to delete."`
    );
  });

  it('allows delete when both preconfigured and saved object exist (deletes saved object only)', async () => {
    const savedObject = {
      id: 'shared-id',
      type: 'action',
      attributes: {
        actionTypeId: 'my-connector-type',
        config: {},
      },
      references: [],
    };
    unsecuredSavedObjectsClient.get
      .mockResolvedValueOnce(savedObject)
      .mockResolvedValueOnce(savedObject);
    unsecuredSavedObjectsClient.delete.mockResolvedValueOnce({});

    actionsClient = new ActionsClient({
      logger,
      actionTypeRegistry,
      authTypeRegistry,
      unsecuredSavedObjectsClient,
      scopedClusterClient,
      kibanaIndices,
      inMemoryConnectors: [
        createMockInMemoryConnector({
          id: 'shared-id',
          actionTypeId: 'my-connector-type',
          isPreconfigured: true,
          name: 'Preconfigured',
        }),
      ],
      actionExecutor,
      bulkExecutionEnqueuer,
      request,
      authorization: authorization as unknown as ActionsAuthorization,
      connectorTokenClient: connectorTokenClientMock.create(),
      getEventLogClient,
      encryptedSavedObjectsClient,
      isESOCanEncrypt,
      getAxiosInstanceWithAuth,
    });

    await actionsClient.delete({ id: 'shared-id' });

    expect(unsecuredSavedObjectsClient.delete).toHaveBeenCalledWith('action', 'shared-id');
  });

  it('throws when trying to delete a system connector', async () => {
    actionsClient = new ActionsClient({
      logger,
      actionTypeRegistry,
      authTypeRegistry,
      unsecuredSavedObjectsClient,
      scopedClusterClient,
      kibanaIndices,
      inMemoryConnectors: [
        createMockInMemoryConnector({
          id: 'system-connector-.cases',
          actionTypeId: '.cases',
          name: 'System action: .cases',
          isSystemAction: true,
        }),
      ],
      actionExecutor,
      bulkExecutionEnqueuer,
      request,
      authorization: authorization as unknown as ActionsAuthorization,
      connectorTokenClient: connectorTokenClientMock.create(),
      getEventLogClient,
      encryptedSavedObjectsClient,
      isESOCanEncrypt,
      getAxiosInstanceWithAuth,
    });

    await expect(
      actionsClient.delete({ id: 'system-connector-.cases' })
    ).rejects.toThrowErrorMatchingInlineSnapshot(
      `"System action system-connector-.cases is not allowed to delete."`
    );
  });

  test('deleting unregistered action types works as expected', async () => {
    const expectedResult = Symbol();
    unsecuredSavedObjectsClient.delete.mockResolvedValueOnce(expectedResult);
    unsecuredSavedObjectsClient.get = jest.fn().mockResolvedValueOnce({
      id: '2',
      type: 'action',
      attributes: {
        actionTypeId: 'unregistered-action-type-id',
        isMissingSecrets: false,
        config: {},
        secrets: {},
      },
      references: [],
    });

    const result = await actionsClient.delete({ id: '2' });
    expect(result).toEqual(expectedResult);

    // the event is logged but no error is thrown as expected
    expect(logger.error).toHaveBeenCalledWith(
      `Failed fetching action type from registry: Action type \"unregistered-action-type-id\" is not registered. - deletion will proceed.`
    );

    expect(unsecuredSavedObjectsClient.delete).toHaveBeenCalledWith('action', '2');
  });

  test('invalidates the last-saver API key before deleting an inbound connector', async () => {
    const expectedResult = Symbol();
    unsecuredSavedObjectsClient.delete.mockResolvedValueOnce(expectedResult);
    unsecuredSavedObjectsClient.get.mockReset();
    unsecuredSavedObjectsClient.get.mockResolvedValueOnce({
      id: 'inbound-1',
      type: 'action',
      attributes: {
        actionTypeId: '.inboundWebhook',
        isMissingSecrets: false,
        config: {},
        secrets: {},
      },
      references: [],
    });
    encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce({
      id: 'inbound-1',
      type: 'action',
      attributes: {
        actionTypeId: '.inboundWebhook',
        name: 'ingress',
        isMissingSecrets: false,
        config: {},
        secrets: {},
        apiKey: encodeApiKey('old-id', 'old-secret'),
      },
      references: [],
    } as never);
    securityService.authc.apiKeys.invalidateAsInternalUser.mockResolvedValue({
      invalidated_api_keys: ['old-id'],
      previously_invalidated_api_keys: [],
      error_count: 0,
    });

    const result = await actionsClient.delete({ id: 'inbound-1' });

    expect(result).toEqual(expectedResult);
    expect(securityService.authc.apiKeys.invalidateAsInternalUser).toHaveBeenCalledWith({
      ids: ['old-id'],
    });
    expect(unsecuredSavedObjectsClient.find).toHaveBeenCalled();
    expect(unsecuredSavedObjectsClient.delete).toHaveBeenCalledWith('action', 'inbound-1');
  });

  test('does not delete the connector when ingest credential cleanup fails', async () => {
    unsecuredSavedObjectsClient.find.mockResolvedValue({
      saved_objects: [
        {
          id: 'cred-1',
          type: 'connector_ingress_credential',
          attributes: {
            connectorId: '1',
            ingestTokenHash: 'a'.repeat(64),
            createdAt: '2026-01-01T00:00:00.000Z',
          },
          references: [],
        },
      ],
      total: 1,
      page: 1,
      per_page: 10,
    } as never);
    unsecuredSavedObjectsClient.bulkDelete.mockResolvedValue({
      statuses: [{ id: 'cred-1', type: 'connector_ingress_credential', success: false }],
    } as never);

    await expect(actionsClient.delete({ id: '1' })).rejects.toThrow(
      'Failed to delete 1 ingest credential(s) for connector "1"'
    );
    expect(unsecuredSavedObjectsClient.delete).not.toHaveBeenCalled();
  });
});

describe('update()', () => {
  function updateOperation(): ReturnType<ActionsClient['update']> {
    actionTypeRegistry.register(getConnectorType());
    unsecuredSavedObjectsClient.get.mockResolvedValueOnce({
      id: '1',
      type: 'action',
      attributes: {
        actionTypeId: 'my-connector-type',
        isMissingSecrets: false,
      },
      references: [],
    });
    unsecuredSavedObjectsClient.create.mockResolvedValueOnce({
      id: 'my-action',
      type: 'action',
      attributes: {
        actionTypeId: 'my-connector-type',
        isMissingSecrets: false,
        name: 'my name',
        config: {},
        secrets: {},
      },
      references: [],
    });
    return actionsClient.update({
      id: 'my-action',
      action: {
        name: 'my name',
        config: {},
        secrets: {},
      },
    });
  }

  describe('authorization', () => {
    test('ensures user is authorised to update actions', async () => {
      await updateOperation();
      expect(authorization.ensureAuthorized).toHaveBeenCalledWith({ operation: 'update' });
    });

    test('throws when user is not authorised to create the type of action', async () => {
      authorization.ensureAuthorized.mockRejectedValue(
        new Error(`Unauthorized to update all actions`)
      );

      await expect(updateOperation()).rejects.toMatchInlineSnapshot(
        `[Error: Unauthorized to update all actions]`
      );

      expect(authorization.ensureAuthorized).toHaveBeenCalledWith({ operation: 'update' });
    });

    test(`deletes any existing authorization tokens`, async () => {
      await updateOperation();
      expect(connectorTokenClient.deleteConnectorTokens).toHaveBeenCalledTimes(1);
    });

    describe('when connector has authMode per-user', () => {
      beforeEach(() => {
        actionTypeRegistry.register(getConnectorType());
        unsecuredSavedObjectsClient.get.mockResolvedValueOnce({
          id: '1',
          type: 'action',
          attributes: {
            actionTypeId: 'my-connector-type',
            isMissingSecrets: false,
            authMode: 'per-user',
          },
          references: [],
        });
        unsecuredSavedObjectsClient.create.mockResolvedValueOnce({
          id: 'my-action',
          type: 'action',
          attributes: {
            actionTypeId: 'my-connector-type',
            isMissingSecrets: false,
            name: 'my name',
            config: {},
            secrets: {},
          },
          references: [],
        });
      });

      test(`passes authMode per-user to deleteConnectorTokens`, async () => {
        await actionsClient.update({
          id: 'my-action',
          action: { name: 'my name', config: {}, secrets: {} },
        });
        expect(connectorTokenClient.deleteConnectorTokens).toHaveBeenCalledWith({
          connectorId: 'my-action',
          authMode: 'per-user',
          skipRevocation: true,
        });
      });
    });

    describe('when connector has authMode shared', () => {
      beforeEach(() => {
        actionTypeRegistry.register(getConnectorType());
        unsecuredSavedObjectsClient.get.mockResolvedValueOnce({
          id: '1',
          type: 'action',
          attributes: {
            actionTypeId: 'my-connector-type',
            isMissingSecrets: false,
            authMode: 'shared',
          },
          references: [],
        });
        unsecuredSavedObjectsClient.create.mockResolvedValueOnce({
          id: 'my-action',
          type: 'action',
          attributes: {
            actionTypeId: 'my-connector-type',
            isMissingSecrets: false,
            name: 'my name',
            config: {},
            secrets: {},
          },
          references: [],
        });
      });

      test(`passes authMode shared to deleteConnectorTokens`, async () => {
        await actionsClient.update({
          id: 'my-action',
          action: { name: 'my name', config: {}, secrets: {} },
        });
        expect(connectorTokenClient.deleteConnectorTokens).toHaveBeenCalledWith({
          connectorId: 'my-action',
          authMode: 'shared',
          skipRevocation: true,
        });
      });
    });

    test(`failing to delete tokens logs error instead of throw`, async () => {
      connectorTokenClient.deleteConnectorTokens.mockRejectedValueOnce(new Error('Fail'));
      await expect(updateOperation()).resolves.toBeTruthy();
      expect(logger.error).toHaveBeenCalledWith(
        `Failed to delete auth tokens for connector "my-action" after update: Fail`
      );
    });
  });

  describe('auditLogger', () => {
    test('logs audit event when updating a connector', async () => {
      await updateOperation();

      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({
            action: 'connector_update',
            outcome: 'unknown',
          }),
          kibana: { saved_object: { id: 'my-action', type: 'action' } },
        })
      );
    });

    test('logs audit event when not authorised to update a connector', async () => {
      authorization.ensureAuthorized.mockRejectedValue(new Error('Unauthorized'));

      await expect(updateOperation()).rejects.toThrow();

      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({
            action: 'connector_update',
            outcome: 'failure',
          }),
          kibana: { saved_object: { id: 'my-action', type: 'action' } },
          error: { code: 'Error', message: 'Unauthorized' },
        })
      );
    });
  });

  test('updates an action with all given properties', async () => {
    actionTypeRegistry.register(
      getConnectorType({
        preSaveHook,
        postSaveHook,
      })
    );
    unsecuredSavedObjectsClient.get.mockResolvedValueOnce({
      id: '1',
      type: 'action',
      attributes: {
        actionTypeId: 'my-connector-type',
        isMissingSecrets: false,
      },
      references: [],
    });
    unsecuredSavedObjectsClient.create.mockResolvedValueOnce({
      id: 'my-action',
      type: 'action',
      attributes: {
        actionTypeId: 'my-connector-type',
        isMissingSecrets: false,
        name: 'my name',
        config: {},
        secrets: {},
      },
      references: [],
    });
    const result = await actionsClient.update({
      id: 'my-action',
      action: {
        name: 'my name',
        config: {},
        secrets: {},
      },
    });
    expect(result).toContainConnector({
      id: 'my-action',
      actionTypeId: 'my-connector-type',
      isMissingSecrets: false,
      name: 'my name',
      config: {},
      authMode: 'shared',
    });
    expect(unsecuredSavedObjectsClient.create).toHaveBeenCalledTimes(1);
    expect(unsecuredSavedObjectsClient.create.mock.calls[0]).toMatchInlineSnapshot(`
      Array [
        "action",
        Object {
          "actionTypeId": "my-connector-type",
          "config": Object {},
          "hasInboundEventIdentity": false,
          "isMissingSecrets": false,
          "name": "my name",
          "secrets": Object {},
        },
        Object {
          "id": "my-action",
          "overwrite": true,
          "references": Array [],
        },
      ]
    `);
    expect(unsecuredSavedObjectsClient.get).toHaveBeenCalledTimes(1);
    expect(unsecuredSavedObjectsClient.get.mock.calls[0]).toMatchInlineSnapshot(`
      Array [
        "action",
        "my-action",
      ]
    `);

    expect(preSaveHook).toHaveBeenCalledTimes(1);
    expect(postSaveHook).toHaveBeenCalledTimes(1);
  });

  test('updates an action with isMissingSecrets "true" (set true as the import result), to isMissingSecrets', async () => {
    actionTypeRegistry.register(getConnectorType());
    unsecuredSavedObjectsClient.get.mockResolvedValueOnce({
      id: '1',
      type: 'action',
      attributes: {
        actionTypeId: 'my-connector-type',
        isMissingSecrets: true,
      },
      references: [],
    });
    unsecuredSavedObjectsClient.create.mockResolvedValueOnce({
      id: 'my-action',
      type: 'action',
      attributes: {
        actionTypeId: 'my-connector-type',
        isMissingSecrets: true,
        name: 'my name',
        config: {},
        secrets: {},
      },
      references: [],
    });
    const result = await actionsClient.update({
      id: 'my-action',
      action: {
        name: 'my name',
        config: {},
        secrets: {},
      },
    });
    expect(result).toContainConnector({
      id: 'my-action',
      actionTypeId: 'my-connector-type',
      isMissingSecrets: true,
      name: 'my name',
      config: {},
      authMode: 'shared',
    });
    expect(unsecuredSavedObjectsClient.create).toHaveBeenCalledTimes(1);
    expect(unsecuredSavedObjectsClient.create.mock.calls[0]).toMatchInlineSnapshot(`
      Array [
        "action",
        Object {
          "actionTypeId": "my-connector-type",
          "config": Object {},
          "hasInboundEventIdentity": false,
          "isMissingSecrets": false,
          "name": "my name",
          "secrets": Object {},
        },
        Object {
          "id": "my-action",
          "overwrite": true,
          "references": Array [],
        },
      ]
    `);
  });

  test('validates config', async () => {
    actionTypeRegistry.register(
      getConnectorType({
        validate: {
          secrets: { schema: z.object({}) },
          params: { schema: z.object({}) },
          config: {
            schema: z.object({
              param1: z.string(),
            }),
          },
        },
      })
    );
    unsecuredSavedObjectsClient.get.mockResolvedValueOnce({
      id: 'my-action',
      type: 'action',
      attributes: {
        actionTypeId: 'my-connector-type',
      },
      references: [],
    });
    await expect(
      actionsClient.update({
        id: 'my-action',
        action: {
          name: 'my name',
          config: {},
          secrets: {},
        },
      })
    ).rejects.toThrowErrorMatchingInlineSnapshot(`
      "error validating connector type config: ✖ Invalid input: expected string, received undefined
        → at param1"
    `);
  });

  test('validates connector: config and secrets', async () => {
    actionTypeRegistry.register(
      getConnectorType({
        validate: {
          config: { schema: z.object({}) },
          secrets: { schema: z.object({}) },
          params: { schema: z.object({}) },
          connector: () => {
            return '[param1] is required';
          },
        },
      })
    );
    unsecuredSavedObjectsClient.get.mockResolvedValueOnce({
      id: 'my-action',
      type: 'action',
      attributes: {
        actionTypeId: 'my-connector-type',
      },
      references: [],
    });
    await expect(
      actionsClient.update({
        id: 'my-action',
        action: {
          name: 'my name',
          config: {},
          secrets: {},
        },
      })
    ).rejects.toThrowErrorMatchingInlineSnapshot(
      `"error validating action type connector: [param1] is required"`
    );
  });

  test('encrypts action type options unless specified not to', async () => {
    actionTypeRegistry.register(
      getConnectorType({
        validate: {
          config: {
            schema: z.object({ a: z.boolean(), b: z.boolean(), c: z.boolean() }),
          },
          secrets: { schema: z.object({}) },
          params: { schema: z.object({}) },
        },
      })
    );
    unsecuredSavedObjectsClient.get.mockResolvedValueOnce({
      id: 'my-action',
      type: 'action',
      attributes: {
        actionTypeId: 'my-connector-type',
      },
      references: [],
    });
    unsecuredSavedObjectsClient.create.mockResolvedValueOnce({
      id: 'my-action',
      type: 'action',
      attributes: {
        actionTypeId: 'my-connector-type',
        isMissingSecrets: true,
        name: 'my name',
        config: {
          a: true,
          b: true,
          c: true,
        },
        secrets: {},
      },
      references: [],
    });
    const result = await actionsClient.update({
      id: 'my-action',
      action: {
        name: 'my name',
        config: {
          a: true,
          b: true,
          c: true,
        },
        secrets: {},
      },
    });
    expect(result).toContainConnector({
      id: 'my-action',
      actionTypeId: 'my-connector-type',
      isMissingSecrets: true,
      name: 'my name',
      config: {
        a: true,
        b: true,
        c: true,
      },
      authMode: 'shared',
    });
    expect(unsecuredSavedObjectsClient.create).toHaveBeenCalledTimes(1);
    expect(unsecuredSavedObjectsClient.create.mock.calls[0]).toMatchInlineSnapshot(`
      Array [
        "action",
        Object {
          "actionTypeId": "my-connector-type",
          "config": Object {
            "a": true,
            "b": true,
            "c": true,
          },
          "hasInboundEventIdentity": false,
          "isMissingSecrets": false,
          "name": "my name",
          "secrets": Object {},
        },
        Object {
          "id": "my-action",
          "overwrite": true,
          "references": Array [],
        },
      ]
    `);
  });

  test('throws an error when ensureActionTypeEnabled throws', async () => {
    actionTypeRegistry.register(getConnectorType());
    mockedLicenseState.ensureLicenseForActionType.mockImplementation(() => {
      throw new Error('Fail');
    });
    unsecuredSavedObjectsClient.get.mockResolvedValueOnce({
      id: '1',
      type: 'action',
      attributes: {
        actionTypeId: 'my-connector-type',
      },
      references: [],
    });
    unsecuredSavedObjectsClient.create.mockResolvedValueOnce({
      id: 'my-action',
      type: 'action',
      attributes: {
        actionTypeId: 'my-connector-type',
        isMissingSecrets: false,
        name: 'my name',
        config: {},
        secrets: {},
      },
      references: [],
    });
    await expect(
      actionsClient.update({
        id: 'my-action',
        action: {
          name: 'my name',
          config: {},
          secrets: {},
        },
      })
    ).rejects.toThrowErrorMatchingInlineSnapshot(`"Fail"`);
  });

  it('throws when trying to update a preconfigured connector', async () => {
    actionsClient = new ActionsClient({
      logger,
      actionTypeRegistry,
      authTypeRegistry,
      unsecuredSavedObjectsClient,
      scopedClusterClient,
      kibanaIndices,
      inMemoryConnectors: [
        createMockInMemoryConnector({
          id: 'testPreconfigured',
          actionTypeId: 'my-connector-type',
          secrets: {
            test: 'test1',
          },
          isPreconfigured: true,
          name: 'test',
          config: {
            foo: 'bar',
          },
        }),
      ],
      actionExecutor,
      bulkExecutionEnqueuer,
      request,
      authorization: authorization as unknown as ActionsAuthorization,
      connectorTokenClient: connectorTokenClientMock.create(),
      getEventLogClient,
      encryptedSavedObjectsClient,
      isESOCanEncrypt,
      getAxiosInstanceWithAuth,
    });

    await expect(
      actionsClient.update({
        id: 'testPreconfigured',
        action: {
          name: 'my name',
          config: {},
          secrets: {},
        },
      })
    ).rejects.toThrowErrorMatchingInlineSnapshot(
      `"Preconfigured action testPreconfigured can not be updated."`
    );
  });

  it('throws when trying to update a system connector', async () => {
    actionsClient = new ActionsClient({
      logger,
      actionTypeRegistry,
      authTypeRegistry,
      unsecuredSavedObjectsClient,
      scopedClusterClient,
      kibanaIndices,
      inMemoryConnectors: [
        createMockInMemoryConnector({
          id: 'system-connector-.cases',
          actionTypeId: '.cases',
          name: 'System action: .cases',
          isSystemAction: true,
        }),
      ],
      actionExecutor,
      bulkExecutionEnqueuer,
      request,
      authorization: authorization as unknown as ActionsAuthorization,
      connectorTokenClient: connectorTokenClientMock.create(),
      getEventLogClient,
      encryptedSavedObjectsClient,
      isESOCanEncrypt,
      getAxiosInstanceWithAuth,
    });

    await expect(
      actionsClient.update({
        id: 'system-connector-.cases',
        action: {
          name: 'my name',
          config: {},
          secrets: {},
        },
      })
    ).rejects.toThrowErrorMatchingInlineSnapshot(
      `"System action system-connector-.cases can not be updated."`
    );
  });
});

describe('execute()', () => {
  beforeEach(() => {
    actionTypeRegistry.register(getConnectorType());
  });

  describe('authorization', () => {
    test('ensures user is authorised to excecute actions', async () => {
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce(actionTypeIdFromSavedObjectMock());
      await actionsClient.execute({
        actionId: 'action-id',
        params: {
          name: 'my name',
        },
        source: asHttpRequestExecutionSource(request),
      });
      expect(authorization.ensureAuthorized).toHaveBeenCalledWith({
        actionTypeId: 'my-connector-type',
        operation: 'execute',
        additionalPrivileges: [],
      });
    });

    test('throws when user is not authorised to create the type of action', async () => {
      authorization.ensureAuthorized.mockRejectedValue(
        new Error(`Unauthorized to execute all actions`)
      );

      unsecuredSavedObjectsClient.get.mockResolvedValueOnce(actionTypeIdFromSavedObjectMock());

      await expect(
        actionsClient.execute({
          actionId: 'action-id',
          params: {
            name: 'my name',
          },
          source: asHttpRequestExecutionSource(request),
        })
      ).rejects.toMatchInlineSnapshot(`[Error: Unauthorized to execute all actions]`);

      expect(authorization.ensureAuthorized).toHaveBeenCalledWith({
        actionTypeId: 'my-connector-type',
        operation: 'execute',
        additionalPrivileges: [],
      });
    });

    test('ensures that system actions privileges are being authorized correctly', async () => {
      actionsClient = new ActionsClient({
        inMemoryConnectors: [
          createMockInMemoryConnector({
            id: 'system-connector-.cases',
            actionTypeId: '.cases',
            name: 'System action: .cases',
            isSystemAction: true,
          }),
        ],
        logger,
        actionTypeRegistry,
        authTypeRegistry,
        unsecuredSavedObjectsClient,
        scopedClusterClient,
        kibanaIndices,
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
          id: '.cases',
          name: 'Cases',
          minimumLicenseRequired: 'platinum',
          supportedFeatureIds: ['alerting'],
          getKibanaPrivileges: () => ['test/create'],
          isSystemActionType: true,
        })
      );

      unsecuredSavedObjectsClient.get.mockResolvedValueOnce(actionTypeIdFromSavedObjectMock());

      await actionsClient.execute({
        actionId: 'system-connector-.cases',
        params: {},
      });

      expect(authorization.ensureAuthorized).toHaveBeenCalledWith({
        actionTypeId: '.cases',
        operation: 'execute',
        additionalPrivileges: ['test/create'],
      });
    });

    test('does not authorize kibana privileges for non system actions', async () => {
      actionsClient = new ActionsClient({
        inMemoryConnectors: [
          createMockInMemoryConnector({
            id: 'testPreconfigured',
            actionTypeId: 'my-connector-type',
            secrets: {
              test: 'test1',
            },
            isPreconfigured: true,
            name: 'test',
            config: {
              foo: 'bar',
            },
          }),
        ],
        logger,
        actionTypeRegistry,
        authTypeRegistry,
        unsecuredSavedObjectsClient,
        scopedClusterClient,
        kibanaIndices,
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
          id: '.cases',
          name: 'Cases',
          minimumLicenseRequired: 'platinum',
          supportedFeatureIds: ['alerting'],
          getKibanaPrivileges: () => ['test/create'],
          isSystemActionType: true,
        })
      );

      unsecuredSavedObjectsClient.get.mockResolvedValueOnce(actionTypeIdFromSavedObjectMock());

      await actionsClient.execute({
        actionId: 'testPreconfigured',
        params: {},
      });

      expect(authorization.ensureAuthorized).toHaveBeenCalledWith({
        actionTypeId: 'my-connector-type',
        operation: 'execute',
        additionalPrivileges: [],
      });
    });

    test('pass the params to the actionTypeRegistry when authorizing system actions', async () => {
      const getKibanaPrivileges = jest.fn().mockReturnValue(['test/create']);

      actionsClient = new ActionsClient({
        inMemoryConnectors: [
          createMockInMemoryConnector({
            id: 'system-connector-.cases',
            actionTypeId: '.cases',
            name: 'System action: .cases',
            isSystemAction: true,
          }),
        ],
        logger,
        actionTypeRegistry,
        authTypeRegistry,
        unsecuredSavedObjectsClient,
        scopedClusterClient,
        kibanaIndices,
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
          id: '.cases',
          name: 'Cases',
          minimumLicenseRequired: 'platinum',
          supportedFeatureIds: ['alerting'],
          getKibanaPrivileges,
          isSystemActionType: true,
        })
      );

      unsecuredSavedObjectsClient.get.mockResolvedValueOnce(actionTypeIdFromSavedObjectMock());

      await actionsClient.execute({
        actionId: 'system-connector-.cases',
        params: { foo: 'bar' },
      });

      expect(authorization.ensureAuthorized).toHaveBeenCalledWith({
        actionTypeId: '.cases',
        operation: 'execute',
        additionalPrivileges: ['test/create'],
      });

      expect(getKibanaPrivileges).toHaveBeenCalledWith({ params: { foo: 'bar' } });
    });
  });

  test('calls the actionExecutor with the appropriate parameters', async () => {
    const actionId = uuidv4();
    const actionExecutionId = uuidv4();
    actionExecutor.execute.mockResolvedValue({ status: 'ok', actionId });
    unsecuredSavedObjectsClient.get.mockResolvedValue(actionTypeIdFromSavedObjectMock());
    await expect(
      actionsClient.execute({
        actionId,
        params: {
          name: 'my name',
        },
        source: asHttpRequestExecutionSource(request),
      })
    ).resolves.toMatchObject({ status: 'ok', actionId });

    expect(actionExecutor.execute).toHaveBeenCalledWith({
      actionId,
      request,
      params: {
        name: 'my name',
      },
      connectorTokenClient,
      actionExecutionId,
      source: asHttpRequestExecutionSource(request),
      skipConnectorAccessCheck: true,
    });

    await expect(
      actionsClient.execute({
        actionId,
        params: {
          name: 'my name',
        },
        source: asHttpRequestExecutionSource(request),
        relatedSavedObjects: [
          {
            id: 'some-id',
            typeId: 'some-type-id',
            type: 'some-type',
          },
        ],
      })
    ).resolves.toMatchObject({ status: 'ok', actionId });

    expect(actionExecutor.execute).toHaveBeenCalledWith({
      actionId,
      request,
      params: {
        name: 'my name',
      },
      connectorTokenClient,
      relatedSavedObjects: [
        {
          id: 'some-id',
          typeId: 'some-type-id',
          type: 'some-type',
        },
      ],
      actionExecutionId,
      source: asHttpRequestExecutionSource(request),
      skipConnectorAccessCheck: true,
    });

    await expect(
      actionsClient.execute({
        actionId,
        params: {
          name: 'my name',
        },
        source: asHttpRequestExecutionSource(request),
        relatedSavedObjects: [
          {
            id: 'some-id',
            typeId: 'some-type-id',
            type: 'some-type',
            namespace: 'some-namespace',
          },
        ],
      })
    ).resolves.toMatchObject({ status: 'ok', actionId });

    expect(actionExecutor.execute).toHaveBeenCalledWith({
      actionId,
      request,
      params: {
        name: 'my name',
      },
      connectorTokenClient,
      source: asHttpRequestExecutionSource(request),
      relatedSavedObjects: [
        {
          id: 'some-id',
          typeId: 'some-type-id',
          type: 'some-type',
          namespace: 'some-namespace',
        },
      ],
      actionExecutionId,
      skipConnectorAccessCheck: true,
    });
  });

  test('preconfigured connector takes precedence over saved object connector with same ID', async () => {
    const duplicateConnectorId = 'duplicate-connector-id';

    actionsClient = new ActionsClient({
      inMemoryConnectors: [
        createMockInMemoryConnector({
          id: duplicateConnectorId,
          actionTypeId: 'my-connector-type',
          name: 'Preconfigured Connector',
          isPreconfigured: true,
          config: { url: 'https://preconfigured.example.com' },
        }),
      ],
      logger,
      actionTypeRegistry,
      authTypeRegistry,
      unsecuredSavedObjectsClient,
      scopedClusterClient,
      kibanaIndices,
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

    actionExecutor.execute.mockResolvedValue({ status: 'ok', actionId: duplicateConnectorId });

    await actionsClient.execute({
      actionId: duplicateConnectorId,
      params: { message: 'test' },
      source: asHttpRequestExecutionSource(request),
    });

    // Verify that savedObjectsClient.get was NOT called because preconfigured connector takes precedence
    expect(unsecuredSavedObjectsClient.get).not.toHaveBeenCalled();

    // Verify the actionExecutor was called with the correct connector ID
    expect(actionExecutor.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        actionId: duplicateConnectorId,
      })
    );
  });

  describe('object-level security', () => {
    const connectorDoc = (id: string) => ({
      _index: '.kibana_alerting_cases',
      _id: `action:${id}`,
      found: true as const,
      _source: {
        type: 'action',
        namespaces: ['default'],
        acl: { version: 1, owner: { type: 'user', id: 'u1' }, general: { access: 'none' } },
      },
    });

    const setupOls = (status: AclObjectDecision['status'] = 'allowed') => {
      const scoped = securityServiceMock.createScopedOls();
      const ols = securityServiceMock.createOls();
      ols.asScoped.mockReturnValue(scoped);
      securityService.authz.ols = ols;
      const decision: AclObjectDecision =
        status === 'forbidden' ? { status, operation: 'execute' } : { status };
      scoped.authorizeObjectAccess.mockImplementation(
        async ({ objects }) => new Map(objects.map(({ id }) => [id, decision]))
      );
      return scoped;
    };

    const createClient = (inMemoryConnectors: InMemoryConnector[] = []) =>
      new ActionsClient({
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

    afterEach(() => {
      securityService.authz.ols = null;
    });

    test('does not read ACLs and runs the connector when OLS is off', async () => {
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce(actionTypeIdFromSavedObjectMock());

      await actionsClient.execute({ actionId: 'action-id', params: {} });

      expect(scopedClusterClient.asInternalUser.mget).not.toHaveBeenCalled();
      expect(actionExecutor.execute).toHaveBeenCalled();
    });

    test('runs the connector when OLS allows execute', async () => {
      const scoped = setupOls('allowed');
      scopedClusterClient.asInternalUser.mget.mockResponse({
        docs: [connectorDoc('action-id')],
      });
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce(actionTypeIdFromSavedObjectMock());

      await createClient().execute({ actionId: 'action-id', params: {} });

      expect(scopedClusterClient.asInternalUser.mget).toHaveBeenCalledWith(
        expect.objectContaining({ ids: ['action:action-id'] })
      );
      expect(scoped.authorizeObjectAccess).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'action', operation: 'execute' })
      );
      expect(actionExecutor.execute).toHaveBeenCalled();
    });

    test('tells the executor that the access check already ran', async () => {
      setupOls('allowed');
      scopedClusterClient.asInternalUser.mget.mockResponse({
        docs: [connectorDoc('action-id')],
      });
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce(actionTypeIdFromSavedObjectMock());

      await createClient().execute({ actionId: 'action-id', params: {} });

      expect(scopedClusterClient.asInternalUser.mget).toHaveBeenCalledTimes(1);
      expect(actionExecutor.execute).toHaveBeenCalledWith(
        expect.objectContaining({ actionId: 'action-id', skipConnectorAccessCheck: true })
      );
    });

    test('passes the connector name to the audit event', async () => {
      const scoped = setupOls('allowed');
      scopedClusterClient.asInternalUser.mget.mockResponse({
        docs: [connectorDoc('action-id')],
      });
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce({
        attributes: { actionTypeId: 'my-connector-type', name: 'my connector' },
      } as SavedObject);

      await createClient().execute({ actionId: 'action-id', params: {} });

      expect(scoped.authorizeObjectAccess).toHaveBeenCalledWith(
        expect.objectContaining({
          objects: [expect.objectContaining({ id: 'action-id', name: 'my connector' })],
        })
      );
    });

    test('rejects with 404 and does not run a connector that the caller cannot view', async () => {
      setupOls('not_found');
      scopedClusterClient.asInternalUser.mget.mockResponse({
        docs: [connectorDoc('action-id')],
      });
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce(actionTypeIdFromSavedObjectMock());

      await expect(
        createClient().execute({ actionId: 'action-id', params: {} })
      ).rejects.toMatchObject({ output: { statusCode: 404 } });
      expect(actionExecutor.execute).not.toHaveBeenCalled();
    });

    test('rejects with 403 and does not run a connector without execute access', async () => {
      setupOls('forbidden');
      scopedClusterClient.asInternalUser.mget.mockResponse({
        docs: [connectorDoc('action-id')],
      });
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce(actionTypeIdFromSavedObjectMock());

      await expect(
        createClient().execute({ actionId: 'action-id', params: {} })
      ).rejects.toMatchObject({ output: { statusCode: 403 } });
      expect(actionExecutor.execute).not.toHaveBeenCalled();
    });

    test('does not check preconfigured and system connectors', async () => {
      const scoped = setupOls('not_found');
      const client = createClient([
        createMockInMemoryConnector({
          id: 'preconfigured-id',
          actionTypeId: 'my-connector-type',
          isPreconfigured: true,
          name: 'test',
        }),
        createMockInMemoryConnector({
          id: 'system-id',
          actionTypeId: 'my-connector-type',
          isSystemAction: true,
          name: 'system',
        }),
      ]);

      await client.execute({ actionId: 'preconfigured-id', params: {} });
      await client.execute({ actionId: 'system-id', params: {} });

      expect(scopedClusterClient.asInternalUser.mget).not.toHaveBeenCalled();
      expect(scoped.authorizeObjectAccess).not.toHaveBeenCalled();
      expect(actionExecutor.execute).toHaveBeenCalledTimes(2);
    });

    test('checks feature privileges before it reads any ACL', async () => {
      setupOls();
      authorization.ensureAuthorized.mockRejectedValue(new Error('Unauthorized to execute'));
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce(actionTypeIdFromSavedObjectMock());

      await expect(createClient().execute({ actionId: 'action-id', params: {} })).rejects.toThrow(
        'Unauthorized to execute'
      );
      expect(scopedClusterClient.asInternalUser.mget).not.toHaveBeenCalled();
    });
  });
});

describe('bulkEnqueueExecution()', () => {
  describe('authorization', () => {
    test('ensures user is authorised to execute actions', async () => {
      await actionsClient.bulkEnqueueExecution([
        {
          id: uuidv4(),
          params: {},
          spaceId: DEFAULT_SPACE_ID,
          executionId: '123abc',
          apiKey: null,
          source: asHttpRequestExecutionSource(request),
          actionTypeId: 'my-connector-type',
        },
        {
          id: uuidv4(),
          params: {},
          spaceId: DEFAULT_SPACE_ID,
          executionId: '456def',
          apiKey: null,
          source: asHttpRequestExecutionSource(request),
          actionTypeId: 'my-connector-type',
        },
      ]);
      expect(authorization.ensureAuthorized).toHaveBeenCalledWith({
        actionTypeId: 'my-connector-type',
        operation: 'execute',
      });
    });

    test('throws when user is not authorised to create the type of action', async () => {
      authorization.ensureAuthorized.mockRejectedValue(
        new Error(`Unauthorized to execute all actions`)
      );

      await expect(
        actionsClient.bulkEnqueueExecution([
          {
            id: uuidv4(),
            params: {},
            spaceId: DEFAULT_SPACE_ID,
            executionId: '123abc',
            apiKey: null,
            source: asHttpRequestExecutionSource(request),
            actionTypeId: 'my-connector-type',
          },
          {
            id: uuidv4(),
            params: {},
            spaceId: DEFAULT_SPACE_ID,
            executionId: '456def',
            apiKey: null,
            source: asHttpRequestExecutionSource(request),
            actionTypeId: 'my-connector-type',
          },
        ])
      ).rejects.toMatchInlineSnapshot(`[Error: Unauthorized to execute all actions]`);

      expect(authorization.ensureAuthorized).toHaveBeenCalledWith({
        operation: 'execute',
      });
    });
  });

  test('calls the bulkExecutionEnqueuer with the appropriate parameters', async () => {
    const opts = [
      {
        id: uuidv4(),
        params: {},
        spaceId: DEFAULT_SPACE_ID,
        executionId: '123abc',
        apiKey: null,
        source: asHttpRequestExecutionSource(request),
        actionTypeId: 'my-connector-type',
      },
      {
        id: uuidv4(),
        params: {},
        spaceId: DEFAULT_SPACE_ID,
        executionId: '456def',
        apiKey: null,
        source: asHttpRequestExecutionSource(request),
        actionTypeId: 'my-connector-type',
      },
    ];
    await expect(actionsClient.bulkEnqueueExecution(opts)).resolves.toMatchInlineSnapshot(
      `undefined`
    );

    expect(bulkExecutionEnqueuer).toHaveBeenCalledWith(
      unsecuredSavedObjectsClient,
      opts,
      expect.any(Function)
    );
  });

  describe('object-level security', () => {
    const enqueueAndGetCheck = async () => {
      await actionsClient.bulkEnqueueExecution([
        {
          id: 'action-id',
          params: {},
          spaceId: DEFAULT_SPACE_ID,
          executionId: '123abc',
          apiKey: null,
          source: asHttpRequestExecutionSource(request),
          actionTypeId: 'my-connector-type',
        },
      ]);
      return bulkExecutionEnqueuer.mock.calls[0][2]!;
    };

    const setupOls = (status: AclObjectDecision['status']) => {
      const scoped = securityServiceMock.createScopedOls();
      const ols = securityServiceMock.createOls();
      ols.asScoped.mockReturnValue(scoped);
      securityService.authz.ols = ols;
      const decision: AclObjectDecision =
        status === 'forbidden' ? { status, operation: 'execute' } : { status };
      scoped.authorizeObjectAccess.mockImplementation(
        async ({ objects }) => new Map(objects.map(({ id }) => [id, decision]))
      );
      scopedClusterClient.asInternalUser.mget.mockResponse({
        docs: [
          {
            _index: '.kibana_alerting_cases',
            _id: 'action:action-id',
            found: true,
            _source: { type: 'action', namespaces: ['default'] },
          },
        ],
      });
    };

    afterEach(() => {
      securityService.authz.ols = null;
    });

    test('resolves without reading ACLs when OLS is off', async () => {
      const ensureConnectorsExecutable = await enqueueAndGetCheck();

      await expect(
        ensureConnectorsExecutable([{ id: 'action-id', name: 'my connector' }])
      ).resolves.toBeUndefined();
      expect(scopedClusterClient.asInternalUser.mget).not.toHaveBeenCalled();
    });

    test('resolves when OLS allows execute', async () => {
      setupOls('allowed');
      const ensureConnectorsExecutable = await enqueueAndGetCheck();

      await expect(
        ensureConnectorsExecutable([{ id: 'action-id', name: 'my connector' }])
      ).resolves.toBeUndefined();
      expect(scopedClusterClient.asInternalUser.mget).toHaveBeenCalledWith(
        expect.objectContaining({ ids: ['action:action-id'] })
      );
    });

    test('rejects with 403 when a connector is forbidden', async () => {
      setupOls('forbidden');
      const ensureConnectorsExecutable = await enqueueAndGetCheck();

      await expect(
        ensureConnectorsExecutable([{ id: 'action-id', name: 'my connector' }])
      ).rejects.toMatchObject({
        output: { statusCode: 403 },
      });
    });

    test('rejects with 404 when a connector is hidden', async () => {
      setupOls('not_found');
      const ensureConnectorsExecutable = await enqueueAndGetCheck();

      await expect(
        ensureConnectorsExecutable([{ id: 'action-id', name: 'my connector' }])
      ).rejects.toMatchObject({
        output: { statusCode: 404 },
      });
    });
  });
});

describe('isActionTypeEnabled()', () => {
  const fooActionType: ActionType = getConnectorType({
    id: 'foo',
    name: 'Foo',
    minimumLicenseRequired: 'gold',
    supportedFeatureIds: ['alerting'],
  });

  beforeEach(() => {
    actionTypeRegistry.register(fooActionType);
  });

  test('should call isLicenseValidForActionType of the license state with notifyUsage false by default', () => {
    mockedLicenseState.isLicenseValidForActionType.mockReturnValue({ isValid: true });
    actionsClient.isActionTypeEnabled('foo');
    expect(mockedLicenseState.isLicenseValidForActionType).toHaveBeenCalledWith(fooActionType, {
      notifyUsage: false,
    });
  });

  test('should call isLicenseValidForActionType of the license state with notifyUsage true when specified', () => {
    mockedLicenseState.isLicenseValidForActionType.mockReturnValue({ isValid: true });
    actionsClient.isActionTypeEnabled('foo', { notifyUsage: true });
    expect(mockedLicenseState.isLicenseValidForActionType).toHaveBeenCalledWith(fooActionType, {
      notifyUsage: true,
    });
  });
});

describe('isPreconfigured()', () => {
  test('should return true if the connector is a preconfigured connector', () => {
    actionsClient = new ActionsClient({
      logger,
      actionTypeRegistry,
      authTypeRegistry,
      unsecuredSavedObjectsClient,
      scopedClusterClient,
      kibanaIndices,
      actionExecutor,
      bulkExecutionEnqueuer,
      request,
      authorization: authorization as unknown as ActionsAuthorization,
      inMemoryConnectors: [
        createMockInMemoryConnector({
          id: 'testPreconfigured',
          actionTypeId: 'my-connector-type',
          secrets: {
            test: 'test1',
          },
          isPreconfigured: true,
          name: 'test',
          config: {
            foo: 'bar',
          },
        }),
        createMockInMemoryConnector({
          id: 'system-connector-.cases',
          actionTypeId: '.cases',
          name: 'System action: .cases',
          isSystemAction: true,
        }),
      ],
      connectorTokenClient: new ConnectorTokenClient({
        unsecuredSavedObjectsClient: savedObjectsClientMock.create(),
        encryptedSavedObjectsClient: encryptedSavedObjectsMock.createClient(),
        logger,
        configurationUtilities: actionsConfigMock.create(),
      }),
      getEventLogClient,
      encryptedSavedObjectsClient,
      isESOCanEncrypt,
      getAxiosInstanceWithAuth,
    });

    expect(actionsClient.isPreconfigured('testPreconfigured')).toEqual(true);
  });

  test('should return false if the connector is not preconfigured connector', () => {
    actionsClient = new ActionsClient({
      logger,
      actionTypeRegistry,
      authTypeRegistry,
      unsecuredSavedObjectsClient,
      scopedClusterClient,
      kibanaIndices,
      actionExecutor,
      bulkExecutionEnqueuer,
      request,
      authorization: authorization as unknown as ActionsAuthorization,
      inMemoryConnectors: [
        createMockInMemoryConnector({
          id: 'testPreconfigured',
          actionTypeId: 'my-connector-type',
          secrets: {
            test: 'test1',
          },
          isPreconfigured: true,
          name: 'test',
          config: {
            foo: 'bar',
          },
        }),
        createMockInMemoryConnector({
          id: 'system-connector-.cases',
          actionTypeId: '.cases',
          name: 'System action: .cases',
          isSystemAction: true,
        }),
      ],
      connectorTokenClient: new ConnectorTokenClient({
        unsecuredSavedObjectsClient: savedObjectsClientMock.create(),
        encryptedSavedObjectsClient: encryptedSavedObjectsMock.createClient(),
        logger,
        configurationUtilities: actionsConfigMock.create(),
      }),
      getEventLogClient,
      encryptedSavedObjectsClient,
      isESOCanEncrypt,
      getAxiosInstanceWithAuth,
    });

    expect(actionsClient.isPreconfigured(uuidv4())).toEqual(false);
  });
});

describe('isSystemAction()', () => {
  test('should return true if the connector is a system connectors', () => {
    actionsClient = new ActionsClient({
      logger,
      actionTypeRegistry,
      authTypeRegistry,
      unsecuredSavedObjectsClient,
      scopedClusterClient,
      kibanaIndices,
      actionExecutor,
      bulkExecutionEnqueuer,
      request,
      authorization: authorization as unknown as ActionsAuthorization,
      inMemoryConnectors: [
        createMockInMemoryConnector({
          id: 'testPreconfigured',
          actionTypeId: 'my-connector-type',
          secrets: {
            test: 'test1',
          },
          isPreconfigured: true,
          name: 'test',
          config: {
            foo: 'bar',
          },
        }),
        createMockInMemoryConnector({
          id: 'system-connector-.cases',
          actionTypeId: '.cases',
          name: 'System action: .cases',
          isSystemAction: true,
        }),
      ],
      connectorTokenClient: new ConnectorTokenClient({
        unsecuredSavedObjectsClient: savedObjectsClientMock.create(),
        encryptedSavedObjectsClient: encryptedSavedObjectsMock.createClient(),
        logger,
        configurationUtilities: actionsConfigMock.create(),
      }),
      getEventLogClient,
      encryptedSavedObjectsClient,
      isESOCanEncrypt,
      getAxiosInstanceWithAuth,
    });

    expect(actionsClient.isSystemAction('system-connector-.cases')).toEqual(true);
  });

  test('should return false if connector id is not a system action', () => {
    actionsClient = new ActionsClient({
      logger,
      actionTypeRegistry,
      authTypeRegistry,
      unsecuredSavedObjectsClient,
      scopedClusterClient,
      kibanaIndices,
      actionExecutor,
      bulkExecutionEnqueuer,
      request,
      authorization: authorization as unknown as ActionsAuthorization,
      inMemoryConnectors: [
        createMockInMemoryConnector({
          id: 'testPreconfigured',
          actionTypeId: 'my-connector-type',
          secrets: {
            test: 'test1',
          },
          isPreconfigured: true,
          name: 'test',
          config: {
            foo: 'bar',
          },
        }),
        createMockInMemoryConnector({
          id: 'system-connector-.cases',
          actionTypeId: '.cases',
          name: 'System action: .cases',
          isSystemAction: true,
        }),
      ],
      connectorTokenClient: new ConnectorTokenClient({
        unsecuredSavedObjectsClient: savedObjectsClientMock.create(),
        encryptedSavedObjectsClient: encryptedSavedObjectsMock.createClient(),
        logger,
        configurationUtilities: actionsConfigMock.create(),
      }),
      getEventLogClient,
      encryptedSavedObjectsClient,
      isESOCanEncrypt,
      getAxiosInstanceWithAuth,
    });

    expect(actionsClient.isSystemAction(uuidv4())).toEqual(false);
  });
});

// Turns object-level security on, with one connector that the caller cannot view.
const enableOlsWithHiddenConnector = () => {
  const scopedOls = securityServiceMock.createScopedOls();
  scopedOls.getReadFilter.mockResolvedValue({ term: { 'acl.general.access': 'edit' } });
  const ols = securityServiceMock.createOls();
  ols.asScoped.mockReturnValue(scopedOls);
  securityService.authz.ols = ols;
  scopedClusterClient.asInternalUser.openPointInTime.mockResponse({
    id: 'pit',
    _shards: {} as never,
  });
  scopedClusterClient.asInternalUser.search.mockResponseOnce({
    took: 1,
    timed_out: false,
    _shards: {} as never,
    hits: { hits: [{ _index: '.kibana_alerting_cases', _id: 'action:hidden' }] },
  });
  return scopedOls;
};

// Turns object-level security on with nothing hidden, and moves the clock on during the lookup.
const enableOlsWithSlowLookup = (later: Date) => {
  const scopedOls = securityServiceMock.createScopedOls();
  scopedOls.getReadFilter.mockImplementation(async () => {
    jest.setSystemTime(later);
    return undefined;
  });
  const ols = securityServiceMock.createOls();
  ols.asScoped.mockReturnValue(scopedOls);
  securityService.authz.ols = ols;
};

const getQueryEnd = () => eventLogClient.aggregateEventsWithAuthFilter.mock.calls[0][2]?.end;

describe('getGlobalExecutionLogWithAuth()', () => {
  const executionNamespaces = ['space-1', 'space-2'];
  const executionAuthorizationFilter = nodeBuilder.or([
    nodeBuilder.is('kibana.space_ids', 'space-1'),
    nodeBuilder.is('kibana.space_ids', 'space-2'),
  ]);
  const opts: GetGlobalExecutionLogParams = {
    dateStart: '2023-01-09T08:55:56-08:00',
    dateEnd: '2023-01-10T08:55:56-08:00',
    page: 1,
    perPage: 50,
    sort: [{ timestamp: { order: 'desc' } }],
    namespaces: executionNamespaces,
  };
  const results = {
    aggregations: {
      executionLogAgg: {
        doc_count: 5,
        executionUuid: {
          doc_count_error_upper_bound: 0,
          sum_other_doc_count: 0,
          buckets: [],
        },
        executionUuidCardinality: { doc_count: 5, executionUuidCardinality: { value: 5 } },
      },
    },
    hits: {
      total: { value: 5, relation: 'eq' },
      hits: [],
    } as estypes.SearchHitsMetadata<unknown>,
  };

  beforeEach(() => {
    authorization.getFindAuthorizationFilter.mockResolvedValue({
      filter: executionAuthorizationFilter,
    });
  });

  describe('authorization', () => {
    test('ensures user is authorised to access logs', async () => {
      eventLogClient.aggregateEventsWithAuthFilter.mockResolvedValue(results);

      await actionsClient.getGlobalExecutionLogWithAuth(opts);
      expect(authorization.getFindAuthorizationFilter).toHaveBeenCalledWith({
        namespaces: executionNamespaces,
      });
    });

    test('throws when user is not authorised to access logs', async () => {
      authorization.getFindAuthorizationFilter.mockRejectedValue(
        new Error(`Unauthorized to access logs`)
      );

      await expect(actionsClient.getGlobalExecutionLogWithAuth(opts)).rejects.toMatchInlineSnapshot(
        `[Error: Unauthorized to access logs]`
      );

      expect(authorization.getFindAuthorizationFilter).toHaveBeenCalledWith({
        namespaces: executionNamespaces,
      });
    });
  });

  test('calls the eventLogClient with the appropriate parameters', async () => {
    eventLogClient.aggregateEventsWithAuthFilter.mockResolvedValue(results);

    await expect(actionsClient.getGlobalExecutionLogWithAuth(opts)).resolves.toMatchInlineSnapshot(`
      Object {
        "data": Array [],
        "total": 5,
      }
    `);
    expect(eventLogClient.aggregateEventsWithAuthFilter).toHaveBeenCalledWith(
      'action',
      executionAuthorizationFilter,
      expect.any(Object),
      executionNamespaces,
      true,
      undefined
    );
  });

  describe('object-level security', () => {
    afterEach(() => {
      securityService.authz.ols = null;
    });

    test('leaves out the events of connectors that the caller cannot view', async () => {
      const scopedOls = enableOlsWithHiddenConnector();
      eventLogClient.aggregateEventsWithAuthFilter.mockResolvedValue(results);

      await actionsClient.getGlobalExecutionLogWithAuth(opts);

      expect(scopedOls.getReadFilter).toHaveBeenCalledWith({
        type: 'action',
        spaceIds: executionNamespaces,
      });
      expect(eventLogClient.aggregateEventsWithAuthFilter).toHaveBeenCalledWith(
        'action',
        executionAuthorizationFilter,
        expect.any(Object),
        executionNamespaces,
        true,
        ['hidden']
      );
    });

    test('fails without reading the event log when hidden connectors cannot be read', async () => {
      enableOlsWithHiddenConnector();
      scopedClusterClient.asInternalUser.search.mockReset();
      scopedClusterClient.asInternalUser.search.mockRejectedValue(new Error('search failed'));

      await expect(actionsClient.getGlobalExecutionLogWithAuth(opts)).rejects.toThrow(
        'search failed'
      );
      expect(eventLogClient.aggregateEventsWithAuthFilter).not.toHaveBeenCalled();
    });

    describe('end date', () => {
      const requestTime = new Date('2023-01-10T00:00:00.000Z');
      // `opts.dateEnd` in UTC.
      const requestedEnd = '2023-01-10T16:55:56.000Z';

      beforeEach(() => {
        jest.useFakeTimers({ now: requestTime });
        eventLogClient.aggregateEventsWithAuthFilter.mockResolvedValue(results);
      });

      afterEach(() => {
        jest.useRealTimers();
      });

      test('ends a future range at the request time, even when nothing is hidden', async () => {
        enableOlsWithSlowLookup(new Date('2023-01-10T12:00:00.000Z'));

        await actionsClient.getGlobalExecutionLogWithAuth(opts);

        expect(getQueryEnd()).toBe(requestTime.toISOString());
      });

      test('keeps an end before the request time', async () => {
        enableOlsWithHiddenConnector();
        jest.setSystemTime(new Date('2023-01-11T00:00:00.000Z'));

        await actionsClient.getGlobalExecutionLogWithAuth(opts);

        expect(getQueryEnd()).toBe(requestedEnd);
      });

      test('keeps a future end while object-level security is off', async () => {
        await actionsClient.getGlobalExecutionLogWithAuth(opts);

        expect(getQueryEnd()).toBe(requestedEnd);
      });
    });
  });
});

describe('getGlobalExecutionKpiWithAuth()', () => {
  const executionNamespaces = ['space-1', 'space-2'];
  const executionAuthorizationFilter = nodeBuilder.or([
    nodeBuilder.is('kibana.space_ids', 'space-1'),
    nodeBuilder.is('kibana.space_ids', 'space-2'),
  ]);
  const opts: GetGlobalExecutionKPIParams = {
    dateStart: '2023-01-09T08:55:56-08:00',
    dateEnd: '2023-01-10T08:55:56-08:00',
    namespaces: executionNamespaces,
  };
  const results = {
    aggregations: {
      executionKpiAgg: {
        doc_count: 5,
        executionUuid: {
          doc_count_error_upper_bound: 0,
          sum_other_doc_count: 0,
          buckets: [],
        },
      },
    },
    hits: {
      total: { value: 5, relation: 'eq' },
      hits: [],
    } as estypes.SearchHitsMetadata<unknown>,
  };

  beforeEach(() => {
    authorization.getFindAuthorizationFilter.mockResolvedValue({
      filter: executionAuthorizationFilter,
    });
  });

  describe('authorization', () => {
    test('ensures user is authorised to access kpi', async () => {
      eventLogClient.aggregateEventsWithAuthFilter.mockResolvedValue(results);

      await actionsClient.getGlobalExecutionKpiWithAuth(opts);
      expect(authorization.getFindAuthorizationFilter).toHaveBeenCalledWith({
        namespaces: executionNamespaces,
      });
    });

    test('throws when user is not authorised to access kpi', async () => {
      authorization.getFindAuthorizationFilter.mockRejectedValue(
        new Error(`Unauthorized to access kpi`)
      );

      await expect(actionsClient.getGlobalExecutionKpiWithAuth(opts)).rejects.toMatchInlineSnapshot(
        `[Error: Unauthorized to access kpi]`
      );

      expect(authorization.getFindAuthorizationFilter).toHaveBeenCalledWith({
        namespaces: executionNamespaces,
      });
    });
  });

  test('calls the eventLogClient with the appropriate parameters', async () => {
    eventLogClient.aggregateEventsWithAuthFilter.mockResolvedValue(results);

    await expect(actionsClient.getGlobalExecutionKpiWithAuth(opts)).resolves.toMatchInlineSnapshot(`
      Object {
        "failure": 0,
        "success": 0,
        "unknown": 0,
        "warning": 0,
      }
    `);
    expect(eventLogClient.aggregateEventsWithAuthFilter).toHaveBeenCalledWith(
      'action',
      executionAuthorizationFilter,
      expect.any(Object),
      executionNamespaces,
      true,
      undefined
    );
  });

  describe('object-level security', () => {
    afterEach(() => {
      securityService.authz.ols = null;
    });

    test('leaves out the events of connectors that the caller cannot view', async () => {
      const scopedOls = enableOlsWithHiddenConnector();
      eventLogClient.aggregateEventsWithAuthFilter.mockResolvedValue(results);

      await actionsClient.getGlobalExecutionKpiWithAuth(opts);

      expect(scopedOls.getReadFilter).toHaveBeenCalledWith({
        type: 'action',
        spaceIds: executionNamespaces,
      });
      expect(eventLogClient.aggregateEventsWithAuthFilter).toHaveBeenCalledWith(
        'action',
        executionAuthorizationFilter,
        expect.any(Object),
        executionNamespaces,
        true,
        ['hidden']
      );
    });

    test('fails without reading the event log when hidden connectors cannot be read', async () => {
      enableOlsWithHiddenConnector();
      scopedClusterClient.asInternalUser.search.mockReset();
      scopedClusterClient.asInternalUser.search.mockRejectedValue(new Error('search failed'));

      await expect(actionsClient.getGlobalExecutionKpiWithAuth(opts)).rejects.toThrow(
        'search failed'
      );
      expect(eventLogClient.aggregateEventsWithAuthFilter).not.toHaveBeenCalled();
    });

    describe('end date', () => {
      const requestTime = new Date('2023-01-10T00:00:00.000Z');
      // `opts.dateEnd` in UTC.
      const requestedEnd = '2023-01-10T16:55:56.000Z';

      beforeEach(() => {
        jest.useFakeTimers({ now: requestTime });
        eventLogClient.aggregateEventsWithAuthFilter.mockResolvedValue(results);
      });

      afterEach(() => {
        jest.useRealTimers();
      });

      test('ends a future range at the request time, even when nothing is hidden', async () => {
        enableOlsWithSlowLookup(new Date('2023-01-10T12:00:00.000Z'));

        await actionsClient.getGlobalExecutionKpiWithAuth(opts);

        expect(getQueryEnd()).toBe(requestTime.toISOString());
      });

      test('keeps an end before the request time', async () => {
        enableOlsWithHiddenConnector();
        jest.setSystemTime(new Date('2023-01-11T00:00:00.000Z'));

        await actionsClient.getGlobalExecutionKpiWithAuth(opts);

        expect(getQueryEnd()).toBe(requestedEnd);
      });

      test('keeps a future end while object-level security is off', async () => {
        await actionsClient.getGlobalExecutionKpiWithAuth(opts);

        expect(getQueryEnd()).toBe(requestedEnd);
      });
    });
  });
});
