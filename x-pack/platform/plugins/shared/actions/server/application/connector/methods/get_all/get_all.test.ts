/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ActionsClient } from '../../../../actions_client';
import type { ActionsAuthorization } from '../../../../authorization/actions_authorization';
import { connectorTokenClientMock } from '../../../../lib/connector_token_client.mock';
import { getOAuthJwtAccessToken } from '../../../../lib/get_oauth_jwt_access_token';
import { getOAuthClientCredentialsAccessToken } from '../../../../lib/get_oauth_client_credentials_access_token';
import {
  savedObjectsClientMock,
  savedObjectsRepositoryMock,
} from '@kbn/core-saved-objects-api-server-mocks';
import { actionsAuthorizationMock } from '../../../../authorization/actions_authorization.mock';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { actionExecutorMock } from '../../../../lib/action_executor.mock';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import { auditLoggerMock } from '@kbn/security-plugin/server/audit/mocks';
import { usageCountersServiceMock } from '@kbn/usage-collection-plugin/server/usage_counters/usage_counters_service.mock';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type { Logger } from '@kbn/logging';
import { eventLogClientMock } from '@kbn/event-log-plugin/server/event_log_client.mock';
import type { ActionTypeRegistry } from '../../../../action_type_registry';
import { getAllUnsecured, getAllUnsecuredWithAcl } from './get_all';
import type { InferenceInferenceEndpointInfo } from '@elastic/elasticsearch/lib/api/types';
import { createMockInMemoryConnector } from '../../mocks';
import { encryptedSavedObjectsMock } from '@kbn/encrypted-saved-objects-plugin/server/mocks';
import type { AuthTypeRegistry } from '../../../../auth_types/auth_type_registry';
import { authTypeRegistryMock } from '../../../../auth_types/auth_type_registry.mock';
import { connectorTypeHasInboundEvents, connectorTypeIsDual } from '@kbn/connector-specs';

jest.mock('@kbn/connector-specs', () => {
  const actual = jest.requireActual('@kbn/connector-specs');
  return {
    ...actual,
    connectorTypeHasInboundEvents: jest.fn((actionTypeId: string) =>
      actual.connectorTypeHasInboundEvents(actionTypeId)
    ),
    connectorTypeIsDual: jest.fn((actionTypeId: string) =>
      actual.connectorTypeIsDual(actionTypeId)
    ),
  };
});

jest.mock('@kbn/core-saved-objects-utils-server', () => {
  const actual = jest.requireActual('@kbn/core-saved-objects-utils-server');
  return {
    ...actual,
    SavedObjectsUtils: {
      generateId: () => 'mock-saved-object-id',
    },
  };
});

