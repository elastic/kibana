/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { KibanaRequest } from '@kbn/core/server';
import { z } from '@kbn/zod/v4';
import { ActionExecutor } from './action_executor';
import { actionTypeRegistryMock } from '../action_type_registry.mock';
import { encryptedSavedObjectsMock } from '@kbn/encrypted-saved-objects-plugin/server/mocks';
import {
  httpServerMock,
  loggingSystemMock,
  analyticsServiceMock,
  securityServiceMock,
} from '@kbn/core/server/mocks';
import { eventLoggerMock } from '@kbn/event-log-plugin/server/mocks';
import { auditLoggerMock } from '@kbn/security-plugin/server/audit/mocks';
import { asSpaceId } from '@kbn/core-spaces-common';
import { spacesServiceMock } from '@kbn/spaces-plugin/server/spaces_service/spaces_service.mock';
import type { ActionType as ConnectorType, ActionTypeExecutorRawResult } from '../types';
import { ConnectorUsageCollector } from '../types';
import { actionsAuthorizationMock, actionsMock } from '../mocks';
import {
  ActionExecutionSourceType,
  asBackgroundTaskExecutionSource,
  asHttpRequestExecutionSource,
  asSavedObjectExecutionSource,
  isSavedObjectExecutionSource,
} from './action_execution_source';
import { finished } from 'stream/promises';
import { PassThrough } from 'stream';
import { TaskErrorSource } from '@kbn/task-manager-plugin/common';
import {
  createRetryableError,
  createTaskRunError,
  getErrorSource,
} from '@kbn/task-manager-plugin/server/task_running';
import { ConnectorAuthorizationError } from '@kbn/connector-specs';
import { SpecVersionUnavailableError } from './errors';
import { ACTION_TYPE_SOURCES } from '@kbn/actions-types';
import { GEN_AI_TOKEN_COUNT_EVENT } from './event_based_telemetry';
import { IN_MEMORY_CONNECTOR_REVISION } from './single_file_connectors/build_client_lease_key';
import type { ConnectorRateLimiter } from './connector_rate_limiter';
import {
  connectorAuthCounter,
  connectorExecuteCounter,
  connectorExecuteDuration,
} from './connector_metrics';
import { createMockInMemoryConnector } from '../application/connector/mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import { ActionTypeRegistry } from '../action_type_registry';
import { actionsConfigMock } from '../actions_config.mock';
import { inMemoryMetricsMock } from '../monitoring/in_memory_metrics.mock';
import { licenseStateMock } from './license_state.mock';
import { TaskRunnerFactory } from './task_runner_factory';

const mockRateLimiterLog = jest.fn();
const mockRateLimiterIsRateLimited = jest.fn().mockReturnValue(false);

const connectorRateLimiter = {
  logsByConnectors: new Map([]),
  log: mockRateLimiterLog,
  isRateLimited: mockRateLimiterIsRateLimited,
} as unknown as ConnectorRateLimiter;

const actionExecutor = new ActionExecutor({ isESOCanEncrypt: true, connectorRateLimiter });
const services = actionsMock.createServices();
const unsecuredServices = actionsMock.createUnsecuredServices();

const encryptedSavedObjectsClient = encryptedSavedObjectsMock.createClient();
const connectorTypeRegistry = actionTypeRegistryMock.create();
const eventLogger = eventLoggerMock.create();

const CONNECTOR_ID = '1';
const ACTION_EXECUTION_ID = '2';
const ACTION_PARAMS = { foo: true };
const SOURCE = { type: ActionExecutionSourceType.HTTP_REQUEST, source: 'test' };

const executeUnsecuredParams = {
  actionExecutionId: ACTION_EXECUTION_ID,
  actionId: CONNECTOR_ID,
  params: ACTION_PARAMS,
  spaceId: asSpaceId('some-namespace'),
};

const executeParams = {
  actionExecutionId: ACTION_EXECUTION_ID,
  actionId: CONNECTOR_ID,
  params: ACTION_PARAMS,
  executionId: '123abc',
  request: { spaceId: asSpaceId('some-namespace') } as KibanaRequest,
  source: SOURCE,
};

const spacesMock = spacesServiceMock.createStartContract();
const loggerMock: ReturnType<typeof loggingSystemMock.createLogger> =
  loggingSystemMock.createLogger();
const securityMockStart = securityServiceMock.createStart();

const authorizationMock = actionsAuthorizationMock.create();
const getActionsAuthorizationWithRequest = jest.fn();
const KIBANA_VERSION = '9.5.0';
const actionExecutorInitializationParams = {
  logger: loggerMock,
  kibanaVersion: KIBANA_VERSION,
  spaces: spacesMock,
  security: securityMockStart,
  getServices: () => services,
  getUnsecuredServices: () => unsecuredServices,
  actionTypeRegistry: connectorTypeRegistry,
  analyticsService: analyticsServiceMock.createAnalyticsServiceStart(),
  encryptedSavedObjectsClient,
  eventLogger,
  getActionsAuthorizationWithRequest,
  getCurrentUserProfileIdFromAPIKey: jest.fn().mockResolvedValue(undefined),
  inMemoryConnectors: [
    createMockInMemoryConnector({
      id: 'preconfigured',
      name: 'Preconfigured',
      actionTypeId: 'test',
      config: {
        bar: 'preconfigured',
      },
      secrets: {
        apiKey: 'abc',
      },
      isPreconfigured: true,
    }),
    createMockInMemoryConnector({
      id: 'preconfigured-dual-off',
      name: 'Preconfigured dual, outbound off',
      actionTypeId: '.slack2',
      config: { outboundEnabled: false },
      secrets: {},
      isPreconfigured: true,
    }),
    createMockInMemoryConnector({
      actionTypeId: '.cases',
      config: {},
      id: 'system-connector-.cases',
      name: 'System action: .cases',
      secrets: {},
    }),
  ],
};
actionExecutor.initialize(actionExecutorInitializationParams);

const connectorType: jest.Mocked<ConnectorType> = {
  id: 'test',
  name: 'Test',
  minimumLicenseRequired: 'basic',
  supportedFeatureIds: ['alerting'],
  validate: {
    config: { schema: z.object({ bar: z.boolean() }) },
    secrets: { schema: z.object({ baz: z.boolean() }) },
    params: { schema: z.object({ foo: z.boolean() }) },
  },
  executor: jest.fn(),
};

const connectorTypeWithGlobalHeaders: jest.Mocked<ConnectorType> = {
  id: 'test-with-global-headers',
  name: 'Test with Global Headers',
  minimumLicenseRequired: 'basic',
  supportedFeatureIds: ['alerting'],
  validate: {
    config: { schema: z.object({ bar: z.boolean() }) },
    secrets: { schema: z.object({ baz: z.boolean() }) },
    params: { schema: z.object({ foo: z.boolean() }) },
  },
  executor: jest.fn(),
  globalAuthHeaders: {
    'x-custom-header': 'custom-header-value',
  },
};

const systemConnectorType: jest.Mocked<ConnectorType> = {
  id: '.cases',
  name: 'Cases',
  minimumLicenseRequired: 'platinum',
  supportedFeatureIds: ['alerting'],
  isSystemActionType: true,
  validate: {
    config: { schema: z.any() },
    secrets: { schema: z.any() },
    params: { schema: z.any() },
  },
  executor: jest.fn(),
};

const subFeatureConnectorType: jest.Mocked<ConnectorType> = {
  id: 'test.sub-feature-action',
  name: 'Test',
  minimumLicenseRequired: 'platinum',
  supportedFeatureIds: ['siem'],
  subFeature: 'endpointSecurity',
  validate: {
    config: { schema: z.any() },
    secrets: { schema: z.any() },
    params: { schema: z.any() },
  },
  executor: jest.fn(),
};

const connectorSavedObject = {
  id: CONNECTOR_ID,
  type: 'action',
  attributes: {
    name: '1',
    actionTypeId: 'test',
    config: {
      bar: true,
    },
    secrets: {
      baz: true,
    },
    isMissingSecrets: false,
  },
  references: [],
};

const subFeatureConnectorSavedObject = {
  ...connectorSavedObject,
  attributes: {
    ...connectorSavedObject.attributes,
    config: {},
    secrets: {},
    actionTypeId: 'test.sub-feature-action',
  },
};

interface ActionUsage {
  request_body_bytes: number;
}

const getBaseExecuteStartEventLogDoc = (unsecured: boolean) => {
  return {
    event: {
      action: 'execute-start',
      kind: 'action',
    },
    kibana: {
      action: {
        execution: {
          ...(unsecured ? {} : { source: 'http_request' }),
          uuid: ACTION_EXECUTION_ID,
        },
        id: CONNECTOR_ID,
        name: '1',
        type_id: 'test',
      },
      ...(unsecured
        ? {}
        : {
            alert: {
              rule: {
                execution: {
                  uuid: '123abc',
                },
              },
            },
          }),
      saved_objects: [
        {
          id: '1',
          namespace: 'some-namespace',
          rel: 'primary',
          type: 'action',
          type_id: 'test',
        },
      ],
      space_ids: ['some-namespace'],
    },
    message: 'action started: test:1: 1',
  };
};

const getBaseExecuteEventLogDoc = (
  unsecured: boolean,
  actionUsage: ActionUsage = { request_body_bytes: 0 }
) => {
  const base = getBaseExecuteStartEventLogDoc(unsecured);
  return {
    ...base,
    kibana: {
      ...base.kibana,
      action: {
        ...base.kibana.action,
        execution: {
          ...base.kibana.action.execution,
          usage: actionUsage,
        },
      },
    },
    event: {
      ...base.event,
      action: 'execute',
      outcome: 'success',
    },
    message: 'action executed: test:1: 1',
    user: {
      ...(unsecured
        ? {}
        : {
            id: '123',
            name: 'coolguy',
          }),
    },
  };
};

const mockGetRequestBodyByte = jest.spyOn(ConnectorUsageCollector.prototype, 'getRequestBodyByte');
const mockRealm = { name: 'default_native', type: 'native' };
const mockUser = {
  authentication_realm: mockRealm,
  authentication_provider: mockRealm,
  authentication_type: 'realm',
  lookup_realm: mockRealm,
  elastic_cloud_user: true,
  enabled: true,
  profile_uid: '123',
  roles: ['superuser'],
  username: 'coolguy',
  http_authentication_scheme: null,
};

beforeEach(() => {
  jest.resetAllMocks();
  jest.clearAllMocks();
  mockGetRequestBodyByte.mockReturnValue(0);
  loggerMock.get.mockImplementation(() => loggerMock);
  securityMockStart.authc.getCurrentUser.mockImplementation(() => mockUser);

  getActionsAuthorizationWithRequest.mockReturnValue(authorizationMock);
});

describe('Action Executor', () => {
  test('passes saved-object version to connector executors', async () => {
    encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce({
      ...connectorSavedObject,
      version: 'WzEsMV0=',
    });
    connectorTypeRegistry.get.mockReturnValueOnce({
      ...connectorType,
      source: ACTION_TYPE_SOURCES.spec,
    });

    await actionExecutor.execute(executeParams);

    expect(connectorType.executor).toHaveBeenCalledWith(
      expect.objectContaining({
        connectorVersion: 'WzEsMV0=',
      })
    );
    expect(connectorType.executor).not.toHaveBeenCalledWith(
      expect.objectContaining({ spaceId: expect.anything() })
    );
  });

  test('passes the in-memory revision sentinel for preconfigured spec connectors', async () => {
    connectorTypeRegistry.get.mockReturnValueOnce({
      ...connectorType,
      source: ACTION_TYPE_SOURCES.spec,
      validate: {
        config: { schema: z.object({ bar: z.string() }) },
        secrets: { schema: z.object({ apiKey: z.string() }) },
        params: { schema: z.object({ foo: z.boolean() }) },
      },
    });

    // A preconfigured connector has no saved object, so it has no version. Without an explicit
    // sentinel the executor would reject it as a missing-version framework error.
    await actionExecutor.execute({ ...executeParams, actionId: 'preconfigured' });

    expect(connectorType.executor).toHaveBeenCalledWith(
      expect.objectContaining({ connectorVersion: IN_MEMORY_CONNECTOR_REVISION })
    );
    expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).not.toHaveBeenCalled();
  });

  test('passes saved-object version to non-spec connector executors', async () => {
    encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce({
      ...connectorSavedObject,
      version: 'WzEsMV0=',
    });
    connectorTypeRegistry.get.mockReturnValueOnce(connectorType);

    await actionExecutor.execute(executeParams);

    expect(connectorType.executor).toHaveBeenCalledWith(
      expect.objectContaining({ connectorVersion: 'WzEsMV0=' })
    );
  });

  for (const executeUnsecure of [false, true]) {
    const label = executeUnsecure ? 'executes unsecured' : 'executes';

    test(`successfully ${label}`, async () => {
      mockGetRequestBodyByte.mockReturnValue(300);
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        connectorSavedObject
      );
      connectorTypeRegistry.get.mockReturnValueOnce(connectorType);

      if (executeUnsecure) {
        await actionExecutor.executeUnsecured(executeUnsecuredParams);
      } else {
        await actionExecutor.execute(executeParams);
      }

      if (executeUnsecure) {
        expect(securityMockStart.authc.getCurrentUser).not.toHaveBeenCalled();
      } else {
        expect(securityMockStart.authc.getCurrentUser).toHaveBeenCalled();
      }

      expect(connectorTypeRegistry.isSystemActionType).toHaveBeenCalled();
      expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).toHaveBeenCalledWith(
        'action',
        CONNECTOR_ID,
        { namespace: 'some-namespace' }
      );
      expect(authorizationMock.ensureAuthorized).not.toHaveBeenCalled();

      expect(connectorTypeRegistry.get).toHaveBeenCalledWith('test', undefined, {
        requireMajorOne: true,
      });
      expect(connectorTypeRegistry.isActionExecutable).toHaveBeenCalledWith(CONNECTOR_ID, 'test', {
        notifyUsage: true,
      });

      expect(connectorType.executor).toHaveBeenCalledWith({
        actionId: CONNECTOR_ID,
        services: expect.anything(),
        config: {
          bar: true,
        },
        secrets: {
          baz: true,
        },
        params: { foo: true },
        logger: loggerMock,
        connectorUsageCollector: expect.any(ConnectorUsageCollector),
        profileUid: executeUnsecure ? undefined : mockUser?.profile_uid,
        ...(executeUnsecure ? {} : { source: SOURCE }),
        signal: undefined,
      });

      expect(loggerMock.debug).toHaveBeenCalledWith('executing action test:1: 1', {
        labels: {
          actionId: '1',
          actionLabel: 'test:1: 1',
          actionTypeId: 'test',
          spaceId: 'some-namespace',
        },
      });
      expect(eventLogger.logEvent).toHaveBeenCalledTimes(2);

      const execStartDoc = getBaseExecuteStartEventLogDoc(executeUnsecure);
      const execDoc = getBaseExecuteEventLogDoc(executeUnsecure, { request_body_bytes: 300 });

      expect(eventLogger.logEvent).toHaveBeenNthCalledWith(1, execStartDoc);
      expect(eventLogger.logEvent).toHaveBeenNthCalledWith(2, execDoc);

      expect(mockRateLimiterLog).toHaveBeenCalledTimes(1);
      expect(mockRateLimiterLog).toHaveBeenCalledWith('test');
    });

    test(`successfully  ${label} with any defined auth headers`, async () => {
      mockGetRequestBodyByte.mockReturnValue(300);
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        connectorSavedObject
      );
      connectorTypeRegistry.get.mockReturnValueOnce(connectorTypeWithGlobalHeaders);

      if (executeUnsecure) {
        await actionExecutor.executeUnsecured(executeUnsecuredParams);
      } else {
        await actionExecutor.execute(executeParams);
      }

      expect(connectorTypeWithGlobalHeaders.executor).toHaveBeenCalledWith({
        actionId: CONNECTOR_ID,
        services: expect.anything(),
        config: {
          bar: true,
        },
        secrets: {
          baz: true,
        },
        params: { foo: true },
        logger: loggerMock,
        connectorUsageCollector: expect.any(ConnectorUsageCollector),
        globalAuthHeaders: {
          'x-custom-header': 'custom-header-value',
        },
        profileUid: executeUnsecure ? undefined : mockUser?.profile_uid,
        ...(executeUnsecure ? {} : { source: SOURCE }),
        signal: undefined,
      });
    });

    if (!executeUnsecure) {
      test(`successfully ${label} with abort signal`, async () => {
        mockGetRequestBodyByte.mockReturnValue(300);
        encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
          connectorSavedObject
        );
        connectorTypeRegistry.get.mockReturnValueOnce(connectorType);

        const abortController = new AbortController();
        const executeParamsWithSignal = {
          ...executeParams,
          signal: abortController.signal,
        };

        await actionExecutor.execute(executeParamsWithSignal);

        expect(connectorType.executor).toHaveBeenCalledWith(
          expect.objectContaining({
            actionId: CONNECTOR_ID,
            services: expect.anything(),
            config: {
              bar: true,
            },
            secrets: {
              baz: true,
            },
            params: { foo: true },
            logger: loggerMock,
            connectorUsageCollector: expect.any(ConnectorUsageCollector),
            source: SOURCE,
            signal: abortController.signal,
          })
        );
      });
    }

    for (const executionSource of [
      {
        name: `http`,
        sourceType: `http_request`,
        source: asHttpRequestExecutionSource(httpServerMock.createKibanaRequest()),
      },
      {
        name: `saved_object`,
        sourceType: `alert`,
        source: asSavedObjectExecutionSource({
          id: '573891ae-8c48-49cb-a197-0cd5ec34a88b',
          type: 'alert',
        }),
      },
      {
        name: `background_task`,
        sourceType: `background_task`,
        source: asBackgroundTaskExecutionSource({ taskId: 'task:123', taskType: 'taskType' }),
      },
    ]) {
      test(`successfully ${label} with ${executionSource.name} source`, async () => {
        encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
          connectorSavedObject
        );
        connectorTypeRegistry.get.mockReturnValueOnce(connectorType);

        if (executeUnsecure) {
          await actionExecutor.executeUnsecured({
            ...executeUnsecuredParams,
            source: executionSource.source,
          });
        } else {
          await actionExecutor.execute({ ...executeParams, source: executionSource.source });
        }

        expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).toHaveBeenCalledWith(
          'action',
          CONNECTOR_ID,
          { namespace: 'some-namespace' }
        );

        expect(connectorTypeRegistry.get).toHaveBeenCalledWith('test', undefined, {
          requireMajorOne: true,
        });
        expect(connectorTypeRegistry.isActionExecutable).toHaveBeenCalledWith(
          CONNECTOR_ID,
          'test',
          {
            notifyUsage: true,
          }
        );

        expect(connectorType.executor).toHaveBeenCalledWith({
          actionId: CONNECTOR_ID,
          services: expect.anything(),
          config: {
            bar: true,
          },
          secrets: {
            baz: true,
          },
          params: { foo: true },
          logger: loggerMock,
          source: executionSource.source,
          connectorUsageCollector: expect.any(ConnectorUsageCollector),
          profileUid: executeUnsecure ? undefined : mockUser?.profile_uid,
        });

        expect(loggerMock.debug).toHaveBeenCalledWith('executing action test:1: 1', {
          labels: {
            actionId: '1',
            actionLabel: 'test:1: 1',
            actionTypeId: 'test',
            spaceId: 'some-namespace',
          },
        });
        expect(eventLogger.logEvent).toHaveBeenCalledTimes(2);

        const execStartDoc = getBaseExecuteStartEventLogDoc(executeUnsecure);
        const execDoc = getBaseExecuteEventLogDoc(executeUnsecure);

        expect(eventLogger.logEvent).toHaveBeenNthCalledWith(1, {
          ...execStartDoc,
          ...(isSavedObjectExecutionSource(executionSource.source) &&
          executionSource.source.source.type === 'alert'
            ? { rule: { id: executionSource.source.source.id } }
            : {}),
          kibana: {
            ...execStartDoc.kibana,
            action: {
              ...execStartDoc.kibana.action,
              execution: {
                ...execStartDoc.kibana.action.execution,
                source: executionSource.sourceType,
              },
            },
          },
        });
        expect(eventLogger.logEvent).toHaveBeenNthCalledWith(2, {
          ...execDoc,
          ...(isSavedObjectExecutionSource(executionSource.source) &&
          executionSource.source.source.type === 'alert'
            ? { rule: { id: executionSource.source.source.id } }
            : {}),
          kibana: {
            ...execDoc.kibana,

            action: {
              ...execDoc.kibana.action,
              execution: {
                ...execDoc.kibana.action.execution,
                source: executionSource.sourceType,
              },
            },
          },
        });
      });
    }

    test(`successfully ${label} with preconfigured connector`, async () => {
      connectorTypeRegistry.get.mockReturnValueOnce({
        ...connectorType,
        validate: {
          config: { schema: z.object({ bar: z.string() }) },
          secrets: { schema: z.object({ apiKey: z.string() }) },
          params: { schema: z.object({ foo: z.boolean() }) },
        },
      });

      if (executeUnsecure) {
        await actionExecutor.executeUnsecured({
          ...executeUnsecuredParams,
          actionId: 'preconfigured',
        });
      } else {
        await actionExecutor.execute({ ...executeParams, actionId: 'preconfigured' });
      }

      expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).not.toHaveBeenCalled();

      expect(connectorTypeRegistry.get).toHaveBeenCalledWith('test', undefined, {
        requireMajorOne: true,
      });
      expect(connectorTypeRegistry.isActionExecutable).toHaveBeenCalledWith(
        'preconfigured',
        'test',
        {
          notifyUsage: true,
        }
      );

      expect(connectorType.executor).toHaveBeenCalledWith({
        actionId: 'preconfigured',
        services: expect.anything(),
        config: {
          bar: 'preconfigured',
        },
        secrets: {
          apiKey: 'abc',
        },
        params: { foo: true },
        logger: loggerMock,
        connectorUsageCollector: expect.any(ConnectorUsageCollector),
        profileUid: executeUnsecure ? undefined : mockUser?.profile_uid,
        ...(executeUnsecure ? {} : { source: SOURCE }),
        connectorVersion: IN_MEMORY_CONNECTOR_REVISION,
      });

      expect(loggerMock.debug).toHaveBeenCalledWith(
        'executing action test:preconfigured: Preconfigured',
        {
          labels: {
            actionId: 'preconfigured',
            actionLabel: 'test:preconfigured: Preconfigured',
            actionTypeId: 'test',
            spaceId: 'some-namespace',
          },
        }
      );
      expect(eventLogger.logEvent).toHaveBeenCalledTimes(2);

      const execStartDoc = getBaseExecuteStartEventLogDoc(executeUnsecure);
      const execDoc = getBaseExecuteEventLogDoc(executeUnsecure);

      expect(eventLogger.logEvent).toHaveBeenNthCalledWith(1, {
        ...execStartDoc,
        kibana: {
          ...execStartDoc.kibana,
          action: {
            ...execStartDoc.kibana.action,
            id: 'preconfigured',
            name: 'Preconfigured',
          },
          saved_objects: [
            {
              id: 'preconfigured',
              namespace: 'some-namespace',
              rel: 'primary',
              type: 'action',
              type_id: 'test',
              space_agnostic: true,
            },
          ],
        },
        message: 'action started: test:preconfigured: Preconfigured',
      });
      expect(eventLogger.logEvent).toHaveBeenNthCalledWith(2, {
        ...execDoc,
        kibana: {
          ...execDoc.kibana,
          action: {
            ...execDoc.kibana.action,
            id: 'preconfigured',
            name: 'Preconfigured',
          },
          saved_objects: [
            {
              id: 'preconfigured',
              namespace: 'some-namespace',
              rel: 'primary',
              type: 'action',
              type_id: 'test',
              space_agnostic: true,
            },
          ],
        },
        message: 'action executed: test:preconfigured: Preconfigured',
      });
    });

    test(`${label} with system connector`, async () => {
      connectorTypeRegistry.get.mockReturnValueOnce(systemConnectorType);
      connectorTypeRegistry.isSystemActionType.mockReturnValueOnce(true);

      if (executeUnsecure) {
        const result = await actionExecutor.executeUnsecured({
          ...executeUnsecuredParams,
          actionId: 'system-connector-.cases',
        });
        expect(result).toEqual({
          actionId: 'system-connector-.cases',
          errorSource: 'user',
          message: 'Cannot execute unsecured system action',
          retry: false,
          status: 'error',
        });

        expect(systemConnectorType.executor).not.toHaveBeenCalled();
      } else {
        await actionExecutor.execute({ ...executeParams, actionId: 'system-connector-.cases' });

        expect(systemConnectorType.executor).toHaveBeenCalledWith({
          actionId: 'system-connector-.cases',
          services: expect.anything(),
          config: {},
          secrets: {},
          params: { foo: true },
          logger: loggerMock,
          request: executeParams.request,
          connectorUsageCollector: expect.any(ConnectorUsageCollector),
          profileUid: executeUnsecure ? undefined : mockUser?.profile_uid,
          ...(executeUnsecure ? {} : { source: SOURCE }),
          connectorVersion: IN_MEMORY_CONNECTOR_REVISION,
        });
      }

      expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).not.toHaveBeenCalled();
      expect(connectorTypeRegistry.get).toHaveBeenCalledWith('.cases', undefined, {
        requireMajorOne: true,
      });
      expect(connectorTypeRegistry.isActionExecutable).toHaveBeenCalledWith(
        'system-connector-.cases',
        '.cases',
        {
          notifyUsage: true,
        }
      );
      expect(loggerMock.debug).toHaveBeenCalledWith(
        'executing action .cases:system-connector-.cases: System action: .cases',
        {
          labels: {
            actionId: 'system-connector-.cases',
            actionLabel: '.cases:system-connector-.cases: System action: .cases',
            actionTypeId: '.cases',
            spaceId: 'some-namespace',
          },
        }
      );
      expect(eventLogger.logEvent).toHaveBeenCalledTimes(2);

      const execStartDoc = getBaseExecuteStartEventLogDoc(executeUnsecure);
      const execDoc = getBaseExecuteEventLogDoc(executeUnsecure);

      expect(eventLogger.logEvent).toHaveBeenNthCalledWith(1, {
        ...execStartDoc,
        kibana: {
          ...execStartDoc.kibana,
          action: {
            ...execStartDoc.kibana.action,
            id: 'system-connector-.cases',
            name: 'System action: .cases',
            type_id: '.cases',
          },
          saved_objects: [
            {
              id: 'system-connector-.cases',
              namespace: 'some-namespace',
              rel: 'primary',
              type: 'action',
              type_id: '.cases',
              space_agnostic: true,
            },
          ],
        },
        message: 'action started: .cases:system-connector-.cases: System action: .cases',
      });
      expect(eventLogger.logEvent).toHaveBeenNthCalledWith(2, {
        ...execDoc,
        ...(executeUnsecure
          ? { error: { message: `Cannot execute unsecured system action` } }
          : {}),
        event: {
          ...execDoc.event,
          outcome: executeUnsecure ? 'failure' : 'success',
        },
        kibana: {
          ...execDoc.kibana,
          action: {
            ...execDoc.kibana.action,
            id: 'system-connector-.cases',
            name: 'System action: .cases',
            type_id: '.cases',
          },
          saved_objects: [
            {
              id: 'system-connector-.cases',
              namespace: 'some-namespace',
              rel: 'primary',
              type: 'action',
              type_id: '.cases',
              space_agnostic: true,
            },
          ],
        },
        message: `action ${
          executeUnsecure ? 'execution failure' : 'executed'
        }: .cases:system-connector-.cases: System action: .cases`,
      });
    });

    test(`${label} with sub-feature connector`, async () => {
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        subFeatureConnectorSavedObject
      );
      connectorTypeRegistry.get.mockReturnValueOnce(subFeatureConnectorType);
      connectorTypeRegistry.hasSubFeature.mockReturnValueOnce(true);

      if (executeUnsecure) {
        await actionExecutor.executeUnsecured(executeUnsecuredParams);
      } else {
        await actionExecutor.execute(executeParams);
      }

      if (executeUnsecure) {
        expect(connectorTypeRegistry.hasSubFeature).not.toHaveBeenCalled();
      } else {
        expect(connectorTypeRegistry.hasSubFeature).toHaveBeenCalled();
        expect(authorizationMock.ensureAuthorized).toHaveBeenCalled();
      }

      expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).toHaveBeenCalledWith(
        'action',
        CONNECTOR_ID,
        { namespace: 'some-namespace' }
      );

      expect(connectorTypeRegistry.get).toHaveBeenCalledWith('test.sub-feature-action', undefined, {
        requireMajorOne: true,
      });
      expect(connectorTypeRegistry.isActionExecutable).toHaveBeenCalledWith(
        CONNECTOR_ID,
        'test.sub-feature-action',
        {
          notifyUsage: true,
        }
      );

      expect(subFeatureConnectorType.executor).toHaveBeenCalledWith({
        actionId: CONNECTOR_ID,
        services: expect.anything(),
        config: {},
        secrets: {},
        params: { foo: true },
        logger: loggerMock,
        connectorUsageCollector: expect.any(ConnectorUsageCollector),
        profileUid: executeUnsecure ? undefined : mockUser?.profile_uid,
        ...(executeUnsecure ? {} : { source: SOURCE }),
      });

      expect(loggerMock.debug).toHaveBeenCalledWith(
        'executing action test.sub-feature-action:1: 1',
        {
          labels: {
            actionId: '1',
            actionLabel: 'test.sub-feature-action:1: 1',
            actionTypeId: 'test.sub-feature-action',
            spaceId: 'some-namespace',
          },
        }
      );
      expect(eventLogger.logEvent).toHaveBeenCalledTimes(2);

      const execStartDoc = getBaseExecuteStartEventLogDoc(executeUnsecure);
      const execDoc = getBaseExecuteEventLogDoc(executeUnsecure);

      expect(eventLogger.logEvent).toHaveBeenNthCalledWith(1, {
        ...execStartDoc,
        kibana: {
          ...execStartDoc.kibana,
          action: {
            ...execStartDoc.kibana.action,
            type_id: 'test.sub-feature-action',
          },
          saved_objects: [
            {
              id: '1',
              namespace: 'some-namespace',
              rel: 'primary',
              type: 'action',
              type_id: 'test.sub-feature-action',
            },
          ],
        },
        message: 'action started: test.sub-feature-action:1: 1',
      });
      expect(eventLogger.logEvent).toHaveBeenNthCalledWith(2, {
        ...execDoc,
        kibana: {
          ...execDoc.kibana,
          action: {
            ...execDoc.kibana.action,
            type_id: 'test.sub-feature-action',
          },
          saved_objects: [
            {
              id: '1',
              namespace: 'some-namespace',
              rel: 'primary',
              type: 'action',
              type_id: 'test.sub-feature-action',
            },
          ],
        },
        message: 'action executed: test.sub-feature-action:1: 1',
      });
    });

    test(`${label} should return error status with error message when executor returns an error`, async () => {
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        connectorSavedObject
      );
      connectorTypeRegistry.get.mockReturnValueOnce({
        ...connectorType,
        executor: jest.fn().mockReturnValue({
          actionId: 'test',
          status: 'error',
          message: 'test error message',
          retry: true,
        }),
      });

      const result = executeUnsecure
        ? await actionExecutor.executeUnsecured(executeUnsecuredParams)
        : await actionExecutor.execute(executeParams);

      expect(result).toEqual({
        actionId: 'test',
        errorSource: TaskErrorSource.USER,
        message: 'test error message',
        retry: true,
        status: 'error',
      });
    });

    test(`${label} with taskInfo`, async () => {
      if (executeUnsecure) return;

      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        connectorSavedObject
      );
      connectorTypeRegistry.get.mockReturnValueOnce(connectorType);
      const scheduleDelay = 10000; // milliseconds
      const scheduled = new Date(Date.now() - scheduleDelay);
      const attempts = 1;
      await actionExecutor.execute({
        ...executeParams,
        taskInfo: {
          scheduled,
          attempts,
        },
      });

      const eventTask = eventLogger.logEvent.mock.calls[0][0]?.kibana?.task;
      expect(eventTask).toBeDefined();
      expect(eventTask?.scheduled).toBe(scheduled.toISOString());
      expect(eventTask?.schedule_delay).toBeGreaterThanOrEqual(scheduleDelay * 1000 * 1000);
      expect(eventTask?.schedule_delay).toBeLessThanOrEqual(2 * scheduleDelay * 1000 * 1000);
    });

    test(`${label} provides empty config when config and/or secrets is empty`, async () => {
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce({
        ...connectorSavedObject,
        attributes: {
          ...connectorSavedObject.attributes,
          config: {},
          secrets: {},
        },
      });
      connectorTypeRegistry.get.mockReturnValueOnce({
        ...connectorType,
        validate: {
          config: { schema: z.object({}) },
          secrets: { schema: z.object({}) },
          params: { schema: z.object({ foo: z.boolean() }) },
        },
      });

      if (executeUnsecure) {
        await actionExecutor.executeUnsecured(executeUnsecuredParams);
      } else {
        await actionExecutor.execute(executeParams);
      }

      expect(connectorType.executor).toHaveBeenCalledTimes(1);
      const executorCall = (
        connectorType.executor as jest.MockedFunction<NonNullable<ConnectorType['executor']>>
      ).mock.calls[0][0];
      expect(executorCall.config).toMatchInlineSnapshot(`Object {}`);
    });

    test(`${label} returns error when config is invalid`, async () => {
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce({
        ...connectorSavedObject,
        attributes: {
          name: CONNECTOR_ID,
          actionTypeId: 'test',
        },
      });
      connectorTypeRegistry.get.mockReturnValueOnce({
        ...connectorType,
        validate: {
          secrets: { schema: z.object({}) },
          params: { schema: z.object({ foo: z.boolean() }) },
          config: {
            schema: z.object({
              param1: z.string(),
            }),
          },
        },
      });

      const result = executeUnsecure
        ? await actionExecutor.executeUnsecured(executeUnsecuredParams)
        : await actionExecutor.execute(executeParams);

      expect(result).toEqual({
        actionId: '1',
        status: 'error',
        retry: false,
        message: `error validating connector type config: ✖ Invalid input: expected object, received undefined`,
        errorSource: TaskErrorSource.FRAMEWORK,
      });
    });

    test(`${label} returns error when the connector is rate limited`, async () => {
      mockRateLimiterIsRateLimited.mockReturnValueOnce(true);
      mockGetRequestBodyByte.mockReturnValue(300);
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        connectorSavedObject
      );
      connectorTypeRegistry.get.mockReturnValueOnce(connectorType);

      const result = executeUnsecure
        ? await actionExecutor.executeUnsecured(executeUnsecuredParams)
        : await actionExecutor.execute(executeParams);

      expect(result).toEqual({
        actionId: '1',
        status: 'error',
        retry: true,
        message: `Action execution rate limit exceeded for connector: test`,
        errorSource: TaskErrorSource.USER,
      });

      expect(mockRateLimiterLog).not.toHaveBeenCalled();
    });

    test(`${label} returns error when connector is invalid`, async () => {
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce({
        ...connectorSavedObject,
        attributes: {
          name: CONNECTOR_ID,
          actionTypeId: 'test',
          isMissingSecrets: false,
          secrets: {},
        },
      });
      connectorTypeRegistry.get.mockReturnValueOnce({
        ...connectorType,
        validate: {
          secrets: { schema: z.object({}) },
          config: { schema: z.object({}) },
          params: { schema: z.object({ foo: z.boolean() }) },
          connector: () => {
            return 'error';
          },
        },
      });

      const result = executeUnsecure
        ? await actionExecutor.executeUnsecured(executeUnsecuredParams)
        : await actionExecutor.execute(executeParams);

      expect(result).toEqual({
        actionId: '1',
        status: 'error',
        retry: false,
        message: `error validating connector type config: ✖ Invalid input: expected object, received undefined`,

        errorSource: TaskErrorSource.FRAMEWORK,
      });
    });

    test(`${label} returns error when params are invalid`, async () => {
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce({
        ...connectorSavedObject,
        attributes: {
          name: CONNECTOR_ID,
          actionTypeId: 'test',
        },
      });
      connectorTypeRegistry.get.mockReturnValueOnce({
        ...connectorType,
        validate: {
          config: { schema: z.object({}) },
          secrets: { schema: z.object({}) },
          params: {
            schema: z.object({
              param1: z.string(),
            }),
          },
        },
      });

      const result = executeUnsecure
        ? await actionExecutor.executeUnsecured(executeUnsecuredParams)
        : await actionExecutor.execute(executeParams);

      expect(result).toEqual({
        actionId: '1',
        status: 'error',
        retry: false,
        message: `error validating action params: ✖ Invalid input: expected string, received undefined
  → at param1`,
        errorSource: TaskErrorSource.USER,
      });
    });

    test(`${label} throws error when unable to read connector through saved object client`, async () => {
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockRejectedValueOnce(
        new Error('No access')
      );

      try {
        if (executeUnsecure) {
          await actionExecutor.executeUnsecured(executeUnsecuredParams);
        } else {
          await actionExecutor.execute(executeParams);
        }
      } catch (e) {
        expect(e.message).toBe('No access');
        expect(getErrorSource(e)).toBe(TaskErrorSource.FRAMEWORK);
      }
    });

    test(`${label} throws error if connector type is not enabled`, async () => {
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        connectorSavedObject
      );
      connectorTypeRegistry.get.mockReturnValueOnce(connectorType);
      connectorTypeRegistry.ensureActionTypeEnabled.mockImplementationOnce(() => {
        throw new Error('not enabled for test');
      });

      try {
        if (executeUnsecure) {
          await actionExecutor.executeUnsecured(executeUnsecuredParams);
        } else {
          await actionExecutor.execute(executeParams);
        }
      } catch (e) {
        expect(e.message).toBe('not enabled for test');
        expect(getErrorSource(e)).toBe(TaskErrorSource.FRAMEWORK);
      }
    });

    test(`${label} does not throw error if connector type is not enabled but connector is preconfigured`, async () => {
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        connectorSavedObject
      );
      connectorTypeRegistry.get.mockReturnValueOnce(connectorType);
      connectorTypeRegistry.ensureActionTypeEnabled.mockImplementationOnce(() => {
        throw new Error('not enabled for test');
      });
      connectorTypeRegistry.isActionExecutable.mockImplementationOnce(() => true);

      if (executeUnsecure) {
        await actionExecutor.executeUnsecured(executeUnsecuredParams);
      } else {
        await actionExecutor.execute(executeParams);
      }

      expect(connectorTypeRegistry.ensureActionTypeEnabled).toHaveBeenCalledTimes(0);
      expect(connectorType.executor).toHaveBeenCalledWith({
        actionId: '1',
        services: expect.anything(),
        config: {
          bar: true,
        },
        secrets: {
          baz: true,
        },
        params: { foo: true },
        logger: loggerMock,
        connectorUsageCollector: expect.any(ConnectorUsageCollector),
        profileUid: executeUnsecure ? undefined : mockUser?.profile_uid,
        ...(executeUnsecure ? {} : { source: SOURCE }),
      });
    });

    test(`${label} does not throw error if connector type is not enabled but connector is system action`, async () => {
      if (executeUnsecure) return;
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce({
        ...connectorSavedObject,
        attributes: {
          name: '1',
          actionTypeId: '.cases',
          config: {},
          secrets: {},
        },
      });
      connectorTypeRegistry.get.mockReturnValueOnce(systemConnectorType);
      connectorTypeRegistry.ensureActionTypeEnabled.mockImplementationOnce(() => {
        throw new Error('not enabled for test');
      });
      connectorTypeRegistry.isActionExecutable.mockImplementationOnce(() => true);

      await actionExecutor.execute(executeParams);

      expect(connectorTypeRegistry.ensureActionTypeEnabled).toHaveBeenCalledTimes(0);
      expect(systemConnectorType.executor).toHaveBeenCalledWith({
        actionId: '1',
        services: expect.anything(),
        config: {},
        secrets: {},
        params: { foo: true },
        logger: loggerMock,
        request: executeParams.request,
        connectorUsageCollector: expect.any(ConnectorUsageCollector),
        source: SOURCE,
        profileUid: mockUser?.profile_uid,
      });
    });

    test(`${label} throws error if isESOCanEncrypt is false`, async () => {
      const customActionExecutor = new ActionExecutor({
        isESOCanEncrypt: false,
        connectorRateLimiter,
      });
      customActionExecutor.initialize({
        ...actionExecutorInitializationParams,
        inMemoryConnectors: [],
      });

      try {
        if (executeUnsecure) {
          await customActionExecutor.executeUnsecured(executeUnsecuredParams);
        } else {
          await customActionExecutor.execute(executeParams);
        }
      } catch (e) {
        expect(e.message).toBe(
          'Unable to execute action because the Encrypted Saved Objects plugin is missing encryption key. Please set xpack.encryptedSavedObjects.encryptionKey in the kibana.yml or use the bin/kibana-encryption-keys command.'
        );
        expect(getErrorSource(e)).toBe(TaskErrorSource.FRAMEWORK);
      }
    });

    test(`${label} does not throw error if isESOCanEncrypt is false but connector is preconfigured`, async () => {
      const customActionExecutor = new ActionExecutor({
        isESOCanEncrypt: false,
        connectorRateLimiter,
      });
      customActionExecutor.initialize(actionExecutorInitializationParams);

      connectorTypeRegistry.get.mockReturnValueOnce({
        ...connectorType,
        validate: {
          config: { schema: z.object({ bar: z.string() }) },
          secrets: { schema: z.object({ apiKey: z.string() }) },
          params: { schema: z.object({ foo: z.boolean() }) },
        },
      });

      if (executeUnsecure) {
        await customActionExecutor.executeUnsecured({
          ...executeUnsecuredParams,
          actionId: 'preconfigured',
        });
      } else {
        await customActionExecutor.execute({ ...executeParams, actionId: 'preconfigured' });
      }

      expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).not.toHaveBeenCalled();

      expect(connectorTypeRegistry.get).toHaveBeenCalledWith('test', undefined, {
        requireMajorOne: true,
      });
      expect(connectorTypeRegistry.isActionExecutable).toHaveBeenCalledWith(
        'preconfigured',
        'test',
        {
          notifyUsage: true,
        }
      );

      expect(connectorType.executor).toHaveBeenCalledWith({
        actionId: 'preconfigured',
        services: expect.anything(),
        config: {
          bar: 'preconfigured',
        },
        secrets: {
          apiKey: 'abc',
        },
        params: { foo: true },
        logger: loggerMock,
        connectorUsageCollector: expect.any(ConnectorUsageCollector),
        profileUid: executeUnsecure ? undefined : mockUser?.profile_uid,
        ...(executeUnsecure ? {} : { source: SOURCE }),
        connectorVersion: IN_MEMORY_CONNECTOR_REVISION,
      });

      expect(loggerMock.debug).toHaveBeenCalledWith(
        'executing action test:preconfigured: Preconfigured',
        {
          labels: {
            actionId: 'preconfigured',
            actionLabel: 'test:preconfigured: Preconfigured',
            actionTypeId: 'test',
            spaceId: 'some-namespace',
          },
        }
      );
      expect(eventLogger.logEvent).toHaveBeenCalledTimes(2);

      const execStartDoc = getBaseExecuteStartEventLogDoc(executeUnsecure);
      const execDoc = getBaseExecuteEventLogDoc(executeUnsecure);

      expect(eventLogger.logEvent).toHaveBeenNthCalledWith(1, {
        ...execStartDoc,
        kibana: {
          ...execStartDoc.kibana,
          action: {
            ...execStartDoc.kibana.action,
            id: 'preconfigured',
            name: 'Preconfigured',
          },
          saved_objects: [
            {
              id: 'preconfigured',
              namespace: 'some-namespace',
              rel: 'primary',
              type: 'action',
              type_id: 'test',
              space_agnostic: true,
            },
          ],
        },
        message: 'action started: test:preconfigured: Preconfigured',
      });
      expect(eventLogger.logEvent).toHaveBeenNthCalledWith(2, {
        ...execDoc,
        kibana: {
          ...execDoc.kibana,
          action: {
            ...execDoc.kibana.action,
            id: 'preconfigured',
            name: 'Preconfigured',
            execution: {
              ...execStartDoc.kibana.action.execution,
              usage: {
                request_body_bytes: 0,
              },
            },
          },
          saved_objects: [
            {
              id: 'preconfigured',
              namespace: 'some-namespace',
              rel: 'primary',
              type: 'action',
              type_id: 'test',
              space_agnostic: true,
            },
          ],
        },
        message: 'action executed: test:preconfigured: Preconfigured',
      });
    });

    test(`${label} does not throw error if isESOCanEncrypt is false but connector is a system action`, async () => {
      if (executeUnsecure) return;
      const customActionExecutor = new ActionExecutor({
        isESOCanEncrypt: false,
        connectorRateLimiter,
      });
      customActionExecutor.initialize(actionExecutorInitializationParams);

      connectorTypeRegistry.get.mockReturnValueOnce(systemConnectorType);
      connectorTypeRegistry.isSystemActionType.mockReturnValueOnce(true);

      await customActionExecutor.execute({
        ...executeParams,
        actionId: 'system-connector-.cases',
      });

      expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).not.toHaveBeenCalled();

      expect(connectorTypeRegistry.get).toHaveBeenCalledWith('.cases', undefined, {
        requireMajorOne: true,
      });
      expect(connectorTypeRegistry.isActionExecutable).toHaveBeenCalledWith(
        'system-connector-.cases',
        '.cases',
        {
          notifyUsage: true,
        }
      );

      expect(systemConnectorType.executor).toHaveBeenCalledWith({
        actionId: 'system-connector-.cases',
        services: expect.anything(),
        config: {},
        secrets: {},
        params: { foo: true },
        logger: loggerMock,
        request: executeParams.request,
        connectorUsageCollector: expect.any(ConnectorUsageCollector),
        source: SOURCE,
        profileUid: mockUser?.profile_uid,
        connectorVersion: IN_MEMORY_CONNECTOR_REVISION,
      });

      expect(loggerMock.debug).toHaveBeenCalledWith(
        'executing action .cases:system-connector-.cases: System action: .cases',
        {
          labels: {
            actionId: 'system-connector-.cases',
            actionLabel: '.cases:system-connector-.cases: System action: .cases',
            actionTypeId: '.cases',
            spaceId: 'some-namespace',
          },
        }
      );
      expect(eventLogger.logEvent).toHaveBeenCalledTimes(2);

      const execStartDoc = getBaseExecuteStartEventLogDoc(executeUnsecure);
      const execDoc = getBaseExecuteEventLogDoc(executeUnsecure);

      expect(eventLogger.logEvent).toHaveBeenNthCalledWith(1, {
        ...execStartDoc,
        kibana: {
          ...execStartDoc.kibana,
          action: {
            ...execStartDoc.kibana.action,
            id: 'system-connector-.cases',
            name: 'System action: .cases',
            type_id: '.cases',
          },
          saved_objects: [
            {
              id: 'system-connector-.cases',
              namespace: 'some-namespace',
              rel: 'primary',
              type: 'action',
              type_id: '.cases',
              space_agnostic: true,
            },
          ],
        },
        message: 'action started: .cases:system-connector-.cases: System action: .cases',
      });
      expect(eventLogger.logEvent).toHaveBeenNthCalledWith(2, {
        ...execDoc,
        ...(executeUnsecure
          ? { error: { message: `Cannot execute unsecured system action` } }
          : {}),
        event: {
          ...execDoc.event,
          outcome: executeUnsecure ? 'failure' : 'success',
        },
        kibana: {
          ...execDoc.kibana,
          action: {
            ...execDoc.kibana.action,
            id: 'system-connector-.cases',
            name: 'System action: .cases',
            type_id: '.cases',
          },
          saved_objects: [
            {
              id: 'system-connector-.cases',
              namespace: 'some-namespace',
              rel: 'primary',
              type: 'action',
              type_id: '.cases',
              space_agnostic: true,
            },
          ],
        },
        message: `action ${
          executeUnsecure ? 'execution failure' : 'executed'
        }: .cases:system-connector-.cases: System action: .cases`,
      });
    });

    test(`${label} does not log warning when executor succeeds`, async () => {
      (
        connectorType.executor as jest.MockedFunction<NonNullable<ConnectorType['executor']>>
      ).mockResolvedValueOnce({
        actionId: '1',
        status: 'ok',
      });
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        connectorSavedObject
      );
      connectorTypeRegistry.get.mockReturnValueOnce(connectorType);

      if (executeUnsecure) {
        await actionExecutor.executeUnsecured(executeUnsecuredParams);
      } else {
        await actionExecutor.execute(executeParams);
      }
      expect(loggerMock.warn).not.toHaveBeenCalled();
    });

    test(`${label} logs warning when executor returns error gracefully`, async () => {
      (
        connectorType.executor as jest.MockedFunction<NonNullable<ConnectorType['executor']>>
      ).mockResolvedValueOnce({
        actionId: '1',
        status: 'error',
        message: 'message for action execution error',
        serviceMessage: 'serviceMessage for action execution error',
      });
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        connectorSavedObject
      );
      connectorTypeRegistry.get.mockReturnValueOnce(connectorType);

      if (executeUnsecure) {
        await actionExecutor.executeUnsecured(executeUnsecuredParams);
      } else {
        await actionExecutor.execute(executeParams);
      }
      expect(loggerMock.warn).toHaveBeenCalledWith(
        'action execution failure: test:1: 1: message for action execution error: serviceMessage for action execution error',
        {
          labels: {
            actionId: '1',
            actionLabel: 'test:1: 1',
            actionTypeId: 'test',
            alertExecutionId: undefined,
            alertId: undefined,
            name: '1',
            ruleId: undefined,
            spaceId: 'some-namespace',
          },
        }
      );
    });

    test(`${label} logs warning and error when executor throws error`, async () => {
      const err = new Error('this action execution is intended to fail');
      err.stack = 'foo error\n  stack 1\n  stack 2\n  stack 3';
      (
        connectorType.executor as jest.MockedFunction<NonNullable<ConnectorType['executor']>>
      ).mockRejectedValueOnce(err);
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        connectorSavedObject
      );
      connectorTypeRegistry.get.mockReturnValueOnce(connectorType);

      let executorResult;
      if (executeUnsecure) {
        executorResult = await actionExecutor.executeUnsecured(executeUnsecuredParams);
      } else {
        executorResult = await actionExecutor.execute(executeParams);
      }

      expect(executorResult?.errorSource).toBe(TaskErrorSource.FRAMEWORK);
      expect(loggerMock.warn).toHaveBeenCalledWith(
        'action execution failure: test:1: 1: an error occurred while running the action: this action execution is intended to fail; retry: true',
        {
          labels: {
            actionId: '1',
            actionLabel: 'test:1: 1',
            actionTypeId: 'test',
            alertExecutionId: undefined,
            alertId: undefined,
            name: '1',
            ruleId: undefined,
            spaceId: 'some-namespace',
          },
        }
      );
      expect(loggerMock.error).toHaveBeenCalledWith(err, {
        error: { stack_trace: 'foo error\n  stack 1\n  stack 2\n  stack 3' },
        labels: {
          actionId: '1',
          actionLabel: 'test:1: 1',
          actionTypeId: 'test',
          alertExecutionId: undefined,
          alertId: undefined,
          name: '1',
          ruleId: undefined,
          ruleName: undefined,
          spaceId: 'some-namespace',
        },
        tags: ['action-run-failed', 'framework-error'],
      });
    });

    test(`${label} returns retry false when executor throws a non-retryable error`, async () => {
      (
        connectorType.executor as jest.MockedFunction<NonNullable<ConnectorType['executor']>>
      ).mockRejectedValueOnce(createRetryableError(new Error('boom'), false));
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        connectorSavedObject
      );
      connectorTypeRegistry.get.mockReturnValueOnce(connectorType);

      const executorResult = executeUnsecure
        ? await actionExecutor.executeUnsecured(executeUnsecuredParams)
        : await actionExecutor.execute(executeParams);

      expect(executorResult).toEqual(
        expect.objectContaining({
          status: 'error',
          retry: false,
          errorSource: TaskErrorSource.FRAMEWORK,
          message: 'an error occurred while running the action',
          serviceMessage: 'boom',
        })
      );
    });

    test(`${label} logs warning captures source when executor throws error with error source`, async () => {
      const err = createTaskRunError(
        new Error('this action execution is intended to fail'),
        TaskErrorSource.USER
      );
      err.stack = 'foo error\n  stack 1\n  stack 2\n  stack 3';
      (
        connectorType.executor as jest.MockedFunction<NonNullable<ConnectorType['executor']>>
      ).mockRejectedValueOnce(err);
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        connectorSavedObject
      );
      connectorTypeRegistry.get.mockReturnValueOnce(connectorType);

      let executorResult;
      if (executeUnsecure) {
        executorResult = await actionExecutor.executeUnsecured(executeUnsecuredParams);
      } else {
        executorResult = await actionExecutor.execute(executeParams);
      }

      expect(executorResult?.errorSource).toBe(TaskErrorSource.USER);
      expect(loggerMock.warn).toHaveBeenCalledWith(
        'action execution failure: test:1: 1: an error occurred while running the action: this action execution is intended to fail; retry: true',
        {
          labels: {
            actionId: '1',
            actionLabel: 'test:1: 1',
            actionTypeId: 'test',
            alertExecutionId: undefined,
            alertId: undefined,
            name: '1',
            ruleId: undefined,
            spaceId: 'some-namespace',
          },
        }
      );
      expect(loggerMock.error).toHaveBeenCalledWith(err, {
        error: { stack_trace: 'foo error\n  stack 1\n  stack 2\n  stack 3' },
        labels: {
          actionId: '1',
          actionLabel: 'test:1: 1',
          actionTypeId: 'test',
          alertExecutionId: undefined,
          alertId: undefined,
          name: '1',
          ruleId: undefined,
          spaceId: 'some-namespace',
        },
        tags: ['action-run-failed', 'user-error'],
      });
    });

    test(`${label} returns structured error result when executor throws ConnectorAuthorizationError`, async () => {
      const err = new ConnectorAuthorizationError({
        authMethod: 'oauth_authorization_code',
        reason: 'refresh_token_expired',
        message: 'Refresh token expired. User must re-authorize.',
      });
      err.stack = 'foo error\n  stack 1\n  stack 2\n  stack 3';
      (
        connectorType.executor as jest.MockedFunction<NonNullable<ConnectorType['executor']>>
      ).mockRejectedValueOnce(err);
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        connectorSavedObject
      );
      connectorTypeRegistry.get.mockReturnValueOnce(connectorType);

      let executorResult;
      if (executeUnsecure) {
        executorResult = await actionExecutor.executeUnsecured(executeUnsecuredParams);
      } else {
        executorResult = await actionExecutor.execute(executeParams);
      }

      expect(executorResult).toEqual({
        actionId: CONNECTOR_ID,
        status: 'error',
        message: 'an error occurred while running the action',
        serviceMessage: 'Refresh token expired. User must re-authorize.',
        errorName: 'ConnectorAuthorizationError',
        errorMeta: {
          connectorName: '1',
          authMethod: 'oauth_authorization_code',
          reason: 'refresh_token_expired',
        },
        retry: false,
        errorSource: TaskErrorSource.USER,
      });
      expect(loggerMock.warn).toHaveBeenCalledWith(
        'action execution failure: test:1: 1: an error occurred while running the action: Refresh token expired. User must re-authorize.',
        {
          labels: {
            actionId: '1',
            actionLabel: 'test:1: 1',
            actionTypeId: 'test',
            alertExecutionId: undefined,
            alertId: undefined,
            name: '1',
            ruleId: undefined,
            spaceId: 'some-namespace',
          },
        }
      );
      expect(loggerMock.error).toHaveBeenCalledWith(err, {
        error: { stack_trace: 'foo error\n  stack 1\n  stack 2\n  stack 3' },
        labels: {
          actionId: '1',
          actionLabel: 'test:1: 1',
          actionTypeId: 'test',
          alertExecutionId: undefined,
          alertId: undefined,
          name: '1',
          ruleId: undefined,
          spaceId: 'some-namespace',
        },
        tags: ['action-run-failed', 'user-error'],
      });
    });

    test(`${label} logs warning when executor returns invalid status`, async () => {
      (
        connectorType.executor as jest.MockedFunction<NonNullable<ConnectorType['executor']>>
      ).mockResolvedValueOnce({
        actionId: '1',
        // @ts-expect-error
        status: 'invalid-status',
        message: 'message for action execution error',
        serviceMessage: 'serviceMessage for action execution error',
      });
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        connectorSavedObject
      );
      connectorTypeRegistry.get.mockReturnValueOnce(connectorType);

      if (executeUnsecure) {
        await actionExecutor.executeUnsecured(executeUnsecuredParams);
      } else {
        await actionExecutor.execute(executeParams);
      }
      expect(loggerMock.warn).toHaveBeenCalledWith(
        'action execution failure: test:1: 1: returned unexpected result "invalid-status"',
        {
          labels: {
            actionId: '1',
            actionLabel: 'test:1: 1',
            actionTypeId: 'test',
            alertExecutionId: undefined,
            alertId: undefined,
            name: '1',
            ruleId: undefined,
            spaceId: 'some-namespace',
          },
        }
      );
    });

    test(`${label} with action type in UNALLOWED_FOR_UNSECURE_EXECUTION_CONNECTOR_TYPE_IDS list`, async () => {
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce({
        ...connectorSavedObject,
        attributes: {
          ...connectorSavedObject.attributes,
          actionTypeId: '.index',
        },
      });
      connectorTypeRegistry.get.mockReturnValueOnce(connectorType);
      if (executeUnsecure) {
        const result = await actionExecutor.executeUnsecured(executeUnsecuredParams);
        expect(result).toEqual({
          actionId: CONNECTOR_ID,
          errorSource: 'user',
          message:
            'Cannot execute unsecured ".index" action - execution of this type is not allowed',
          retry: false,
          status: 'error',
        });
        expect(connectorType.executor).not.toHaveBeenCalled();
      } else {
        await actionExecutor.execute(executeParams);

        expect(connectorType.executor).toHaveBeenCalledWith({
          actionId: CONNECTOR_ID,
          services: expect.anything(),
          config: {
            bar: true,
          },
          secrets: {
            baz: true,
          },
          params: { foo: true },
          logger: loggerMock,
          connectorUsageCollector: expect.any(ConnectorUsageCollector),
          source: SOURCE,
          profileUid: mockUser?.profile_uid,
        });
      }
    });

    test(`${label} throws error when license is not valid for the type of action`, async () => {
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        connectorSavedObject
      );
      connectorTypeRegistry.get.mockReturnValueOnce(connectorType);
      connectorTypeRegistry.isActionExecutable.mockReturnValue(false);
      connectorTypeRegistry.ensureActionTypeEnabled.mockImplementation(() => {
        throw new Error('nope');
      });

      if (executeUnsecure) {
        await expect(() => actionExecutor.executeUnsecured(executeUnsecuredParams)).rejects.toThrow(
          'nope'
        );
        expect(connectorType.executor).not.toHaveBeenCalled();
      } else {
        await expect(() => actionExecutor.execute(executeParams)).rejects.toThrow('nope');
        expect(connectorType.executor).not.toHaveBeenCalled();
      }
    });

    test(`${label} classifies error as user-error when execution fails with "socket disconnected"`, async () => {
      const err = createTaskRunError(
        new Error('Client network socket disconnected before secure TLS connection was established')
      );
      err.stack = 'foo error\n  stack 1\n  stack 2\n  stack 3';
      (
        connectorType.executor as jest.MockedFunction<NonNullable<ConnectorType['executor']>>
      ).mockRejectedValueOnce(err);
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        connectorSavedObject
      );
      connectorTypeRegistry.get.mockReturnValueOnce(connectorType);

      let executorResult;
      if (executeUnsecure) {
        executorResult = await actionExecutor.executeUnsecured(executeUnsecuredParams);
      } else {
        executorResult = await actionExecutor.execute(executeParams);
      }

      expect(executorResult?.errorSource).toBe(TaskErrorSource.USER);
      expect(loggerMock.warn).toHaveBeenCalledWith(
        'action execution failure: test:1: 1: an error occurred while running the action: Client network socket disconnected before secure TLS connection was established; retry: true',
        {
          labels: {
            actionId: '1',
            actionLabel: 'test:1: 1',
            actionTypeId: 'test',
            alertExecutionId: undefined,
            alertId: undefined,
            name: '1',
            ruleId: undefined,
            spaceId: 'some-namespace',
          },
        }
      );
      expect(loggerMock.error).toHaveBeenCalledWith(err, {
        error: { stack_trace: 'foo error\n  stack 1\n  stack 2\n  stack 3' },
        labels: {
          actionId: '1',
          actionLabel: 'test:1: 1',
          actionTypeId: 'test',
          alertExecutionId: undefined,
          alertId: undefined,
          name: '1',
          ruleId: undefined,
          spaceId: 'some-namespace',
        },
        tags: ['action-run-failed', 'user-error'],
      });
    });
  }

  describe('schema validation on execute', () => {
    test('returns error result when params fail Zod validation', async () => {
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        connectorSavedObject
      );
      connectorTypeRegistry.get.mockReturnValueOnce(connectorType);

      const result = await actionExecutor.execute({
        ...executeParams,
        params: { foo: 'not-a-boolean' },
      });

      expect(result.status).toBe('error');
      expect(result.message).toMatch(/error validating action params/);
      expect(result.errorSource).toBe(TaskErrorSource.USER);
      expect(connectorType.executor).not.toHaveBeenCalled();
    });

    test('returns error result when config fails Zod validation against saved object', async () => {
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        connectorSavedObject
      );
      const typeWithStringBar: jest.Mocked<ConnectorType> = {
        ...connectorType,
        validate: {
          ...connectorType.validate,
          config: { schema: z.object({ bar: z.string() }) },
        },
      };
      connectorTypeRegistry.get.mockReturnValueOnce(typeWithStringBar);

      const result = await actionExecutor.execute(executeParams);

      expect(result.status).toBe('error');
      expect(result.message).toMatch(/error validating connector type config/);
      expect(result.errorSource).toBe(TaskErrorSource.FRAMEWORK);
      expect(typeWithStringBar.executor).not.toHaveBeenCalled();
    });

    test('writes execute-start and failed execute event log entries when params fail Zod validation', async () => {
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        connectorSavedObject
      );
      connectorTypeRegistry.get.mockReturnValueOnce(connectorType);

      await actionExecutor.execute({
        ...executeParams,
        params: { foo: 'not-a-boolean' },
      });

      expect(eventLogger.logEvent).toHaveBeenCalledTimes(2);
      expect(eventLogger.logEvent).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          event: expect.objectContaining({ action: 'execute-start' }),
          message: 'action started: test:1: 1',
        })
      );
      expect(eventLogger.logEvent).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          event: expect.objectContaining({ action: 'execute', outcome: 'failure' }),
          message: 'action execution failure: test:1: 1',
          error: expect.objectContaining({
            message: expect.stringMatching(/error validating action params/),
          }),
        })
      );
    });

    test('writes execute-start and failed execute event log entries when config fails Zod validation', async () => {
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        connectorSavedObject
      );
      const typeWithStringBar: jest.Mocked<ConnectorType> = {
        ...connectorType,
        validate: {
          ...connectorType.validate,
          config: { schema: z.object({ bar: z.string() }) },
        },
      };
      connectorTypeRegistry.get.mockReturnValueOnce(typeWithStringBar);

      await actionExecutor.execute(executeParams);

      expect(eventLogger.logEvent).toHaveBeenCalledTimes(2);
      expect(eventLogger.logEvent).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          event: expect.objectContaining({ action: 'execute-start' }),
          message: 'action started: test:1: 1',
        })
      );
      expect(eventLogger.logEvent).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          event: expect.objectContaining({ action: 'execute', outcome: 'failure' }),
          message: 'action execution failure: test:1: 1',
          error: expect.objectContaining({
            message: expect.stringMatching(/error validating connector type config/),
          }),
        })
      );
    });
  });
});