jest.mock('../../../../lib/get_oauth_jwt_access_token', () => ({
  getOAuthJwtAccessToken: jest.fn(),
}));
jest.mock('../../../../lib/get_oauth_client_credentials_access_token', () => ({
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
const logger = loggingSystemMock.create().get() as jest.Mocked<Logger>;
const eventLogClient = eventLogClientMock.create();
const getEventLogClient = jest.fn();
const connectorTokenClient = connectorTokenClientMock.create();
const internalSavedObjectsRepository = savedObjectsRepositoryMock.create();
const encryptedSavedObjectsClient = encryptedSavedObjectsMock.createClient();
const getAxiosInstanceWithAuth = jest.fn();
const isESOCanEncrypt = true;
const testInMemoryConnectors: Array<ReturnType<typeof createMockInMemoryConnector>> = [];

let actionsClient: ActionsClient;
const actionTypeRegistry: ActionTypeRegistry = jest.fn() as unknown as ActionTypeRegistry;
const authTypeRegistry: AuthTypeRegistry =
  authTypeRegistryMock.create() as unknown as AuthTypeRegistry;
describe('getAll()', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    (connectorTypeHasInboundEvents as jest.Mock).mockImplementation((actionTypeId: string) =>
      jest.requireActual('@kbn/connector-specs').connectorTypeHasInboundEvents(actionTypeId)
    );
    (connectorTypeIsDual as jest.Mock).mockImplementation((actionTypeId: string) =>
      jest.requireActual('@kbn/connector-specs').connectorTypeIsDual(actionTypeId)
    );
    actionTypeRegistry.isDeprecated = jest.fn().mockReturnValue(false);
    testInMemoryConnectors.length = 0;
    actionsClient = new ActionsClient({
      logger,
      actionTypeRegistry,
      authTypeRegistry,
      unsecuredSavedObjectsClient,
      scopedClusterClient,
      kibanaIndices,
      inMemoryConnectors: testInMemoryConnectors,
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
    (getOAuthJwtAccessToken as jest.Mock).mockResolvedValue(`Bearer jwttokentokentoken`);
    (getOAuthClientCredentialsAccessToken as jest.Mock).mockResolvedValue(
      `Bearer clienttokentokentoken`
    );
    getEventLogClient.mockResolvedValue(eventLogClient);
  });

  describe('getAll()', () => {
    describe('authorization', () => {
      function getAllOperation(): ReturnType<ActionsClient['getAll']> {
        const expectedResult = {
          total: 1,
          per_page: 10,
          page: 1,
          saved_objects: [
            {
              id: '1',
              type: 'type',
              attributes: {
                name: 'test',
                config: {
                  foo: 'bar',
                },
              },
              score: 1,
              references: [],
            },
          ],
        };
        unsecuredSavedObjectsClient.find.mockResolvedValueOnce(expectedResult);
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
        return actionsClient.getAll();
      }

      test('ensures user is authorised to get the type of action', async () => {
        await getAllOperation();
        expect(authorization.ensureAuthorized).toHaveBeenCalledWith({ operation: 'get' });
      });

      test('throws when user is not authorised to create the type of action', async () => {
        authorization.ensureAuthorized.mockRejectedValue(
          new Error(`Unauthorized to get all actions`)
        );

        await expect(getAllOperation()).rejects.toMatchInlineSnapshot(
          `[Error: Unauthorized to get all actions]`
        );

        expect(authorization.ensureAuthorized).toHaveBeenCalledWith({ operation: 'get' });
      });
    });

    describe('auditLogger', () => {
      test('logs audit event when searching connectors', async () => {
        unsecuredSavedObjectsClient.find.mockResolvedValueOnce({
          total: 1,
          per_page: 10,
          page: 1,
          saved_objects: [
            {
              id: '1',
              type: 'type',
              attributes: {
                name: 'test',
                isMissingSecrets: false,
                config: {
                  foo: 'bar',
                },
              },
              score: 1,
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

        await actionsClient.getAll();

        expect(auditLogger.log).toHaveBeenCalledWith(
          expect.objectContaining({
            event: expect.objectContaining({
              action: 'connector_find',
              outcome: 'success',
            }),
            kibana: { saved_object: { id: '1', type: 'action' } },
          })
        );
      });

      test('logs audit event when not authorised to search connectors', async () => {
        authorization.ensureAuthorized.mockRejectedValue(new Error('Unauthorized'));

        await expect(actionsClient.getAll()).rejects.toThrow();

        expect(auditLogger.log).toHaveBeenCalledWith(
          expect.objectContaining({
            event: expect.objectContaining({
              action: 'connector_find',
              outcome: 'failure',
            }),
            error: { code: 'Error', message: 'Unauthorized' },
          })
        );
      });
    });

    test('calls unsecuredSavedObjectsClient with parameters and returns inMemoryConnectors correctly', async () => {
      const expectedResult = {
        total: 1,
        per_page: 10,
        page: 1,
        saved_objects: [
          {
            id: '1',
            type: 'type',
            attributes: {
              name: 'test',
              actionTypeId: '.test-connector-type',
              isMissingSecrets: false,
              config: {
                foo: 'bar',
              },
            },
            score: 1,
            references: [],
          },
        ],
      };
      unsecuredSavedObjectsClient.find.mockResolvedValueOnce(expectedResult);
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
          /**
           * System actions will not
           * be returned from getAll
           * if no options are provided
           */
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

      const result = await actionsClient.getAll();

      expect(result).toContainConnectorsFindResult([
        {
          id: '1',
          name: 'test',
          isMissingSecrets: false,
          config: { foo: 'bar' },
          referencedByCount: 6,
          authMode: 'shared',
        },
        {
          id: 'testPreconfigured',
          actionTypeId: '.slack',
          name: 'test',
          isPreconfigured: true,
          referencedByCount: 2,
          authMode: 'shared',
        },
      ]);
    });

    test('filters to sandbox-capable connectors when sandboxCapableOnly is true', async () => {
      unsecuredSavedObjectsClient.find.mockResolvedValueOnce({
        total: 2,
        per_page: 10,
        page: 1,
        saved_objects: [
          {
            id: 'github-1',
            type: 'action',
            attributes: {
              name: 'GitHub sandbox',
              actionTypeId: '.github',
              isMissingSecrets: false,
              config: { authType: 'bearer' },
            },
            score: 1,
            references: [],
          },
          {
            id: 'slack-1',
            type: 'action',
            attributes: {
              name: 'Slack',
              actionTypeId: '.slack',
              isMissingSecrets: false,
              config: { authType: 'webhook' },
            },
            score: 1,
            references: [],
          },
        ],
      });
      scopedClusterClient.asInternalUser.search.mockResponse(
        // @ts-expect-error not full search response
        {
          aggregations: {
            'github-1': { doc_count: 0 },
          },
        }
      );

      actionTypeRegistry.has = jest.fn((id: string) => id === '.github' || id === '.slack');
      actionTypeRegistry.get = jest.fn((id: string) => {
        if (id === '.github') {
          return {
            sandboxSupportedAuthTypes: ['bearer', 'oauth_authorization_code'],
            isSystemActionType: false,
            getSandboxHosts: () => ['api.github.com'],
          };
        }
        return { sandboxSupportedAuthTypes: [], isSystemActionType: false };
      }) as unknown as ActionTypeRegistry['get'];

      const result = await actionsClient.getAll({ sandboxCapableOnly: true });

      expect(result).toHaveLength(1);
      expect(result[0]).toEqual(
        expect.objectContaining({
          id: 'github-1',
          actionTypeId: '.github',
          config: { authType: 'bearer' },
        })
      );
    });

    test('keeps a preconfigured sandbox-capable connector with exposeConfig false', async () => {
      const preconfigured = { isPreconfigured: true, exposeConfig: false };
      testInMemoryConnectors.push(
        createMockInMemoryConnector({
          ...preconfigured,
          id: 'pre-github',
          actionTypeId: '.github',
          name: 'github',
          config: { authType: 'bearer' },
        }),
        createMockInMemoryConnector({
          ...preconfigured,
          id: 'pre-slack',
          actionTypeId: '.slack',
          name: 'slack',
          config: { authType: 'webhook' },
        })
      );
      unsecuredSavedObjectsClient.find.mockResolvedValueOnce({
        total: 0,
        per_page: 10,
        page: 1,
        saved_objects: [],
      });
      scopedClusterClient.asInternalUser.search.mockResponse(
        // @ts-expect-error not full search response
        { aggregations: { 'pre-github': { doc_count: 0 } } }
      );
      actionTypeRegistry.has = jest.fn(() => true);
      actionTypeRegistry.get = jest.fn((id: string) => ({
        sandboxSupportedAuthTypes: id === '.github' ? ['bearer'] : [],
        isSystemActionType: false,
        getSandboxHosts: () => ['api.github.com'],
      })) as unknown as ActionTypeRegistry['get'];

      const result = await actionsClient.getAll({ sandboxCapableOnly: true });

      expect(result.map(({ id }) => id)).toEqual(['pre-github']);
      expect(result[0]).not.toHaveProperty('config');
    });

    test('leaves out a sandbox-capable connector whose sandbox hosts are all invalid', async () => {
      unsecuredSavedObjectsClient.find.mockResolvedValueOnce({
        total: 2,
        per_page: 10,
        page: 1,
        saved_objects: [
          {
            id: 'http-valid',
            type: 'action',
            attributes: {
              name: 'Valid host',
              actionTypeId: '.http',
              isMissingSecrets: false,
              config: { url: 'https://api.example.com' },
            },
            score: 1,
            references: [],
          },
          {
            id: 'http-ipv6',
            type: 'action',
            attributes: {
              name: 'IPv6 host',
              actionTypeId: '.http',
              isMissingSecrets: false,
              config: { url: 'https://[::1]:9200' },
            },
            score: 1,
            references: [],
          },
        ],
      });
      scopedClusterClient.asInternalUser.search.mockResponse(
        // @ts-expect-error not full search response
        { aggregations: { 'http-valid': { doc_count: 0 }, 'http-ipv6': { doc_count: 0 } } }
      );
      actionTypeRegistry.has = jest.fn(() => true);
      actionTypeRegistry.get = jest.fn(() => ({
        isSandboxCapable: () => true,
        isSystemActionType: false,
        getSandboxHosts: ({ config }: { config: Record<string, unknown> }) => [
          new URL(config.url as string).hostname,
        ],
      })) as unknown as ActionTypeRegistry['get'];

      const result = await actionsClient.getAll({ sandboxCapableOnly: true });

      expect(result.map(({ id }) => id)).toEqual(['http-valid']);
    });

    test('get system actions correctly', async () => {
      const expectedResult = {
        total: 1,
        per_page: 10,
        page: 1,
        saved_objects: [
          {
            id: '1',
            type: 'type',
            attributes: {
              name: 'test',
              actionTypeId: '.test-connector-type',
              isMissingSecrets: false,
              config: {
                foo: 'bar',
              },
            },
            score: 1,
            references: [],
          },
        ],
      };
      unsecuredSavedObjectsClient.find.mockResolvedValueOnce(expectedResult);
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

      const result = await actionsClient.getAll({ includeSystemActions: true });

      expect(result).toContainConnectorsFindResult([
        {
          actionTypeId: '.cases',
          id: 'system-connector-.cases',
          isSystemAction: true,
          name: 'System action: .cases',
          referencedByCount: 2,
          authMode: 'shared',
        },
        {
          id: '1',
          name: 'test',
          isMissingSecrets: false,
          config: { foo: 'bar' },
          referencedByCount: 6,
          authMode: 'shared',
        },
        {
          id: 'testPreconfigured',
          actionTypeId: '.slack',
          name: 'test',
          isPreconfigured: true,
          referencedByCount: 2,
          authMode: 'shared',
        },
      ]);
    });

    test('validates connectors before return', async () => {
      unsecuredSavedObjectsClient.find.mockResolvedValueOnce({
        total: 1,
        per_page: 10,
        page: 1,
        saved_objects: [
          {
            id: '1',
            type: 'type',
            attributes: {
              name: 'test',
              isMissingSecrets: false,
              config: {
                foo: 'bar',
              },
            },
            score: 1,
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

      const result = await actionsClient.getAll({ includeSystemActions: true });
      expect(result).toContainConnectorsFindResult([
        {
          config: {
            foo: 'bar',
          },
          id: '1',
          isMissingSecrets: false,
          name: 'test',
          referencedByCount: 6,
          actionTypeId: undefined,
          authMode: 'shared',
        },
        {
          actionTypeId: '.slack',
          id: 'testPreconfigured',
          isPreconfigured: true,
          name: 'test',
          referencedByCount: 2,
          authMode: 'shared',
        },
      ]);

      expect(logger.warn).toHaveBeenCalledWith(
        'Error validating connector: 1, Error: [actionTypeId]: expected value of type [string] but got [undefined]'
      );
    });

    test('removes secrets before validation', async () => {
      const expectedResult = {
        total: 1,
        per_page: 10,
        page: 1,
        saved_objects: [
          {
            id: '1',
            type: 'type',
            attributes: {
              name: 'test',
              actionTypeId: 'test',
              isMissingSecrets: false,
              config: {
                foo: 'bar',
              },
              secrets: { foo: 'bar' },
            },
            score: 1,
            references: [],
          },
        ],
      };
      unsecuredSavedObjectsClient.find.mockResolvedValueOnce(expectedResult);
      scopedClusterClient.asInternalUser.search.mockResponse(
        // @ts-expect-error not full search response
        {
          aggregations: {
            '1': { doc_count: 6 },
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
        inMemoryConnectors: [],
        connectorTokenClient: connectorTokenClientMock.create(),
        getEventLogClient,
        encryptedSavedObjectsClient,
        isESOCanEncrypt,
        getAxiosInstanceWithAuth,
      });

      await actionsClient.getAll();

      expect(logger.warn).not.toHaveBeenCalled();
    });

    test('does not return last-saver identity fields', async () => {
      unsecuredSavedObjectsClient.find.mockResolvedValueOnce({
        total: 1,
        per_page: 10,
        page: 1,
        saved_objects: [
          {
            id: '1',
            type: 'action',
            attributes: {
              name: 'inbound',
              actionTypeId: '.inboundWebhook',
              isMissingSecrets: false,
              config: {},
              secrets: {},
              apiKey: 'should-not-leak',
              uiamApiKey: 'should-not-leak-uiam',
              uiamApiKeyExternal: false,
            },
            score: 1,
            references: [],
          },
        ],
      });
      scopedClusterClient.asInternalUser.search.mockResponse(
        // @ts-expect-error not full search response
        {
          aggregations: {
            '1': { doc_count: 1 },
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
        inMemoryConnectors: [],
        connectorTokenClient: connectorTokenClientMock.create(),
        getEventLogClient,
        encryptedSavedObjectsClient,
        isESOCanEncrypt,
        getAxiosInstanceWithAuth,
      });

      const result = await actionsClient.getAll();
      expect(result[0]).not.toHaveProperty('apiKey');
      expect(result[0]).not.toHaveProperty('uiamApiKey');
      expect(result[0]).not.toHaveProperty('uiamApiKeyExternal');
      expect(result[0]).not.toHaveProperty('secrets');
      expect(result[0].isInboundEventsEnabled).toBe(true);
    });

    test('reports inbound events off for a dual connector without identity', async () => {
      (connectorTypeHasInboundEvents as jest.Mock).mockImplementation(
        (actionTypeId: string) => actionTypeId === '.dual'
      );
      (connectorTypeIsDual as jest.Mock).mockImplementation(
        (actionTypeId: string) => actionTypeId === '.dual'
      );
      unsecuredSavedObjectsClient.find.mockResolvedValueOnce({
        total: 1,
        per_page: 10,
        page: 1,
        saved_objects: [
          {
            id: '1',
            type: 'action',
            attributes: {
              name: 'Datadog',
              actionTypeId: '.dual',
              isMissingSecrets: false,
              config: {},
              secrets: {},
            },
            score: 1,
            references: [],
          },
        ],
      });
      scopedClusterClient.asInternalUser.search.mockResponse(
        // @ts-expect-error not full search response
        {
          aggregations: {
            '1': { doc_count: 1 },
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
        inMemoryConnectors: [],
        connectorTokenClient: connectorTokenClientMock.create(),
        getEventLogClient,
        encryptedSavedObjectsClient,
        isESOCanEncrypt,
        getAxiosInstanceWithAuth,
      });

      const result = await actionsClient.getAll();
      expect(result[0].isInboundEventsEnabled).toBe(false);
    });

    test('reports inbound events on for a dual connector with identity', async () => {
      (connectorTypeHasInboundEvents as jest.Mock).mockImplementation(
        (actionTypeId: string) => actionTypeId === '.dual'
      );
      (connectorTypeIsDual as jest.Mock).mockImplementation(
        (actionTypeId: string) => actionTypeId === '.dual'
      );
      unsecuredSavedObjectsClient.find.mockResolvedValueOnce({
        total: 1,
        per_page: 10,
        page: 1,
        saved_objects: [
          {
            id: '1',
            type: 'action',
            attributes: {
              name: 'Datadog',
              actionTypeId: '.dual',
              isMissingSecrets: false,
              config: {},
              secrets: {},
              hasInboundEventIdentity: true,
              apiKey: 'should-not-enable-from-encrypted-key',
            },
            score: 1,
            references: [],
          },
        ],
      });
      scopedClusterClient.asInternalUser.search.mockResponse(
        // @ts-expect-error not full search response
        {
          aggregations: {
            '1': { doc_count: 1 },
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
        inMemoryConnectors: [],
        connectorTokenClient: connectorTokenClientMock.create(),
        getEventLogClient,
        encryptedSavedObjectsClient,
        isESOCanEncrypt,
        getAxiosInstanceWithAuth,
      });

      const result = await actionsClient.getAll();
      expect(result[0].isInboundEventsEnabled).toBe(true);
      expect(result[0]).not.toHaveProperty('apiKey');
      expect(result[0]).not.toHaveProperty('hasInboundEventIdentity');
    });

    test('reports inbound events on for an in-memory connector with events enabled', async () => {
      (connectorTypeHasInboundEvents as jest.Mock).mockImplementation(
        (actionTypeId: string) => actionTypeId === '.slack2'
      );
      (connectorTypeIsDual as jest.Mock).mockImplementation(
        (actionTypeId: string) => actionTypeId === '.slack2'
      );
      unsecuredSavedObjectsClient.find.mockResolvedValueOnce({
        total: 0,
        per_page: 10,
        page: 1,
        saved_objects: [],
      });
      scopedClusterClient.asInternalUser.search.mockResponse(
        // @ts-expect-error not full search response
        {
          aggregations: {
            'elastic-apps-slack': { doc_count: 0 },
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
            id: 'elastic-apps-slack',
            actionTypeId: '.slack2',
            name: 'Slack (Elastic app)',
            isPreconfigured: true,
            isDynamic: true,
            isInboundEventsEnabled: true,
          }),
        ],
        connectorTokenClient: connectorTokenClientMock.create(),
        getEventLogClient,
        encryptedSavedObjectsClient,
        isESOCanEncrypt,
        getAxiosInstanceWithAuth,
      });

      const result = await actionsClient.getAll();
      expect(result[0].isInboundEventsEnabled).toBe(true);
    });

    describe('outbound actions', () => {
      const savedObject = (id: string, actionTypeId: string, config: Record<string, unknown>) => ({
        id,
        type: 'action',
        attributes: {
          name: `Connector ${id}`,
          actionTypeId,
          isMissingSecrets: false,
          config,
          secrets: {},
        },
        score: 1,
        references: [],
      });

      beforeEach(() => {
        jest
          .mocked(connectorTypeIsDual)
          .mockImplementation(
            (actionTypeId: string) => actionTypeId === '.dual' || actionTypeId === '.slack2'
          );
        scopedClusterClient.asInternalUser.search.mockResponse(
          // @ts-expect-error not full search response
          {
            aggregations: Object.fromEntries(
              ['a', 'b', 'c', 'pre-off', 'pre-on'].map((id) => [id, { doc_count: 0 }])
            ),
          }
        );
      });

      test('reports the saved state for dual connectors and nothing for other types', async () => {
        unsecuredSavedObjectsClient.find.mockResolvedValueOnce({
          total: 3,
          per_page: 10,
          page: 1,
          saved_objects: [
            savedObject('a', '.dual', {}),
            savedObject('b', '.dual', { outboundEnabled: false }),
            savedObject('c', '.slack', { outboundEnabled: false }),
          ],
        });

        const result = await actionsClient.getAll();

        expect(result.find((c) => c.id === 'a')?.isOutboundActionsEnabled).toBe(true);
        expect(result.find((c) => c.id === 'b')?.isOutboundActionsEnabled).toBe(false);
        expect(result.find((c) => c.id === 'c')?.isOutboundActionsEnabled).toBeUndefined();
      });

      test('reads the state of a preconfigured connector from its raw config', async () => {
        unsecuredSavedObjectsClient.find.mockResolvedValueOnce({
          total: 0,
          per_page: 10,
          page: 1,
          saved_objects: [],
        });
        testInMemoryConnectors.push(
          createMockInMemoryConnector({
            id: 'pre-off',
            actionTypeId: '.slack2',
            name: 'Slack off',
            isPreconfigured: true,
            isDynamic: true,
            config: { outboundEnabled: false },
          }),
          createMockInMemoryConnector({
            id: 'pre-on',
            actionTypeId: '.slack2',
            name: 'Slack on',
            isPreconfigured: true,
            isDynamic: true,
            config: {},
          })
        );

        const result = await actionsClient.getAll();

        expect(result.find((c) => c.id === 'pre-off')?.isOutboundActionsEnabled).toBe(false);
        expect(result.find((c) => c.id === 'pre-on')?.isOutboundActionsEnabled).toBe(true);
      });
    });

    test('does not copy preconfigured inbound events onto a saved connector with the same id', async () => {
      (connectorTypeHasInboundEvents as jest.Mock).mockImplementation(
        (actionTypeId: string) => actionTypeId === '.slack2'
      );
      (connectorTypeIsDual as jest.Mock).mockImplementation(
        (actionTypeId: string) => actionTypeId === '.slack2'
      );
      unsecuredSavedObjectsClient.find.mockResolvedValueOnce({
        total: 1,
        per_page: 10,
        page: 1,
        saved_objects: [
          {
            id: 'elastic-apps-slack',
            type: 'action',
            attributes: {
              name: 'Saved Slack',
              actionTypeId: '.slack2',
              isMissingSecrets: false,
              config: {},
              secrets: {},
            },
            score: 1,
            references: [],
          },
        ],
      });
      scopedClusterClient.asInternalUser.search.mockResponse(
        // @ts-expect-error not full search response
        {
          aggregations: {
            'elastic-apps-slack': { doc_count: 0 },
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
            id: 'elastic-apps-slack',
            actionTypeId: '.slack2',
            name: 'Slack (Elastic app)',
            isPreconfigured: true,
            isDynamic: true,
            isInboundEventsEnabled: true,
          }),
        ],
        connectorTokenClient: connectorTokenClientMock.create(),
        getEventLogClient,
        encryptedSavedObjectsClient,
        isESOCanEncrypt,
        getAxiosInstanceWithAuth,
      });

      const result = await actionsClient.getAll();
      const saved = result.find((connector) => connector.isPreconfigured === false);
      const preconfigured = result.find((connector) => connector.isPreconfigured === true);
      expect(saved?.isInboundEventsEnabled).toBe(false);
      expect(preconfigured?.isInboundEventsEnabled).toBe(true);
    });

    test('does not copy a saved inbound identity onto a preconfigured connector with the same id', async () => {
      (connectorTypeHasInboundEvents as jest.Mock).mockImplementation(
        (actionTypeId: string) => actionTypeId === '.slack2'
      );
      (connectorTypeIsDual as jest.Mock).mockImplementation(
        (actionTypeId: string) => actionTypeId === '.slack2'
      );
      unsecuredSavedObjectsClient.find.mockResolvedValueOnce({
        total: 1,
        per_page: 10,
        page: 1,
        saved_objects: [
          {
            id: 'elastic-apps-slack',
            type: 'action',
            attributes: {
              name: 'Saved Slack',
              actionTypeId: '.slack2',
              isMissingSecrets: false,
              config: {},
              secrets: {},
              hasInboundEventIdentity: true,
            },
            score: 1,
            references: [],
          },
        ],
      });
      scopedClusterClient.asInternalUser.search.mockResponse(
        // @ts-expect-error not full search response
        {
          aggregations: {
            'elastic-apps-slack': { doc_count: 0 },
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
            id: 'elastic-apps-slack',
            actionTypeId: '.slack2',
            name: 'Slack (Elastic app)',
            isPreconfigured: true,
            isDynamic: true,
          }),
        ],
        connectorTokenClient: connectorTokenClientMock.create(),
        getEventLogClient,
        encryptedSavedObjectsClient,
        isESOCanEncrypt,
        getAxiosInstanceWithAuth,
      });

      const result = await actionsClient.getAll();
      const saved = result.find((connector) => connector.isPreconfigured === false);
      const preconfigured = result.find((connector) => connector.isPreconfigured === true);
      expect(saved?.isInboundEventsEnabled).toBe(true);
      expect(preconfigured?.isInboundEventsEnabled).toBe(false);
    });

    test('filters out inference connectors without endpoints', async () => {
      unsecuredSavedObjectsClient.find.mockResolvedValueOnce({
        total: 1,
        per_page: 10,
        page: 1,
        saved_objects: [],
      });

      scopedClusterClient.asInternalUser.search.mockResponse(
        // @ts-expect-error not full search response
        {
          aggregations: {
            testPreconfigured01: { doc_count: 2 },
            testPreconfigured02: { doc_count: 2 },
          },
        }
      );

      scopedClusterClient.asInternalUser.inference.get.mockResolvedValueOnce({
        endpoints: [{ inference_id: '2' } as InferenceInferenceEndpointInfo],
      });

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
            id: 'testPreconfigured01',
            actionTypeId: '.inference',
            name: 'test1',
            config: {
              inferenceId: '1',
            },
            isSystemAction: true,
          }),
          createMockInMemoryConnector({
            id: 'testPreconfigured02',
            actionTypeId: '.inference',
            name: 'test2',
            config: {
              inferenceId: '2',
            },
            isSystemAction: true,
          }),
        ],
        connectorTokenClient: connectorTokenClientMock.create(),
        getEventLogClient,
        encryptedSavedObjectsClient,
        isESOCanEncrypt,
        getAxiosInstanceWithAuth,
      });

      const result = await actionsClient.getAll({ includeSystemActions: true });
      expect(result).toContainConnectorsFindResult([
        {
          actionTypeId: '.inference',
          id: 'testPreconfigured02',
          isSystemAction: true,
          name: 'test2',
          referencedByCount: 2,
          authMode: 'shared',
        },
      ]);
    });

    test('returns deprecated connectors', async () => {
      // force registry to return deprecated true
      actionTypeRegistry.isDeprecated = jest.fn().mockReturnValue(true);
      unsecuredSavedObjectsClient.find.mockResolvedValueOnce({
        total: 1,
        per_page: 10,
        page: 1,
        saved_objects: [
          {
            id: '1',
            type: 'type',
            attributes: {
              name: 'test',
              actionTypeId: '.test-connector-type',
              isMissingSecrets: false,
              config: {
                foo: 'bar',
              },
            },
            score: 1,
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

      const result = await actionsClient.getAll({ includeSystemActions: true });
      expect(result).toContainConnectorsFindResult([
        {
          config: {
            foo: 'bar',
          },
          id: '1',
          name: 'test',
          referencedByCount: 6,
          isConnectorTypeDeprecated: true,
          isMissingSecrets: false,
          authMode: 'shared',
        },
        {
          actionTypeId: '.slack',
          id: 'testPreconfigured',
          isPreconfigured: true,
          name: 'test',
          referencedByCount: 2,
          isConnectorTypeDeprecated: true,
          authMode: 'shared',
        },
      ]);
    });

    test('returns connector with authMode "shared"', async () => {
      const expectedResult = {
        total: 1,
        per_page: 10,
        page: 1,
        saved_objects: [
          {
            id: '1',
            type: 'type',
            attributes: {
              name: 'test',
              actionTypeId: '.test-connector-type',
              isMissingSecrets: false,
              config: {
                foo: 'bar',
              },
            },
            score: 1,
            references: [],
          },
        ],
      };
      unsecuredSavedObjectsClient.find.mockResolvedValueOnce(expectedResult);
      scopedClusterClient.asInternalUser.search.mockResponse(
        // @ts-expect-error not full search response
        {
          aggregations: {
            '1': { doc_count: 6 },
            testWithAuthMode: { doc_count: 2 },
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
            id: 'testWithAuthMode',
            actionTypeId: '.webhook',
            isPreconfigured: true,
            name: 'test with authMode',
            config: {
              url: 'https://example.com',
            },
            authMode: 'shared',
          }),
        ],
        connectorTokenClient: connectorTokenClientMock.create(),
        getEventLogClient,
        encryptedSavedObjectsClient,
        isESOCanEncrypt,
        getAxiosInstanceWithAuth,
      });

      const result = await actionsClient.getAll();

      expect(result).toContainConnectorsFindResult([
        {
          id: '1',
          name: 'test',
          isMissingSecrets: false,
          config: { foo: 'bar' },
          referencedByCount: 6,
          authMode: 'shared',
        },
        {
          id: 'testWithAuthMode',
          actionTypeId: '.webhook',
          name: 'test with authMode',
          isPreconfigured: true,
          authMode: 'shared',
          referencedByCount: 2,
        },
      ]);
    });

    test('returns connector with authMode "per-user"', async () => {
      const expectedResult = {
        total: 1,
        per_page: 10,
        page: 1,
        saved_objects: [
          {
            id: '1',
            type: 'type',
            attributes: {
              name: 'test',
              actionTypeId: '.test-connector-type',
              isMissingSecrets: false,
              config: {
                foo: 'bar',
              },
            },
            score: 1,
            references: [],
          },
        ],
      };
      unsecuredSavedObjectsClient.find.mockResolvedValueOnce(expectedResult);
      scopedClusterClient.asInternalUser.search.mockResponse(
        // @ts-expect-error not full search response
        {
          aggregations: {
            '1': { doc_count: 6 },
            testWithPerUserAuth: { doc_count: 3 },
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
            id: 'testWithPerUserAuth',
            actionTypeId: '.webhook',
            isPreconfigured: true,
            name: 'test with per-user auth',
            config: {
              url: 'https://example.com',
            },
            authMode: 'per-user',
          }),
        ],
        connectorTokenClient: connectorTokenClientMock.create(),
        getEventLogClient,
        encryptedSavedObjectsClient,
        isESOCanEncrypt,
        getAxiosInstanceWithAuth,
      });

      const result = await actionsClient.getAll();

      expect(result).toContainConnectorsFindResult([
        {
          id: '1',
          name: 'test',
          isMissingSecrets: false,
          config: { foo: 'bar' },
          referencedByCount: 6,
          authMode: 'shared',
        },
        {
          id: 'testWithPerUserAuth',
          actionTypeId: '.webhook',
          name: 'test with per-user auth',
          isPreconfigured: true,
          authMode: 'per-user',
          referencedByCount: 3,
        },
      ]);
    });

    test('returns connector without authMode when not set', async () => {
      const expectedResult = {
        total: 1,
        per_page: 10,
        page: 1,
        saved_objects: [
          {
            id: '1',
            type: 'type',
            attributes: {
              name: 'test',
              actionTypeId: '.test-connector-type',
              isMissingSecrets: false,
              config: {
                foo: 'bar',
              },
            },
            score: 1,
            references: [],
          },
        ],
      };
      unsecuredSavedObjectsClient.find.mockResolvedValueOnce(expectedResult);
      scopedClusterClient.asInternalUser.search.mockResponse(
        // @ts-expect-error not full search response
        {
          aggregations: {
            '1': { doc_count: 6 },
            testWithoutAuthMode: { doc_count: 1 },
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
            id: 'testWithoutAuthMode',
            actionTypeId: '.slack',
            isPreconfigured: true,
            name: 'test without authMode',
            config: {
              url: 'https://slack.example.com',
            },
          }),
        ],
        connectorTokenClient: connectorTokenClientMock.create(),
        getEventLogClient,
        encryptedSavedObjectsClient,
        isESOCanEncrypt,
        getAxiosInstanceWithAuth,
      });

      const result = await actionsClient.getAll();

      expect(result).toContainConnectorsFindResult([
        {
          id: '1',
          name: 'test',
          isMissingSecrets: false,
          config: { foo: 'bar' },
          referencedByCount: 6,
          authMode: 'shared',
        },
        {
          id: 'testWithoutAuthMode',
          actionTypeId: '.slack',
          name: 'test without authMode',
          isPreconfigured: true,
          referencedByCount: 1,
          authMode: 'shared',
        },
      ]);

      // Ensure authMode defaults to 'shared' even when not explicitly set
      const connectorWithoutAuthMode = result.find((c) => c.id === 'testWithoutAuthMode');
      expect(connectorWithoutAuthMode).toBeDefined();
      expect(connectorWithoutAuthMode!.authMode).toBe('shared');
    });

    test('returns the pinned specVersion of saved object connectors', async () => {
      unsecuredSavedObjectsClient.find.mockResolvedValueOnce({
        total: 2,
        per_page: 10,
        page: 1,
        saved_objects: [
          {
            id: 'pinned',
            type: 'action',
            attributes: {
              name: 'pinned',
              actionTypeId: '.abuseipdb',
              isMissingSecrets: false,
              config: {},
              specVersion: '1.3',
            },
            score: 1,
            references: [],
          },
          {
            id: 'unpinned',
            type: 'action',
            attributes: {
              name: 'unpinned',
              actionTypeId: '.abuseipdb',
              isMissingSecrets: false,
              config: {},
            },
            score: 1,
            references: [],
          },
        ],
      });
      scopedClusterClient.asInternalUser.search.mockResponse({
        took: 1,
        timed_out: false,
        _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
        hits: { hits: [] },
        aggregations: {
          pinned: { doc_count: 0 },
          unpinned: { doc_count: 0 },
        },
      });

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
        inMemoryConnectors: [],
        connectorTokenClient: connectorTokenClientMock.create(),
        getEventLogClient,
        encryptedSavedObjectsClient,
        isESOCanEncrypt,
        getAxiosInstanceWithAuth,
      });

      const result = await actionsClient.getAll();

      const pinnedConnector = result.find(({ id }) => id === 'pinned');
      const unpinnedConnector = result.find(({ id }) => id === 'unpinned');
      expect(pinnedConnector?.specVersion).toBe('1.3');
      expect(unpinnedConnector).toBeDefined();
      expect(unpinnedConnector).not.toHaveProperty('specVersion');
    });

    test('always includes authMode in results', async () => {
      unsecuredSavedObjectsClient.find.mockResolvedValueOnce({
        total: 1,
        per_page: 10,
        page: 1,
        saved_objects: [
          {
            id: '1',
            type: 'type',
            attributes: {
              name: 'test',
              actionTypeId: '.test-connector-type',
              isMissingSecrets: false,
              config: { foo: 'bar' },
              authMode: 'per-user',
            },
            score: 1,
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
            authMode: 'per-user',
          }),
        ],
        connectorTokenClient: connectorTokenClientMock.create(),
        getEventLogClient,
        encryptedSavedObjectsClient,
        isESOCanEncrypt,
        getAxiosInstanceWithAuth,
      });

      const result = await actionsClient.getAll();

      result.forEach((connector) => {
        expect(connector.authMode).toBeDefined();
      });
    });
  });

  describe('getAllSystemConnectors()', () => {
    describe('authorization', () => {
      function getAllOperation(): ReturnType<ActionsClient['getAll']> {
        scopedClusterClient.asInternalUser.search.mockResponse(
          // @ts-expect-error not full search response
          {
            aggregations: {
              'system-connector-.test': { doc_count: 2 },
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
              id: 'system-connector-.test',
              actionTypeId: '.test',
              name: 'Test system action',
              isSystemAction: true,
            }),
          ],
          connectorTokenClient: connectorTokenClientMock.create(),
          getEventLogClient,
          encryptedSavedObjectsClient,
          isESOCanEncrypt,
          getAxiosInstanceWithAuth,
        });

        return actionsClient.getAllSystemConnectors();
      }

      test('ensures user is authorised to get the type of action', async () => {
        await getAllOperation();
        expect(authorization.ensureAuthorized).toHaveBeenCalledWith({ operation: 'get' });
      });

      test('throws when user is not authorised to get the type of action', async () => {
        authorization.ensureAuthorized.mockRejectedValue(
          new Error(`Unauthorized to get all actions`)
        );

        await expect(getAllOperation()).rejects.toMatchInlineSnapshot(
          `[Error: Unauthorized to get all actions]`
        );

        expect(authorization.ensureAuthorized).toHaveBeenCalledWith({ operation: 'get' });
      });
    });

    describe('auditLogger', () => {
      test('logs audit event when not authorised to search connectors', async () => {
        authorization.ensureAuthorized.mockRejectedValue(new Error('Unauthorized'));

        await expect(actionsClient.getAllSystemConnectors()).rejects.toThrow();

        expect(auditLogger.log).toHaveBeenCalledWith(
          expect.objectContaining({
            event: expect.objectContaining({
              action: 'connector_find',
              outcome: 'failure',
            }),
            error: { code: 'Error', message: 'Unauthorized' },
          })
        );
      });
    });

    test('get all system actions correctly', async () => {
      scopedClusterClient.asInternalUser.search.mockResponse(
        // @ts-expect-error not full search response
        {
          aggregations: {
            'system-connector-.test': { doc_count: 2 },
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
            actionTypeId: 'my-action-type',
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
            id: 'system-connector-.test',
            actionTypeId: '.test',
            name: 'Test system action',
            isSystemAction: true,
          }),
        ],
        connectorTokenClient: connectorTokenClientMock.create(),
        getEventLogClient,
        encryptedSavedObjectsClient,
        isESOCanEncrypt,
        getAxiosInstanceWithAuth,
      });

      const result = await actionsClient.getAllSystemConnectors();

      expect(result).toContainConnectorsFindResult([
        {
          id: 'system-connector-.test',
          actionTypeId: '.test',
          name: 'Test system action',
          isSystemAction: true,
          referencedByCount: 2,
          authMode: 'shared',
        },
      ]);
    });

    test('always includes authMode in system connector results', async () => {
      scopedClusterClient.asInternalUser.search.mockResponse(
        // @ts-expect-error not full search response
        {
          aggregations: {
            'system-connector-.test': { doc_count: 2 },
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
            id: 'system-connector-.test',
            actionTypeId: '.test',
            name: 'Test system action',
            isSystemAction: true,
            authMode: 'per-user',
          }),
        ],
        connectorTokenClient: connectorTokenClientMock.create(),
        getEventLogClient,
        encryptedSavedObjectsClient,
        isESOCanEncrypt,
        getAxiosInstanceWithAuth,
      });

      const result = await actionsClient.getAllSystemConnectors();

      result.forEach((connector) => {
        expect(connector.authMode).toBeDefined();
      });
    });
  });
});