describe('Connector metrics', () => {
  beforeEach(() => {
    jest.spyOn(connectorExecuteCounter, 'add').mockImplementation(() => {});
    jest.spyOn(connectorExecuteDuration, 'record').mockImplementation(() => {});
    jest.spyOn(connectorAuthCounter, 'add').mockImplementation(() => {});
    connectorTypeRegistry.isSpecActionType.mockReturnValue(false);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const mockConnector = () => {
    encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
      connectorSavedObject
    );
    connectorTypeRegistry.get.mockReturnValueOnce(connectorType);
  };

  test('records a successful execution with its duration', async () => {
    mockConnector();
    (
      connectorType.executor as jest.MockedFunction<NonNullable<ConnectorType['executor']>>
    ).mockResolvedValueOnce({ actionId: CONNECTOR_ID, status: 'ok' });

    await actionExecutor.execute(executeParams);

    expect(connectorExecuteCounter.add).toHaveBeenCalledTimes(1);
    expect(connectorExecuteCounter.add).toHaveBeenCalledWith(1, {
      'connector.type': 'test',
      'connector.spec_based': false,
      'connector.origin': 'http_request',
      'connector.sub_action': 'default',
      success: true,
    });
    expect(connectorExecuteDuration.record).toHaveBeenCalledWith(expect.any(Number), {
      'connector.type': 'test',
      'connector.spec_based': false,
      'connector.origin': 'http_request',
      'connector.sub_action': 'default',
      success: true,
    });
  });

  test('reports the failure class, vendor status and error name, and keeps them off the result', async () => {
    mockConnector();
    connectorTypeRegistry.isSpecActionType.mockReturnValueOnce(true);
    (
      connectorType.executor as jest.MockedFunction<NonNullable<ConnectorType['executor']>>
    ).mockResolvedValueOnce({
      actionId: CONNECTOR_ID,
      status: 'error',
      message: 'Request failed with status code 429',
      // What the spec executor returns: `ConnectorType['executor']` is declared with the
      // public result, which deliberately has no room for these.
      failure: { class: 'vendor_4xx', statusCode: 429, errorName: 'AxiosError' },
    } as ActionTypeExecutorRawResult<void>);

    const result = await actionExecutor.execute(executeParams);

    expect(connectorExecuteCounter.add).toHaveBeenCalledWith(
      1,
      expect.objectContaining({
        'error.failure_class': 'vendor_4xx',
        'error.status_code': '429',
      })
    );
    // The class already says why; the name would only add series.
    expect(connectorExecuteCounter.add).toHaveBeenCalledWith(
      1,
      expect.not.objectContaining({ 'error.name': expect.anything() })
    );

    // Telemetry only: these must not reach the `_execute` response, Agent Builder or Workflows.
    expect(result).not.toHaveProperty('failure');
    expect(result).toMatchObject({
      status: 'error',
      message: 'Request failed with status code 429',
    });
  });

  test('flags a spec-based connector type', async () => {
    mockConnector();
    connectorTypeRegistry.isSpecActionType.mockReturnValueOnce(true);
    (
      connectorType.executor as jest.MockedFunction<NonNullable<ConnectorType['executor']>>
    ).mockResolvedValueOnce({ actionId: CONNECTOR_ID, status: 'ok' });

    await actionExecutor.execute(executeParams);

    expect(connectorExecuteCounter.add).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ 'connector.spec_based': true })
    );
  });

  test('records a failed execution with its error source', async () => {
    mockConnector();
    (
      connectorType.executor as jest.MockedFunction<NonNullable<ConnectorType['executor']>>
    ).mockResolvedValueOnce({ actionId: CONNECTOR_ID, status: 'error' });

    await actionExecutor.execute(executeParams);

    expect(connectorExecuteCounter.add).toHaveBeenCalledWith(1, {
      'connector.type': 'test',
      'connector.spec_based': false,
      'connector.origin': 'http_request',
      'connector.sub_action': 'default',
      success: false,
      'error.type': 'other',
      'error.source': 'user',
    });
  });

  test('records an execution of a disabled connector type', async () => {
    encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
      connectorSavedObject
    );
    connectorTypeRegistry.isActionExecutable.mockReturnValueOnce(false);
    connectorTypeRegistry.ensureActionTypeEnabled.mockImplementationOnce(() => {
      throw new Error('Connector type is disabled');
    });

    await expect(actionExecutor.execute(executeParams)).rejects.toThrow(
      'Connector type is disabled'
    );

    expect(connectorExecuteCounter.add).toHaveBeenCalledWith(1, {
      'connector.type': 'test',
      'connector.spec_based': false,
      'connector.origin': 'http_request',
      success: false,
      'error.type': 'disabled',
      'error.source': 'framework',
    });
    expect(connectorExecuteDuration.record).not.toHaveBeenCalled();
  });

  test('records a rate limited execution without a duration', async () => {
    mockRateLimiterIsRateLimited.mockReturnValueOnce(true);
    mockConnector();

    await actionExecutor.execute(executeParams);

    expect(connectorExecuteCounter.add).toHaveBeenCalledWith(1, {
      'connector.type': 'test',
      'connector.spec_based': false,
      'connector.origin': 'http_request',
      success: false,
      'error.type': 'rate_limited',
      'error.source': 'user',
    });
    expect(connectorExecuteDuration.record).not.toHaveBeenCalled();
  });

  test('records an execution with invalid params without a sub-action or duration', async () => {
    mockConnector();

    await actionExecutor.execute({ ...executeParams, params: { foo: 'not-a-boolean' } });

    expect(connectorExecuteCounter.add).toHaveBeenCalledWith(1, {
      'connector.type': 'test',
      'connector.spec_based': false,
      'connector.origin': 'http_request',
      success: false,
      'error.type': 'invalid',
      'error.source': 'user',
    });
    expect(connectorExecuteDuration.record).not.toHaveBeenCalled();
  });

  test('records connector authorization errors as execute failures and auth failures', async () => {
    mockConnector();
    (
      connectorType.executor as jest.MockedFunction<NonNullable<ConnectorType['executor']>>
    ).mockRejectedValueOnce(
      new ConnectorAuthorizationError({
        authMethod: 'oauth_authorization_code',
        reason: 'refresh_token_expired',
        message: 'Refresh token expired. User must re-authorize.',
      })
    );

    await actionExecutor.execute(executeParams);

    expect(connectorAuthCounter.add).toHaveBeenCalledWith(1, {
      'auth.phase': 'execute',
      'connector.auth_type': 'none',
      'connector.type': 'test',
      success: false,
      'error.type': 'authorization_failed',
    });
    expect(connectorExecuteCounter.add).toHaveBeenCalledWith(1, {
      'connector.type': 'test',
      'connector.spec_based': false,
      'connector.origin': 'http_request',
      'connector.sub_action': 'default',
      success: false,
      'error.type': 'auth_failed',
      'error.source': 'user',
      'error.name': 'ConnectorAuthorizationError',
    });
  });
});

describe('System actions', () => {
  test('calls ensureAuthorized on system actions if additional privileges are specified', async () => {
    connectorTypeRegistry.get.mockReturnValueOnce({
      ...systemConnectorType,
      getKibanaPrivileges: () => ['test/create'],
    });
    connectorTypeRegistry.isSystemActionType.mockReturnValueOnce(true);
    connectorTypeRegistry.getActionKibanaPrivileges.mockReturnValueOnce(['test/create']);

    await actionExecutor.execute({ ...executeParams, actionId: 'system-connector-.cases' });

    expect(authorizationMock.ensureAuthorized).toHaveBeenCalledWith({
      actionTypeId: '.cases',
      operation: 'execute',
      additionalPrivileges: ['test/create'],
    });
  });

  test('pass the params and source to the connectorTypeRegistry when authorizing system actions', async () => {
    connectorTypeRegistry.get.mockReturnValueOnce({
      ...systemConnectorType,
      getKibanaPrivileges: () => ['test/create'],
    });
    connectorTypeRegistry.isSystemActionType.mockReturnValueOnce(true);
    connectorTypeRegistry.getActionKibanaPrivileges.mockReturnValueOnce(['test/create']);

    await actionExecutor.execute({
      ...executeParams,
      params: { foo: 'bar' },
      actionId: 'system-connector-.cases',
    });

    expect(connectorTypeRegistry.getActionKibanaPrivileges).toHaveBeenCalledWith(
      '.cases',
      {
        foo: 'bar',
      },
      ActionExecutionSourceType.HTTP_REQUEST
    );

    expect(authorizationMock.ensureAuthorized).toHaveBeenCalledWith({
      actionTypeId: '.cases',
      operation: 'execute',
      additionalPrivileges: ['test/create'],
    });
  });
});