describe('getAllUnsecured()', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    jest.clearAllMocks();
    actionTypeRegistry.isDeprecated = jest.fn().mockReturnValue(false);
  });

  test('calls internalSavedObjectRepository with parameters and returns inMemoryConnectors correctly', async () => {
    const expectedResult = {
      total: 1,
      per_page: 10,
      page: 1,
      saved_objects: [
        {
          id: '1',
          type: 'type',
          attributes: {
            name: 'test',
            actionTypeId: '.test-connector-type',
            isMissingSecrets: false,
            config: {
              foo: 'bar',
            },
            secrets: 'this should not be returned',
            authMode: 'shared',
          },
          score: 1,
          references: [],
        },
      ],
    };
    internalSavedObjectsRepository.find.mockResolvedValueOnce(expectedResult);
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

    const result = await getAllUnsecured({
      esClient: scopedClusterClient.asInternalUser,
      inMemoryConnectors: [
        createMockInMemoryConnector({
          id: 'testPreconfigured',
          actionTypeId: '.slack',
          isPreconfigured: true,
          isSystemAction: false,
          name: 'test',
          config: {
            foo: 'bar',
          },
          exposeConfig: true,
        }),
        /**
         * System actions will not
         * be returned from getAllUnsecured
         */
        createMockInMemoryConnector({
          id: 'system-connector-.cases',
          actionTypeId: '.cases',
          name: 'System action: .cases',
          isSystemAction: true,
        }),
      ],
      internalSavedObjectsRepository,
      kibanaIndices,
      logger,
      spaceId: 'default',
      connectorTypeRegistry: actionTypeRegistry,
    });

    expect(result).toContainConnectorsFindResult([
      {
        id: '1',
        name: 'test',
        isMissingSecrets: false,
        config: { foo: 'bar' },
        referencedByCount: 6,
        authMode: 'shared',
      },
      {
        id: 'testPreconfigured',
        actionTypeId: '.slack',
        name: 'test',
        isPreconfigured: true,
        referencedByCount: 2,
        config: { foo: 'bar' },
        authMode: 'shared',
      },
    ]);

    expect(internalSavedObjectsRepository.find).toHaveBeenCalledWith({
      perPage: 10000,
      type: 'action',
    });

    expect(scopedClusterClient.asInternalUser.search).toHaveBeenCalledWith({
      index: kibanaIndices,
      ignore_unavailable: true,
      aggs: {
        '1': {
          filter: {
            bool: {
              must: {
                nested: {
                  path: 'references',
                  query: {
                    bool: {
                      filter: {
                        bool: {
                          must: [
                            {
                              term: {
                                'references.id': '1',
                              },
                            },
                            {
                              term: {
                                'references.type': 'action',
                              },
                            },
                          ],
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        testPreconfigured: {
          filter: {
            bool: {
              must: {
                nested: {
                  path: 'references',
                  query: {
                    bool: {
                      filter: {
                        bool: {
                          must: [
                            {
                              term: {
                                'references.id': 'testPreconfigured',
                              },
                            },
                            {
                              term: {
                                'references.type': 'action',
                              },
                            },
                          ],
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
      size: 0,
      query: {
        match_all: {},
      },
    });

    expect(auditLogger.log).not.toHaveBeenCalled();
    expect(authorization.ensureAuthorized).not.toHaveBeenCalled();
  });

  test('passed custom space id if defined', async () => {
    const expectedResult = {
      total: 1,
      per_page: 10,
      page: 1,
      saved_objects: [
        {
          id: '1',
          type: 'type',
          attributes: {
            name: 'test',
            isMissingSecrets: false,
            actionTypeId: '.test-connector-type',
            config: {
              foo: 'bar',
            },
            secrets: 'this should not be returned',
            authMode: 'shared',
          },
          score: 1,
          references: [],
        },
      ],
    };
    internalSavedObjectsRepository.find.mockResolvedValueOnce(expectedResult);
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

    const result = await getAllUnsecured({
      esClient: scopedClusterClient.asInternalUser,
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
        /**
         * System actions will not
         * be returned from getAllUnsecured
         */
        createMockInMemoryConnector({
          id: 'system-connector-.cases',
          actionTypeId: '.cases',
          name: 'System action: .cases',
          isSystemAction: true,
        }),
      ],
      internalSavedObjectsRepository,
      kibanaIndices,
      logger,
      spaceId: 'custom',
      connectorTypeRegistry: actionTypeRegistry,
    });

    expect(result).toContainConnectorsFindResult([
      {
        id: '1',
        name: 'test',
        isMissingSecrets: false,
        config: { foo: 'bar' },
        referencedByCount: 6,
        authMode: 'shared',
      },
      {
        id: 'testPreconfigured',
        actionTypeId: '.slack',
        name: 'test',
        isPreconfigured: true,
        referencedByCount: 2,
        authMode: 'shared',
      },
    ]);

    expect(internalSavedObjectsRepository.find).toHaveBeenCalledWith({
      perPage: 10000,
      type: 'action',
      namespaces: ['custom'],
    });

    expect(scopedClusterClient.asInternalUser.search).toHaveBeenCalledWith({
      index: kibanaIndices,
      ignore_unavailable: true,
      aggs: {
        '1': {
          filter: {
            bool: {
              must: {
                nested: {
                  path: 'references',
                  query: {
                    bool: {
                      filter: {
                        bool: {
                          must: [
                            {
                              term: {
                                'references.id': '1',
                              },
                            },
                            {
                              term: {
                                'references.type': 'action',
                              },
                            },
                          ],
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        testPreconfigured: {
          filter: {
            bool: {
              must: {
                nested: {
                  path: 'references',
                  query: {
                    bool: {
                      filter: {
                        bool: {
                          must: [
                            {
                              term: {
                                'references.id': 'testPreconfigured',
                              },
                            },
                            {
                              term: {
                                'references.type': 'action',
                              },
                            },
                          ],
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
      size: 0,
      query: {
        match_all: {},
      },
    });

    expect(auditLogger.log).not.toHaveBeenCalled();
    expect(authorization.ensureAuthorized).not.toHaveBeenCalled();
  });

  test('validates connectors before return', async () => {
    internalSavedObjectsRepository.find.mockResolvedValueOnce({
      total: 1,
      per_page: 10,
      page: 1,
      saved_objects: [
        {
          id: '1',
          type: 'type',
          attributes: {
            name: 'test',
            isMissingSecrets: false,
            config: {
              foo: 'bar',
            },
            authMode: 'shared',
          },
          score: 1,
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

    const result = await getAllUnsecured({
      esClient: scopedClusterClient.asInternalUser,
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
      internalSavedObjectsRepository,
      kibanaIndices,
      logger,
      spaceId: 'default',
      connectorTypeRegistry: actionTypeRegistry,
    });

    expect(result).toContainConnectorsFindResult([
      {
        config: {
          foo: 'bar',
        },
        id: '1',
        actionTypeId: undefined,
        isMissingSecrets: false,
        name: 'test',
        referencedByCount: 6,
        authMode: 'shared',
      },
      {
        actionTypeId: '.slack',
        id: 'testPreconfigured',
        isPreconfigured: true,
        name: 'test',
        referencedByCount: 2,
        authMode: 'shared',
      },
    ]);

    expect(logger.warn).toHaveBeenCalledWith(
      'Error validating connector: 1, Error: [actionTypeId]: expected value of type [string] but got [undefined]'
    );
  });

  test('always includes authMode in results', async () => {
    internalSavedObjectsRepository.find.mockResolvedValueOnce({
      total: 1,
      per_page: 10,
      page: 1,
      saved_objects: [
        {
          id: '1',
          type: 'type',
          attributes: {
            name: 'test',
            actionTypeId: '.test-connector-type',
            isMissingSecrets: false,
            config: { foo: 'bar' },
            authMode: 'per-user',
          },
          score: 1,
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

    const result = await getAllUnsecured({
      esClient: scopedClusterClient.asInternalUser,
      inMemoryConnectors: [
        createMockInMemoryConnector({
          id: 'testPreconfigured',
          actionTypeId: '.slack',
          isPreconfigured: true,
          name: 'test',
          authMode: 'per-user',
        }),
      ],
      internalSavedObjectsRepository,
      kibanaIndices,
      logger,
      spaceId: 'default',
      connectorTypeRegistry: actionTypeRegistry,
    });

    result.forEach((connector) => {
      expect(connector.authMode).toBeDefined();
    });
  });
});

describe('getAllUnsecuredWithAcl()', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    actionTypeRegistry.isDeprecated = jest.fn().mockReturnValue(false);
  });

  test('returns each connector with the ACL of its saved object, and never puts it on the connector', async () => {
    const acl = {
      version: [1],
      owner: { type: ['user'], id: ['u_owner'] },
      general: { access: ['none'] },
      entries: [],
    };
    internalSavedObjectsRepository.find.mockResolvedValueOnce({
      total: 2,
      per_page: 10000,
      page: 1,
      saved_objects: [
        {
          id: 'private',
          type: 'action',
          attributes: { name: 'b', actionTypeId: '.slack', isMissingSecrets: false, config: {} },
          acl,
          score: 1,
          references: [],
        },
        {
          id: 'public',
          type: 'action',
          attributes: { name: 'a', actionTypeId: '.slack', isMissingSecrets: false, config: {} },
          score: 1,
          references: [],
        },
      ],
    });
    scopedClusterClient.asInternalUser.search.mockResponse({
      took: 0,
      timed_out: false,
      _shards: { total: 1, successful: 1, failed: 0 },
      hits: { hits: [] },
      aggregations: {
        private: { doc_count: 0 },
        public: { doc_count: 0 },
        testPreconfigured: { doc_count: 0 },
      },
    });

    const result = await getAllUnsecuredWithAcl({
      esClient: scopedClusterClient.asInternalUser,
      inMemoryConnectors: [
        createMockInMemoryConnector({
          id: 'testPreconfigured',
          actionTypeId: '.slack',
          isPreconfigured: true,
          name: 'c',
        }),
      ],
      internalSavedObjectsRepository,
      kibanaIndices,
      logger,
      spaceId: 'custom',
      connectorTypeRegistry: actionTypeRegistry,
    });

    expect(result.map(({ connector, acl: connectorAcl }) => [connector.id, connectorAcl])).toEqual([
      ['public', undefined],
      ['private', acl],
      ['testPreconfigured', undefined],
    ]);
    expect(result.some(({ connector }) => 'acl' in connector)).toBe(false);
    expect(internalSavedObjectsRepository.find).toHaveBeenCalledWith({
      perPage: 10000,
      type: 'action',
      namespaces: ['custom'],
    });
  });
});