describe('Sub-feature connectors', () => {
  test('calls ensureAuthorized on sub-feature connectors if additional privileges are specified', async () => {
    encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
      subFeatureConnectorSavedObject
    );
    connectorTypeRegistry.get.mockReturnValueOnce({
      ...subFeatureConnectorType,
      getKibanaPrivileges: () => ['test/create'],
    });
    connectorTypeRegistry.hasSubFeature.mockReturnValueOnce(true);
    connectorTypeRegistry.getActionKibanaPrivileges.mockReturnValueOnce(['test/create']);

    await actionExecutor.execute(executeParams);

    expect(authorizationMock.ensureAuthorized).toHaveBeenCalledWith({
      actionTypeId: 'test.sub-feature-action',
      operation: 'execute',
      additionalPrivileges: ['test/create'],
    });
  });

  test('pass the params and source to the connectorTypeRegistry when authorizing sub-feature connectors', async () => {
    encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
      subFeatureConnectorSavedObject
    );
    connectorTypeRegistry.get.mockReturnValueOnce({
      ...subFeatureConnectorType,
      getKibanaPrivileges: () => ['test/create'],
    });
    connectorTypeRegistry.hasSubFeature.mockReturnValueOnce(true);
    connectorTypeRegistry.getActionKibanaPrivileges.mockReturnValueOnce(['test/create']);

    await actionExecutor.execute({
      ...executeParams,
      params: { foo: 'bar' },
    });

    expect(connectorTypeRegistry.getActionKibanaPrivileges).toHaveBeenCalledWith(
      'test.sub-feature-action',
      {
        foo: 'bar',
      },
      ActionExecutionSourceType.HTTP_REQUEST
    );

    expect(authorizationMock.ensureAuthorized).toHaveBeenCalledWith({
      actionTypeId: 'test.sub-feature-action',
      operation: 'execute',
      additionalPrivileges: ['test/create'],
    });
  });
});
describe('Event log', () => {
  test('writes to event log for execute timeout', async () => {
    setupActionExecutorMock();

    await actionExecutor.logCancellation({
      actionId: 'action1',
      executionId: '123abc',
      consumer: 'test-consumer',
      relatedSavedObjects: [],
      request: executeParams.request,
      actionExecutionId: '2',
    });
    expect(eventLogger.logEvent).toHaveBeenCalledTimes(1);
    expect(eventLogger.logEvent).toHaveBeenNthCalledWith(1, {
      event: {
        action: 'execute-timeout',
        kind: 'action',
      },
      kibana: {
        action: {
          execution: {
            uuid: '2',
          },
          name: undefined,
          id: 'action1',
          type_id: 'test',
        },
        alert: {
          rule: {
            consumer: 'test-consumer',
            execution: {
              uuid: '123abc',
            },
          },
        },
        saved_objects: [
          {
            id: 'action1',
            namespace: 'some-namespace',
            rel: 'primary',
            type: 'action',
            type_id: 'test',
          },
        ],
        space_ids: ['some-namespace'],
      },
      message:
        'action: test:action1: \'action-1\' execution cancelled due to timeout - exceeded default timeout of "5m"',
    });
  });

  test('writes to event log for execute and execute start', async () => {
    const executorMock = setupActionExecutorMock();
    executorMock.mockResolvedValue({
      actionId: '1',
      status: 'ok',
    });
    await actionExecutor.execute(executeParams);
    expect(eventLogger.logEvent).toHaveBeenCalledTimes(2);
    expect(eventLogger.logEvent).toHaveBeenNthCalledWith(1, {
      event: {
        action: 'execute-start',
        kind: 'action',
      },
      kibana: {
        action: {
          execution: {
            source: 'http_request',
            uuid: '2',
          },
          name: 'action-1',
          id: '1',
          type_id: 'test',
        },
        alert: {
          rule: {
            execution: {
              uuid: '123abc',
            },
          },
        },
        saved_objects: [
          {
            id: '1',
            namespace: 'some-namespace',
            rel: 'primary',
            type: 'action',
            type_id: 'test',
          },
        ],
        space_ids: ['some-namespace'],
      },
      message: 'action started: test:1: action-1',
    });
  });

  test('writes to event log for execute and execute start when consumer and related saved object are defined', async () => {
    const executorMock = setupActionExecutorMock();
    executorMock.mockResolvedValue({
      actionId: '1',
      status: 'ok',
    });
    await actionExecutor.execute({
      ...executeParams,
      consumer: 'test-consumer',
      relatedSavedObjects: [
        {
          typeId: '.rule-type',
          type: 'alert',
          id: '12',
        },
      ],
    });
    expect(eventLogger.logEvent).toHaveBeenCalledTimes(2);
    expect(eventLogger.logEvent).toHaveBeenNthCalledWith(1, {
      event: {
        action: 'execute-start',
        kind: 'action',
      },
      kibana: {
        action: {
          execution: {
            source: 'http_request',
            uuid: '2',
          },
          name: 'action-1',
          id: '1',
          type_id: 'test',
        },
        alert: {
          rule: {
            consumer: 'test-consumer',
            execution: {
              uuid: '123abc',
            },
            rule_type_id: '.rule-type',
          },
        },
        saved_objects: [
          {
            id: '1',
            namespace: 'some-namespace',
            rel: 'primary',
            type: 'action',
            type_id: 'test',
          },
          {
            id: '12',
            namespace: undefined,
            rel: 'primary',
            type: 'alert',
            type_id: '.rule-type',
          },
        ],
        space_ids: ['some-namespace'],
      },
      message: 'action started: test:1: action-1',
    });
  });

  test('writes to the api key to the event log', async () => {
    securityMockStart.authc.getCurrentUser.mockImplementationOnce(() => ({
      ...mockUser,
      authentication_type: 'api_key',
      api_key: {
        managed_by: 'elasticsearch',
        id: '456',
        name: 'test api key',
      },
    }));

    const executorMock = setupActionExecutorMock();
    executorMock.mockResolvedValue({
      actionId: '1',
      status: 'ok',
    });
    await actionExecutor.execute(executeParams);
    expect(eventLogger.logEvent).toHaveBeenCalledTimes(2);
    expect(eventLogger.logEvent).toHaveBeenNthCalledWith(2, {
      event: {
        action: 'execute',
        kind: 'action',
        outcome: 'success',
      },
      kibana: {
        action: {
          execution: {
            source: 'http_request',
            usage: {
              request_body_bytes: 0,
            },
            uuid: '2',
          },
          id: '1',
          name: 'action-1',
          type_id: 'test',
        },
        alert: {
          rule: {
            execution: {
              uuid: '123abc',
            },
          },
        },
        user_api_key: {
          id: '456',
          name: 'test api key',
        },
        saved_objects: [
          {
            id: '1',
            namespace: 'some-namespace',
            rel: 'primary',
            type: 'action',
            type_id: 'test',
          },
        ],
        space_ids: ['some-namespace'],
      },
      message: 'action executed: test:1: action-1',
      user: {
        id: '123',
        name: 'coolguy',
      },
    });
  });

  const mockGenAi = {
    id: 'chatcmpl-7LztF5xsJl2z5jcNpJKvaPm4uWt8x',
    object: 'chat.completion',
    created: 1685477149,
    model: 'gpt-3.5-turbo-0301',
    usage: {
      prompt_tokens: 10,
      completion_tokens: 9,
      total_tokens: 19,
    },
    choices: [
      {
        message: {
          role: 'assistant',
          content: 'Hello! How can I assist you today?',
        },
        finish_reason: 'stop',
        index: 0,
      },
    ],
  };

  test('writes usage data to event log for OpenAI events', async () => {
    const executorMock = setupActionExecutorMock('.gen-ai');

    executorMock.mockResolvedValue({
      actionId: '1',
      status: 'ok',
      // @ts-ignore
      data: mockGenAi,
    });
    await actionExecutor.execute(executeParams);
    expect(eventLogger.logEvent).toHaveBeenCalledTimes(2);
    expect(eventLogger.logEvent).toHaveBeenNthCalledWith(2, {
      event: {
        action: 'execute',
        kind: 'action',
        outcome: 'success',
      },
      kibana: {
        action: {
          execution: {
            uuid: '2',
            gen_ai: {
              usage: mockGenAi.usage,
            },
            source: 'http_request',
            usage: {
              request_body_bytes: 0,
            },
          },
          name: 'action-1',
          id: '1',
          type_id: '.gen-ai',
        },
        alert: {
          rule: {
            execution: {
              uuid: '123abc',
            },
          },
        },
        saved_objects: [
          {
            id: '1',
            namespace: 'some-namespace',
            rel: 'primary',
            type: 'action',
            type_id: '.gen-ai',
          },
        ],
        space_ids: ['some-namespace'],
      },
      message: 'action executed: .gen-ai:1: action-1',
      user: { name: 'coolguy', id: '123' },
    });
  });

  test('writes usage data to event log for streaming OpenAI events', async () => {
    const executorMock = setupActionExecutorMock('.gen-ai', {
      params: { schema: z.any() },
      config: { schema: z.any() },
      secrets: { schema: z.any() },
    });

    const stream = new PassThrough();

    executorMock.mockResolvedValue({
      actionId: '1',
      status: 'ok',
      // @ts-ignore
      data: stream,
    });

    await actionExecutor.execute({
      ...executeParams,
      params: {
        subActionParams: {
          body: JSON.stringify({
            messages: [
              {
                role: 'system',
                content: 'System message',
              },
              {
                role: 'user',
                content: 'User message',
              },
            ],
          }),
        },
      },
    });

    expect(eventLogger.logEvent).toHaveBeenCalledTimes(1);
    stream.write(
      `data: ${JSON.stringify({
        object: 'chat.completion.chunk',
        choices: [{ delta: { content: 'Single' } }],
      })}\n`
    );
    stream.write(`data: [DONE]`);

    stream.end();

    await finished(stream);

    await new Promise(process.nextTick);

    expect(eventLogger.logEvent).toHaveBeenCalledTimes(2);
    expect(eventLogger.logEvent).toHaveBeenNthCalledWith(2, {
      event: {
        action: 'execute',
        kind: 'action',
        outcome: 'success',
      },
      kibana: {
        action: {
          execution: {
            uuid: '2',
            gen_ai: {
              usage: {
                completion_tokens: 5,
                prompt_tokens: 30,
                total_tokens: 35,
              },
            },
            source: 'http_request',
            usage: {
              request_body_bytes: 0,
            },
          },
          name: 'action-1',
          id: '1',
          type_id: '.gen-ai',
        },
        alert: {
          rule: {
            execution: {
              uuid: '123abc',
            },
          },
        },
        saved_objects: [
          {
            id: '1',
            namespace: 'some-namespace',
            rel: 'primary',
            type: 'action',
            type_id: '.gen-ai',
          },
        ],
        space_ids: ['some-namespace'],
      },
      message: 'action executed: .gen-ai:1: action-1',
      user: { name: 'coolguy', id: '123' },
    });
  });

  test('reports telemetry for token count events', async () => {
    const executorMock = setupActionExecutorMock('.gen-ai');
    executorMock.mockResolvedValue({
      actionId: '1',
      status: 'ok',
      // @ts-ignore
      data: mockGenAi,
    });
    await actionExecutor.execute(executeParams);
    expect(actionExecutorInitializationParams.analyticsService.reportEvent).toHaveBeenCalledWith(
      GEN_AI_TOKEN_COUNT_EVENT.eventType,
      { actionTypeId: '.gen-ai', completion_tokens: 9, prompt_tokens: 10, total_tokens: 19 }
    );
  });

  test('reports telemetry for token count events with additional properties', async () => {
    const executorMock = setupActionExecutorMock('.gen-ai', undefined, {
      defaultModel: 'gpt-4',
      apiProvider: 'OpenAI',
    });

    executorMock.mockResolvedValue({
      actionId: '1',
      status: 'ok',
      // @ts-ignore
      data: mockGenAi,
    });

    await actionExecutor.execute(executeParams);
    expect(actionExecutorInitializationParams.analyticsService.reportEvent).toHaveBeenCalledWith(
      GEN_AI_TOKEN_COUNT_EVENT.eventType,
      {
        actionTypeId: '.gen-ai',
        completion_tokens: 9,
        prompt_tokens: 10,
        total_tokens: 19,
        model: 'gpt-4',
        provider: 'OpenAI',
      }
    );
  });
});

function setupActionExecutorMock(
  actionTypeId = 'test',
  validationOverride?: ConnectorType['validate'],
  additionalConfig?: Record<string, unknown>
): jest.MockedFunction<NonNullable<ConnectorType['executor']>> {
  const executor = jest.fn();
  const thisConnectorType = {
    ...connectorType,
    ...(validationOverride ? { validate: validationOverride } : {}),
    executor,
  };
  const actionSavedObject = {
    id: '1',
    type: 'action',
    attributes: {
      name: 'action-1',
      actionTypeId,
      config: {
        bar: true,
        ...additionalConfig,
      },
      secrets: {
        baz: true,
      },
      isMissingSecrets: false,
    },
    references: [],
  };
  encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(actionSavedObject);
  connectorTypeRegistry.get.mockReturnValueOnce(thisConnectorType);
  return executor;
}

describe('execute() - optional params validator', () => {
  test('handles action types without params validator', async () => {
    const connectorTypeWithoutParams: ConnectorType = {
      id: 'test-without-params',
      name: 'Test Without Params',
      minimumLicenseRequired: 'basic',
      supportedFeatureIds: ['workflows'],
      validate: {
        config: { schema: z.object({}) },
        secrets: { schema: z.object({}) },
        // params validator is missing
      },
      executor: jest.fn().mockResolvedValue({ status: 'ok', actionId: CONNECTOR_ID }),
    };

    connectorTypeRegistry.get.mockReturnValueOnce(connectorTypeWithoutParams);
    encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce({
      id: CONNECTOR_ID,
      type: 'action',
      attributes: {
        actionTypeId: 'test-without-params',
        name: 'test',
        config: {},
        secrets: {},
        isMissingSecrets: false,
      },
      references: [],
    });

    await expect(actionExecutor.execute(executeParams)).rejects.toThrow(
      'Connector type "test-without-params" does not have a params validator and cannot be executed.'
    );
    expect(eventLogger.logEvent).not.toHaveBeenCalled();
  });

  test('throws error when action type does not have executor', async () => {
    const connectorTypeWithoutExecutor: ConnectorType = {
      id: 'test-without-executor',
      name: 'Test Without Executor',
      minimumLicenseRequired: 'basic',
      supportedFeatureIds: ['workflows'],
      validate: {
        config: { schema: z.object({}) },
        secrets: { schema: z.object({}) },
        params: { schema: z.object({}) },
      },
      // executor is missing
    };

    connectorTypeRegistry.get.mockReturnValueOnce(connectorTypeWithoutExecutor);
    encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce({
      id: CONNECTOR_ID,
      type: 'action',
      attributes: {
        actionTypeId: 'test-without-executor',
        name: 'test',
        config: {},
        secrets: {},
        isMissingSecrets: false,
      },
      references: [],
    });

    await expect(actionExecutor.execute(executeParams)).rejects.toThrow(
      'Connector type "test-without-executor" does not have an execute function and cannot be executed.'
    );
    expect(eventLogger.logEvent).not.toHaveBeenCalled();
  });
});

describe('execute() - spaceId override', () => {
  test('uses the provided spaceId instead of deriving from request', async () => {
    encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
      connectorSavedObject
    );
    connectorTypeRegistry.get.mockReturnValueOnce(connectorType);

    await actionExecutor.execute({
      ...executeParams,
      spaceId: asSpaceId('override-space'),
    });

    // The action should be fetched from the override space namespace
    expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).toHaveBeenCalledWith(
      'action',
      CONNECTOR_ID,
      { namespace: 'override-space' }
    );
  });

  test('falls back to deriving spaceId from request when spaceId is not provided', async () => {
    encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
      connectorSavedObject
    );
    connectorTypeRegistry.get.mockReturnValueOnce(connectorType);

    await actionExecutor.execute(executeParams);

    // The action should be fetched from the namespace derived from request
    expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).toHaveBeenCalledWith(
      'action',
      CONNECTOR_ID,
      { namespace: 'some-namespace' }
    );
  });
});

describe('execute() - EARS structured logging', () => {
  const earsExecutor = jest.fn();
  const earsConnectorType: jest.Mocked<ConnectorType> = {
    ...connectorType,
    id: 'test-ears',
    validate: {
      config: { schema: z.object({ bar: z.boolean(), authType: z.string().optional() }) },
      secrets: { schema: z.object({ baz: z.boolean(), authType: z.string().optional() }) },
      params: { schema: z.object({ foo: z.boolean() }) },
    },
    executor: earsExecutor,
  };

  const setup = ({
    authMode,
    authType,
    executorResult = { status: 'ok', actionId: CONNECTOR_ID },
    secrets = { baz: true },
  }: {
    authMode?: 'per-user' | 'shared';
    authType?: string;
    secrets?: Record<string, unknown> | null;
    executorResult?: Awaited<ReturnType<NonNullable<ConnectorType['executor']>>>;
  }) => {
    encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce({
      id: CONNECTOR_ID,
      type: 'action',
      attributes: {
        name: 'ears-connector',
        actionTypeId: 'test-ears',
        authMode,
        config: { bar: true, ...(authType ? { authType } : {}) },
        secrets,
        isMissingSecrets: false,
      },
      references: [],
    });
    earsExecutor.mockResolvedValueOnce(executorResult);
    connectorTypeRegistry.get.mockReturnValueOnce(earsConnectorType);
  };

  const earsLines = () =>
    [...loggerMock.info.mock.calls, ...loggerMock.warn.mock.calls].filter(([, meta]) =>
      (meta as { tags?: string[] } | undefined)?.tags?.includes('ears')
    );

  test('logs one line per execution for a per-user EARS connector', async () => {
    setup({ authMode: 'per-user', authType: 'ears' });

    await actionExecutor.execute(executeParams);

    expect(earsLines()).toEqual([
      [
        `EARS execute success: connectorId=${CONNECTOR_ID} profileUid=${mockUser.profile_uid} spaceId=some-namespace executionId=${ACTION_EXECUTION_ID} actionTypeId=test-ears`,
        { tags: ['ears', 'execute', 'success'] },
      ],
    ]);
  });

  test('executes a per-user connector that has no secrets without throwing', async () => {
    setup({ authMode: 'per-user', secrets: null });

    await expect(actionExecutor.execute(executeParams)).resolves.toEqual(
      expect.objectContaining({ status: 'ok' })
    );
    expect(earsLines()).toEqual([]);
  });

  test('logs a failure line when the connector execution errors', async () => {
    setup({
      authMode: 'per-user',
      authType: 'ears',
      executorResult: { status: 'error', actionId: CONNECTOR_ID, message: 'boom' },
    });

    await actionExecutor.execute(executeParams);

    expect(earsLines()).toEqual([
      [
        expect.stringContaining('EARS execute failure: connectorId=1'),
        { tags: ['ears', 'execute', 'failure'] },
      ],
    ]);
  });

  test('does not log for a shared-auth EARS connector', async () => {
    setup({ authMode: 'shared', authType: 'ears' });

    await actionExecutor.execute(executeParams);

    expect(earsLines()).toEqual([]);
  });

  test('does not log for a per-user connector that is not EARS', async () => {
    setup({ authMode: 'per-user', authType: 'oauth_authorization_code' });

    await actionExecutor.execute(executeParams);

    expect(earsLines()).toEqual([]);
  });
});

describe('execute() - outbound actions off', () => {
  const OUTBOUND_OFF_MESSAGE =
    'Outbound actions are turned off for this connector. Turn them on to run or test actions.';

  // Secrets and config are strict, so a schema check would fail on the empty values.
  const strictDualType = (): jest.Mocked<ConnectorType> & { executor: jest.Mock } => ({
    ...connectorType,
    id: '.slack2',
    validate: {
      config: { schema: z.object({ instanceUrl: z.string() }) },
      secrets: { schema: z.object({ token: z.string() }) },
      params: { schema: z.object({ subAction: z.string().optional() }).passthrough() },
    },
    executor: jest.fn(),
  });

  const dualSavedObject = (config: Record<string, unknown>) => ({
    ...connectorSavedObject,
    attributes: {
      ...connectorSavedObject.attributes,
      actionTypeId: '.slack2',
      config,
      secrets: {},
    },
  });

  beforeEach(() => {
    connectorTypeRegistry.isSpecActionType.mockReturnValue(false);
  });

  test('returns a user error before schema validation for a dual connector with outbound off', async () => {
    const dualType = strictDualType();
    encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
      dualSavedObject({ outboundEnabled: false })
    );
    connectorTypeRegistry.get.mockReturnValueOnce(dualType);

    const result = await actionExecutor.execute({ ...executeParams, params: {} });

    expect(result).toEqual({
      actionId: CONNECTOR_ID,
      status: 'error',
      message: OUTBOUND_OFF_MESSAGE,
      retry: false,
      errorSource: TaskErrorSource.USER,
    });
    expect(dualType.executor).not.toHaveBeenCalled();
  });

  test('gives the same result for the _test sub-action', async () => {
    const dualType = strictDualType();
    encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
      dualSavedObject({ outboundEnabled: false })
    );
    connectorTypeRegistry.get.mockReturnValueOnce(dualType);

    const result = await actionExecutor.execute({
      ...executeParams,
      params: { subAction: '_test' },
    });

    expect(result.status).toBe('error');
    expect(result.message).toBe(OUTBOUND_OFF_MESSAGE);
    expect(dualType.executor).not.toHaveBeenCalled();
  });

  test('gives the same result for an in-memory connector with outbound off', async () => {
    const dualType = strictDualType();
    connectorTypeRegistry.get.mockReturnValueOnce(dualType);

    const result = await actionExecutor.execute({
      ...executeParams,
      actionId: 'preconfigured-dual-off',
      params: {},
    });

    expect(result.status).toBe('error');
    expect(result.message).toBe(OUTBOUND_OFF_MESSAGE);
    expect(result.errorSource).toBe(TaskErrorSource.USER);
    expect(dualType.executor).not.toHaveBeenCalled();
    expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).not.toHaveBeenCalled();
  });

  test('does not retry a task execution', async () => {
    const dualType = strictDualType();
    encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
      dualSavedObject({ outboundEnabled: false })
    );
    connectorTypeRegistry.get.mockReturnValueOnce(dualType);

    const result = await actionExecutor.execute({
      ...executeParams,
      params: {},
      taskInfo: { scheduled: new Date(), attempts: 0 },
    });

    expect(result.status).toBe('error');
    expect(result.retry).toBe(false);
  });

  test('writes the execute-start and failed execute event log entries', async () => {
    encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
      dualSavedObject({ outboundEnabled: false })
    );
    connectorTypeRegistry.get.mockReturnValueOnce(strictDualType());

    await actionExecutor.execute({ ...executeParams, params: {} });

    expect(eventLogger.logEvent).toHaveBeenCalledTimes(2);
    expect(eventLogger.logEvent).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ event: expect.objectContaining({ action: 'execute-start' }) })
    );
    expect(eventLogger.logEvent).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        event: expect.objectContaining({ action: 'execute', outcome: 'failure' }),
        error: expect.objectContaining({ message: OUTBOUND_OFF_MESSAGE }),
      })
    );
  });

  test('runs a dual connector that has no config key', async () => {
    const dualType = strictDualType();
    dualType.validate.config = { schema: z.object({}) };
    dualType.validate.secrets = { schema: z.object({}) };
    dualType.executor.mockResolvedValue({ actionId: CONNECTOR_ID, status: 'ok' });
    encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
      dualSavedObject({})
    );
    connectorTypeRegistry.get.mockReturnValueOnce(dualType);

    const result = await actionExecutor.execute({ ...executeParams, params: {} });

    expect(result.status).toBe('ok');
    expect(dualType.executor).toHaveBeenCalled();
  });

  test('ignores the key on a connector that is not dual', async () => {
    const nonDualType: jest.Mocked<ConnectorType> & { executor: jest.Mock } = {
      ...connectorType,
      executor: jest.fn().mockResolvedValue({ actionId: CONNECTOR_ID, status: 'ok' }),
    };
    encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce({
      ...connectorSavedObject,
      attributes: {
        ...connectorSavedObject.attributes,
        config: { bar: true, outboundEnabled: false },
      },
    });
    connectorTypeRegistry.get.mockReturnValueOnce(nonDualType);

    const result = await actionExecutor.execute(executeParams);

    expect(result.status).toBe('ok');
    expect(nonDualType.executor).toHaveBeenCalled();
  });
});

describe('execute() - spec version dispatch', () => {
  const savedObjectWithPin = (specVersion?: string) => ({
    ...connectorSavedObject,
    attributes: { ...connectorSavedObject.attributes, ...(specVersion ? { specVersion } : {}) },
  });

  test('passes the connector pin to actionTypeRegistry.get and runs that version', async () => {
    const customValidator = jest.fn();
    const executor = jest.fn().mockResolvedValue({ status: 'ok', actionId: CONNECTOR_ID });
    const pinnedType: ConnectorType = {
      ...connectorType,
      globalAuthHeaders: { 'x-version': '1.0' },
      validate: {
        config: { schema: z.object({}).passthrough(), customValidator },
        secrets: { schema: z.object({}).passthrough(), customValidator },
        params: { schema: z.object({}).passthrough(), customValidator },
      },
      executor,
    };
    encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
      savedObjectWithPin('1.0')
    );
    connectorTypeRegistry.get.mockReturnValueOnce(pinnedType);

    await actionExecutor.execute(executeParams);

    expect(connectorTypeRegistry.get).toHaveBeenCalledWith('test', '1.0', {
      requireMajorOne: true,
    });
    expect(customValidator).toHaveBeenCalledTimes(3);
    expect(executor).toHaveBeenCalledWith(
      expect.objectContaining({ globalAuthHeaders: { 'x-version': '1.0' } })
    );
  });

  test('passes undefined when the connector has no pin', async () => {
    const executor = jest.fn().mockResolvedValue({ status: 'ok', actionId: CONNECTOR_ID });
    encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
      savedObjectWithPin()
    );
    connectorTypeRegistry.get.mockReturnValueOnce({ ...connectorType, executor });

    await actionExecutor.execute(executeParams);

    expect(connectorTypeRegistry.get).toHaveBeenCalledWith('test', undefined, {
      requireMajorOne: true,
    });
    expect(executor).toHaveBeenCalledTimes(1);
  });

  test('an in-memory connector without a pin uses the no-pin path', async () => {
    const executor = jest.fn().mockResolvedValue({ status: 'ok', actionId: CONNECTOR_ID });
    connectorTypeRegistry.get.mockReturnValueOnce({
      ...connectorType,
      validate: {
        config: { schema: z.object({}).passthrough() },
        secrets: { schema: z.object({}).passthrough() },
        params: { schema: z.object({}).passthrough() },
      },
      executor,
    });

    await actionExecutor.execute({ ...executeParams, actionId: 'preconfigured' });

    expect(connectorTypeRegistry.get).toHaveBeenCalledWith('test', undefined, {
      requireMajorOne: true,
    });
    expect(executor).toHaveBeenCalledTimes(1);
  });

  describe('recording the executed spec version in the event log', () => {
    const specTypeAt = (specVersion: string, executor = jest.fn()): ConnectorType => {
      executor.mockResolvedValue({ status: 'ok', actionId: CONNECTOR_ID });
      return {
        ...connectorType,
        validate: {
          config: { schema: z.object({}).passthrough() },
          secrets: { schema: z.object({}).passthrough() },
          params: { schema: z.object({}).passthrough() },
        },
        executor,
        spec: {
          metadata: { id: 'test', specVersion },
        } as unknown as ConnectorType['spec'],
      };
    };

    const loggedActions = () =>
      eventLogger.logEvent.mock.calls.map(([event]) => ({
        action: event?.event?.action,
        specVersion: event?.kibana?.action?.spec_version,
        hasSpecVersion: Object.prototype.hasOwnProperty.call(
          event?.kibana?.action ?? {},
          'spec_version'
        ),
      }));

    test('records the executed definition version of the pin on execute-start and execute', async () => {
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        savedObjectWithPin('1.0')
      );
      connectorTypeRegistry.get.mockReturnValueOnce(specTypeAt('1.0.0'));

      await actionExecutor.execute(executeParams);

      expect(loggedActions()).toEqual([
        { action: 'execute-start', specVersion: '1.0.0', hasSpecVersion: true },
        { action: 'execute', specVersion: '1.0.0', hasSpecVersion: true },
      ]);
    });

    test('records the resolved 1.y version when the connector has no pin', async () => {
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        savedObjectWithPin()
      );
      connectorTypeRegistry.get.mockReturnValueOnce(specTypeAt('1.3.0'));

      await actionExecutor.execute(executeParams);

      expect(loggedActions()).toEqual([
        { action: 'execute-start', specVersion: '1.3.0', hasSpecVersion: true },
        { action: 'execute', specVersion: '1.3.0', hasSpecVersion: true },
      ]);
    });

    test('omits spec_version for connector types without a spec version', async () => {
      const executor = jest.fn().mockResolvedValue({ status: 'ok', actionId: CONNECTOR_ID });
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        savedObjectWithPin()
      );
      connectorTypeRegistry.get.mockReturnValueOnce({ ...connectorType, executor });

      await actionExecutor.execute(executeParams);

      expect(loggedActions()).toEqual([
        { action: 'execute-start', specVersion: undefined, hasSpecVersion: false },
        { action: 'execute', specVersion: undefined, hasSpecVersion: false },
      ]);
    });

    test('omits spec_version when the version cannot be resolved', async () => {
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        savedObjectWithPin('1.4')
      );
      connectorTypeRegistry.get.mockImplementationOnce(() => {
        throw new SpecVersionUnavailableError({
          reason: 'not_loaded',
          actionTypeId: 'test',
          specVersion: '1.4',
        });
      });

      await actionExecutor.execute(executeParams);

      expect(loggedActions()).toEqual([
        { action: 'execute-start', specVersion: undefined, hasSpecVersion: false },
        { action: 'execute', specVersion: undefined, hasSpecVersion: false },
      ]);
    });
  });

  describe('connector_execute audit event for connectors without a spec version', () => {
    test('is not emitted', async () => {
      const auditLogger = auditLoggerMock.create();
      jest.mocked(securityMockStart.audit.asScoped).mockReturnValue(auditLogger);
      connectorTypeRegistry.isSpecActionType.mockReturnValue(false);
      const executor = jest.fn().mockResolvedValue({ status: 'ok', actionId: CONNECTOR_ID });
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        savedObjectWithPin()
      );
      connectorTypeRegistry.get.mockReturnValueOnce({ ...connectorType, executor });

      await actionExecutor.execute(executeParams);

      expect(executor).toHaveBeenCalledTimes(1);
      expect(auditLogger.log).not.toHaveBeenCalled();
    });

    test('is not emitted when the execution fails validation', async () => {
      const auditLogger = auditLoggerMock.create();
      jest.mocked(securityMockStart.audit.asScoped).mockReturnValue(auditLogger);
      connectorTypeRegistry.isSpecActionType.mockReturnValue(false);
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        savedObjectWithPin()
      );
      connectorTypeRegistry.get.mockReturnValueOnce({
        ...connectorType,
        executor: jest.fn(),
        validate: {
          ...connectorType.validate,
          params: {
            schema: z.object({ required: z.string() }),
          },
        },
      });

      await actionExecutor.execute(executeParams);

      expect(auditLogger.log).not.toHaveBeenCalled();
    });

    test('executes when the scoped audit logger is not available', async () => {
      const executor = jest.fn().mockResolvedValue({ status: 'ok', actionId: CONNECTOR_ID });
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        savedObjectWithPin()
      );
      connectorTypeRegistry.get.mockReturnValueOnce({ ...connectorType, executor });

      const result = await actionExecutor.execute(executeParams);

      expect(result.status).toBe('ok');
      expect(executor).toHaveBeenCalledTimes(1);
    });
  });

  describe('when the version is unavailable', () => {
    const mockUnavailableGet = (
      reason: 'not_loaded' | 'cannot_build' | 'invalid_version',
      specVersion = '1.4'
    ) => {
      connectorTypeRegistry.get.mockImplementationOnce(() => {
        throw new SpecVersionUnavailableError({
          reason,
          actionTypeId: 'test',
          specVersion,
        });
      });
    };

    test('not_loaded returns a retryable error that names the version', async () => {
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        savedObjectWithPin('1.4')
      );
      mockUnavailableGet('not_loaded');

      const result = await actionExecutor.execute(executeParams);

      expect(result).toEqual({
        actionId: CONNECTOR_ID,
        status: 'error',
        retry: true,
        errorSource: TaskErrorSource.FRAMEWORK,
        message: expect.stringContaining('"1.4"'),
      });
      expect(result.message).toMatch(/retry/i);
      expect(eventLogger.logEvent).toHaveBeenCalledTimes(2);
      expect(eventLogger.logEvent).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ event: expect.objectContaining({ action: 'execute-start' }) })
      );
      expect(eventLogger.logEvent).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          event: expect.objectContaining({ action: 'execute', outcome: 'failure' }),
          error: { message: result.message },
        })
      );
    });

    test('cannot_build returns a non-retryable error with the version and the Kibana version', async () => {
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        savedObjectWithPin('1.4')
      );
      mockUnavailableGet('cannot_build');

      const result = await actionExecutor.execute(executeParams);

      expect(result).toEqual({
        actionId: CONNECTOR_ID,
        status: 'error',
        retry: false,
        errorSource: TaskErrorSource.FRAMEWORK,
        message: expect.stringContaining('"1.4"'),
      });
      expect(result.message).toContain(KIBANA_VERSION);
    });

    test('invalid_version returns a non-retryable error naming the bad pin', async () => {
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        savedObjectWithPin('abc')
      );
      mockUnavailableGet('invalid_version', 'abc');

      const result = await actionExecutor.execute(executeParams);

      expect(result).toEqual({
        actionId: CONNECTOR_ID,
        status: 'error',
        retry: false,
        errorSource: TaskErrorSource.FRAMEWORK,
        message: expect.stringContaining('"abc"'),
      });
      expect(result.message).toMatch(/not a valid "major\.minor"/i);
    });

    test('records the metric with errorType other', async () => {
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        savedObjectWithPin('1.4')
      );
      mockUnavailableGet('not_loaded');

      const addSpy = jest.spyOn(connectorExecuteCounter, 'add').mockImplementation(() => {});

      await actionExecutor.execute(executeParams);

      expect(addSpy).toHaveBeenCalledWith(
        1,
        expect.objectContaining({
          success: false,
          'error.type': 'other',
          'error.source': 'framework',
        })
      );
      addSpy.mockRestore();
    });
  });
});

describe('execute() - patch resolution with a real registry', () => {
  const savedObjectWithPin = (specVersion?: string) => ({
    ...connectorSavedObject,
    attributes: { ...connectorSavedObject.attributes, ...(specVersion ? { specVersion } : {}) },
  });

  interface PatchProbe {
    executor: jest.Mock;
    validator: jest.Mock;
  }

  let realRegistry: ActionTypeRegistry;
  let probes: Record<string, PatchProbe>;

  const registerPatch = (version: string) => {
    const executor = jest.fn().mockResolvedValue({ status: 'ok', actionId: CONNECTOR_ID });
    const validator = jest.fn();
    probes[version] = { executor, validator };
    realRegistry.registerNewVersion(
      {
        ...connectorType,
        validate: {
          config: { schema: z.object({}).passthrough(), customValidator: validator },
          secrets: { schema: z.object({}).passthrough(), customValidator: validator },
          params: { schema: z.object({}).passthrough(), customValidator: validator },
        },
        executor,
        spec: { metadata: { id: 'test' } } as unknown as ConnectorType['spec'],
      },
      version
    );
  };

  const loggedSpecVersions = () =>
    eventLogger.logEvent.mock.calls.map(([event]) => ({
      action: event?.event?.action,
      specVersion: event?.kibana?.action?.spec_version,
    }));

  beforeEach(() => {
    probes = {};
    const actionsConfigUtils = actionsConfigMock.create();
    const licenseState = licenseStateMock.create();
    realRegistry = new ActionTypeRegistry({
      licensing: licensingMock.createSetup(),
      taskManager: taskManagerMock.createSetup(),
      taskRunnerFactory: new TaskRunnerFactory(
        new ActionExecutor({ isESOCanEncrypt: true, connectorRateLimiter }),
        inMemoryMetricsMock.create()
      ),
      actionsConfigUtils,
      licenseState,
      inMemoryConnectors: [],
    });
    connectorTypeRegistry.get.mockImplementation((id, version, options) =>
      realRegistry.get(id, version, options)
    );
    for (const version of ['1.5.0', '1.5.1', '1.6.0']) {
      registerPatch(version);
    }
  });

  test('validates and runs a connector pinned to 1.5 with the 1.5.1 type and logs 1.5.1', async () => {
    encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
      savedObjectWithPin('1.5')
    );

    const result = await actionExecutor.execute(executeParams);

    expect(result.status).toBe('ok');
    expect(probes['1.5.1'].validator).toHaveBeenCalledTimes(3);
    expect(probes['1.5.1'].executor).toHaveBeenCalledTimes(1);
    for (const other of ['1.5.0', '1.6.0']) {
      expect(probes[other].validator).not.toHaveBeenCalled();
      expect(probes[other].executor).not.toHaveBeenCalled();
    }
    expect(loggedSpecVersions()).toEqual([
      { action: 'execute-start', specVersion: '1.5.1' },
      { action: 'execute', specVersion: '1.5.1' },
    ]);
  });

  test('runs an unpinned connector with the newest 1.y type', async () => {
    encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
      savedObjectWithPin()
    );

    await actionExecutor.execute(executeParams);

    expect(probes['1.6.0'].executor).toHaveBeenCalledTimes(1);
    expect(probes['1.5.1'].executor).not.toHaveBeenCalled();
    expect(loggedSpecVersions()).toEqual([
      { action: 'execute-start', specVersion: '1.6.0' },
      { action: 'execute', specVersion: '1.6.0' },
    ]);
  });

  describe('when the highest patch of the pin cannot be built', () => {
    beforeEach(() => {
      realRegistry.markUnbuildableVersion('test', '1.5.3');
    });

    test('fails closed with a non-retryable error that names the patch and the Kibana version', async () => {
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        savedObjectWithPin('1.5')
      );

      const result = await actionExecutor.execute(executeParams);

      expect(result).toEqual({
        actionId: CONNECTOR_ID,
        status: 'error',
        retry: false,
        errorSource: TaskErrorSource.FRAMEWORK,
        message: expect.stringContaining('"1.5.3"'),
      });
      expect(result.message).toContain(KIBANA_VERSION);
      for (const probe of Object.values(probes)) {
        expect(probe.executor).not.toHaveBeenCalled();
      }
    });

    test('records no spec_version on the failed execution events', async () => {
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        savedObjectWithPin('1.5')
      );

      await actionExecutor.execute(executeParams);

      expect(loggedSpecVersions()).toEqual([
        { action: 'execute-start', specVersion: undefined },
        { action: 'execute', specVersion: undefined },
      ]);
    });

    test('does not affect a connector pinned to another minor', async () => {
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        savedObjectWithPin('1.6')
      );

      const result = await actionExecutor.execute(executeParams);

      expect(result.status).toBe('ok');
      expect(probes['1.6.0'].executor).toHaveBeenCalledTimes(1);
    });
  });

  test('a pin with no loaded and no unbuildable patch stays retryable', async () => {
    encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
      savedObjectWithPin('1.4')
    );

    const result = await actionExecutor.execute(executeParams);

    expect(result).toEqual(
      expect.objectContaining({
        status: 'error',
        retry: true,
        message: expect.stringContaining('"1.4"'),
      })
    );
  });

  test('runs a higher patch added after the first run with no saved object write', async () => {
    encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValue(
      savedObjectWithPin('1.5')
    );
    await actionExecutor.execute(executeParams);
    expect(probes['1.5.1'].executor).toHaveBeenCalledTimes(1);

    registerPatch('1.5.2');
    await actionExecutor.execute(executeParams);

    expect(probes['1.5.2'].executor).toHaveBeenCalledTimes(1);
    expect(probes['1.5.1'].executor).toHaveBeenCalledTimes(1);
  });

  describe('connector_execute audit event', () => {
    let auditLogger: ReturnType<typeof auditLoggerMock.create>;

    beforeEach(() => {
      auditLogger = auditLoggerMock.create();
      jest.mocked(securityMockStart.audit.asScoped).mockReturnValue(auditLogger);
      connectorTypeRegistry.isSpecActionType.mockReturnValue(true);
    });

    test('records the resolved major.minor.patch of a pinned connector', async () => {
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        savedObjectWithPin('1.5')
      );

      await actionExecutor.execute(executeParams);

      expect(securityMockStart.audit.asScoped).toHaveBeenCalledWith(executeParams.request);
      expect(auditLogger.log).toHaveBeenCalledTimes(1);
      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({ action: 'connector_execute', outcome: 'success' }),
          kibana: {
            saved_object: { type: 'action', id: CONNECTOR_ID },
            connector: { spec_version: '1.5.1' },
          },
        })
      );
    });

    test('records the newest 1.y.z for an unpinned connector', async () => {
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        savedObjectWithPin()
      );

      await actionExecutor.execute(executeParams);

      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          kibana: expect.objectContaining({ connector: { spec_version: '1.6.0' } }),
        })
      );
    });

    test('records a failure without a version when the highest patch cannot be built', async () => {
      realRegistry.markUnbuildableVersion('test', '1.5.3');
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        savedObjectWithPin('1.5')
      );

      await actionExecutor.execute(executeParams);

      expect(auditLogger.log).toHaveBeenCalledTimes(1);
      const [auditEvent] = auditLogger.log.mock.calls[0];
      expect(auditEvent?.event?.action).toBe('connector_execute');
      expect(auditEvent?.event?.outcome).toBe('failure');
      expect(auditEvent?.error?.message).toContain('"1.5.3"');
      expect(auditEvent?.kibana).toEqual({ saved_object: { type: 'action', id: CONNECTOR_ID } });
    });

    test('records a failure with the version when the connector returns an error', async () => {
      probes['1.5.1'].executor.mockResolvedValueOnce({
        status: 'error',
        actionId: CONNECTOR_ID,
        message: 'boom',
      });
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        savedObjectWithPin('1.5')
      );

      await actionExecutor.execute(executeParams);

      expect(auditLogger.log).toHaveBeenCalledTimes(1);
      const [auditEvent] = auditLogger.log.mock.calls[0];
      expect(auditEvent?.event?.outcome).toBe('failure');
      expect(auditEvent?.kibana?.connector).toEqual({ spec_version: '1.5.1' });
    });

    test('uses the audit logger without a request for unsecured executions', async () => {
      const unscopedAuditLogger = auditLoggerMock.create();
      securityMockStart.audit.withoutRequest = unscopedAuditLogger;
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        savedObjectWithPin('1.5')
      );

      await actionExecutor.executeUnsecured(executeUnsecuredParams);

      expect(auditLogger.log).not.toHaveBeenCalled();
      expect(unscopedAuditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          kibana: expect.objectContaining({ connector: { spec_version: '1.5.1' } }),
        })
      );
    });

    test('still executes when no security service is configured', async () => {
      const executorWithoutSecurity = new ActionExecutor({
        isESOCanEncrypt: true,
        connectorRateLimiter,
      });
      executorWithoutSecurity.initialize({
        ...actionExecutorInitializationParams,
        security: undefined,
      });
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValueOnce(
        savedObjectWithPin('1.5')
      );

      const result = await executorWithoutSecurity.execute(executeParams);

      expect(result.status).toBe('ok');
      expect(probes['1.5.1'].executor).toHaveBeenCalledTimes(1);
      expect(auditLogger.log).not.toHaveBeenCalled();
    });
  });
});
