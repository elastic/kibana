/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ACTION_TYPE_SOURCES } from '@kbn/actions-types';
import type { SavedObject } from '@kbn/core/server';
import type { StoredAcl } from '@kbn/ols';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import { savedObjectsClientMock } from '@kbn/core-saved-objects-api-server-mocks';
import { actionsAuthorizationMock } from '../../../../authorization/actions_authorization.mock';
import type { ActionsAuthorization } from '../../../../authorization/actions_authorization';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import { auditLoggerMock } from '@kbn/security-plugin/server/audit/mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { z } from '@kbn/zod/v4';
import type { Logger } from '@kbn/logging';
import type { ActionTypeRegistry } from '../../../../action_type_registry';
import type { AuthTypeRegistry } from '../../../../auth_types/auth_type_registry';
import { authTypeRegistryMock } from '../../../../auth_types/auth_type_registry.mock';
import { actionsConfigMock } from '../../../../actions_config.mock';
import { update } from './update';
import { getConnectorType } from '../../../../fixtures';
import type { ActionsClientContext } from '../../../../actions_client';
import { actionExecutorMock } from '../../../../lib/action_executor.mock';
import { connectorTokenClientMock } from '../../../../lib/connector_token_client.mock';
import { encryptedSavedObjectsMock } from '@kbn/encrypted-saved-objects-plugin/server/mocks';
import { securityServiceMock } from '@kbn/core/server/mocks';
import { encodeApiKey } from '../../../../inbound/event_identity/encode_api_key';
import { CONNECTOR_INGRESS_CREDENTIAL_SAVED_OBJECT_TYPE } from '../../../../constants/saved_objects';
import { connectorTypeHasInboundEvents, connectorTypeIsDual } from '@kbn/connector-specs';
import type { ConnectorSpec } from '@kbn/connector-specs';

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
const unsecuredSavedObjectsClient = savedObjectsClientMock.create();
const scopedClusterClient = elasticsearchServiceMock.createScopedClusterClient();
const authorization = actionsAuthorizationMock.create();
const request = httpServerMock.createKibanaRequest();
const auditLogger = auditLoggerMock.create();
const logger = loggingSystemMock.create().get() as jest.Mocked<Logger>;
const preSaveHook = jest.fn();
const postSaveHook = jest.fn();
const actionExecutor = actionExecutorMock.create();
const connectorTokenClient = connectorTokenClientMock.create();
const encryptedSavedObjectsClient = encryptedSavedObjectsMock.createClient();
const bulkExecutionEnqueuer = jest.fn();
const getEventLogClient = jest.fn();
const getAxiosInstanceWithAuth = jest.fn();

const actionTypeRegistry: ActionTypeRegistry = {
  get: jest.fn(),
  getSpec: jest.fn(),
  isSystemActionType: jest.fn().mockReturnValue(false),
  ensureActionTypeEnabled: jest.fn(),
  isDeprecated: jest.fn().mockReturnValue(false),
  getUtils: jest.fn().mockReturnValue({
    isHostnameAllowed: jest.fn().mockReturnValue(true),
    isUriAllowed: jest.fn().mockReturnValue(true),
    isCatalogEnabled: jest.fn().mockReturnValue(false),
    getMicrosoftGraphApiUrl: jest.fn(),
    getProxySettings: jest.fn(),
  }),
} as unknown as ActionTypeRegistry;

const authTypeRegistry = authTypeRegistryMock.create();

const mockContext: ActionsClientContext = {
  actionTypeRegistry,
  authTypeRegistry: authTypeRegistry as unknown as AuthTypeRegistry,
  authorization: authorization as unknown as ActionsAuthorization,
  unsecuredSavedObjectsClient,
  scopedClusterClient,
  request,
  auditLogger,
  logger,
  inMemoryConnectors: [],
  kibanaIndices: ['.kibana'],
  actionExecutor,
  bulkExecutionEnqueuer,
  connectorTokenClient,
  getEventLogClient,
  encryptedSavedObjectsClient,
  isESOCanEncrypt: true,
  getAxiosInstanceWithAuth,
};

const existingRawAction = {
  id: 'connector-id',
  type: 'action',
  attributes: {
    actionTypeId: 'my-connector-type',
    name: 'old name',
    isMissingSecrets: false,
    config: { oldField: 'old' },
    secrets: { oldSecret: 'old' },
    authMode: 'shared',
  },
  references: [],
  version: '1',
};

const savedObjectCreateResult = {
  id: 'connector-id',
  type: 'action',
  attributes: {
    actionTypeId: 'my-connector-type',
    name: 'new name',
    isMissingSecrets: false,
    config: { field: 'value' },
    authMode: 'shared',
  },
  references: [],
};

const makeSavedObjectResult = (attributes: Record<string, unknown>) => ({
  id: '1',
  type: 'action',
  attributes: {
    actionTypeId: '.test',
    name: 'Test Connector',
    isMissingSecrets: false,
    config: {},
    secrets: {},
    ...attributes,
  },
  references: [],
});

beforeEach(() => {
  jest.clearAllMocks();
  authorization.ensureAuthorized.mockResolvedValue(undefined);
  connectorTokenClient.deleteConnectorTokens.mockResolvedValue(undefined);
  authTypeRegistry.get.mockImplementation((authTypeId: string) => ({
    id: authTypeId,
    schema: z.object({}),
    configure: jest.fn(async (_ctx, axiosInstance) => axiosInstance),
    authMode: authTypeId === 'oauth_authorization_code' ? 'per-user' : 'shared',
  }));
});

describe('update()', () => {
  beforeEach(() => {
    unsecuredSavedObjectsClient.get.mockResolvedValue(existingRawAction as never);
    unsecuredSavedObjectsClient.create.mockResolvedValue(savedObjectCreateResult as never);
    (actionTypeRegistry.get as jest.Mock).mockReturnValue(
      getConnectorType({
        validate: {
          config: { schema: z.any() },
          secrets: { schema: z.any() },
          params: { schema: z.object({}) },
        },
      })
    );
  });

  describe('spec versions', () => {
    const firstSpec: ConnectorSpec = {
      metadata: {
        id: 'my-connector-type',
        displayName: 'Versioned connector',
        description: 'A connector with versioned schemas',
        minimumLicense: 'basic',
        supportedFeatureIds: ['alerting'],
      },
      schema: z.object({
        endpoint: z.string().meta({ validate: { allowedHosts: true } }),
        retries: z.number().default(3),
      }),
      auth: { types: ['api_key_header'] },
      actions: {},
      test: { enabled: false, handler: jest.fn() },
    };
    const secondSpec: ConnectorSpec = {
      ...firstSpec,
      schema: z.object({ region: z.string() }),
      auth: { types: ['basic'] },
    };
    const action = {
      name: 'Versioned connector',
      config: { endpoint: 'https://example.com' },
      secrets: { authType: 'api_key_header', apiKey: 'secret' },
    };
    const configurationUtilities = actionsConfigMock.create();
    const originalConfigurationUtilities = actionTypeRegistry.getUtils();
    let registeredActionType: ReturnType<typeof getConnectorType>;

    beforeEach(() => {
      configurationUtilities.ensureUriAllowed.mockReset();
      configurationUtilities.isCatalogEnabled.mockReturnValue(true);
      jest.mocked(actionTypeRegistry.getUtils).mockReturnValue(configurationUtilities);
      registeredActionType = getConnectorType({
        source: ACTION_TYPE_SOURCES.spec,
        spec: secondSpec,
        specs: new Map([
          ['2.0', secondSpec],
          ['1.10', firstSpec],
          ['1.9', firstSpec],
          ['1.3', firstSpec],
        ]),
        validate: {
          config: { schema: z.object({ unrelated: z.string() }) },
          secrets: { schema: z.object({ unrelated: z.string() }) },
          params: { schema: z.object({}) },
        },
        preSaveHook,
        postSaveHook,
      });
      jest.mocked(actionTypeRegistry.get).mockReturnValue(registeredActionType);
      unsecuredSavedObjectsClient.get.mockResolvedValue({
        ...existingRawAction,
        attributes: { ...existingRawAction.attributes, specVersion: '1.3' },
      });
      unsecuredSavedObjectsClient.create.mockImplementation(async (_type, attributes, options) => ({
        id: options?.id ?? 'connector-id',
        type: 'action',
        attributes,
        references: [],
      }));
    });

    afterEach(() => {
      jest.mocked(actionTypeRegistry.getUtils).mockReturnValue(originalConfigurationUtilities);
    });

    test('does not overwritethe version pinned on the saved object with a newer minor when the connector catalog is disabled', async () => {
      configurationUtilities.isCatalogEnabled.mockReturnValue(false);
      const storedConnector = {
        ...existingRawAction,
        attributes: { ...existingRawAction.attributes, specVersion: '1.3' },
      };
      unsecuredSavedObjectsClient.get.mockResolvedValue(storedConnector);

      const result = await update({
        context: mockContext,
        id: 'connector-id',
        action: {
          name: action.name,
          config: { unrelated: 'config' },
          secrets: { unrelated: 'secret' },
          specVersion: '1.5',
        },
      });

      expect(result.specVersion).toEqual('1.3');
    });

    test('does not default to major 1 when the saved object has no version and the connector catalog is disabled', async () => {
      configurationUtilities.isCatalogEnabled.mockReturnValue(false);
      const unversionedAction = {
        name: action.name,
        config: { unrelated: 'config' },
        secrets: { unrelated: 'secret' },
      };
      unsecuredSavedObjectsClient.get.mockResolvedValue(existingRawAction);

      const result = await update({
        context: mockContext,
        id: 'connector-id',
        action: unversionedAction,
      });

      expect(result).not.toHaveProperty('specVersion');
      expect(unsecuredSavedObjectsClient.create).toHaveBeenCalled();
      expect(unsecuredSavedObjectsClient.create.mock.calls[0][1]).not.toHaveProperty('specVersion');
    });

    test.each([
      [undefined, '1.10'],
      ['1', '1.10'],
      ['1.9', '1.9'],
    ])(
      'resolves %s to %s and saves parsed config and secrets together',
      async (requested, exact) => {
        const result = await update({
          context: mockContext,
          id: 'connector-id',
          action: { ...action, specVersion: requested },
        });

        expect(result.specVersion).toBe(exact);
        expect(result).not.toHaveProperty('secrets');
        expect(unsecuredSavedObjectsClient.create).toHaveBeenCalledWith(
          'action',
          expect.objectContaining({
            specVersion: exact,
            config: { ...action.config, retries: 3, authType: 'api_key_header' },
            secrets: { ...action.secrets, headerField: 'Api-Key' },
          }),
          { id: 'connector-id', overwrite: true, references: [], version: '1' }
        );
        expect(configurationUtilities.ensureUriAllowed).toHaveBeenCalledWith(
          action.config.endpoint
        );
      }
    );

    test('defaults an unpinned versioned connector to the latest minor of major 1', async () => {
      unsecuredSavedObjectsClient.get.mockResolvedValue(existingRawAction);

      const result = await update({ context: mockContext, id: 'connector-id', action });

      expect(result.specVersion).toBe('1.10');
      expect(unsecuredSavedObjectsClient.create).toHaveBeenCalledWith(
        'action',
        expect.objectContaining({ specVersion: '1.10' }),
        expect.any(Object)
      );
    });

    test.each(['2', '2.0'])('uses the requested major schema for %s', async (specVersion) => {
      const result = await update({
        context: mockContext,
        id: 'connector-id',
        action: {
          ...action,
          config: { region: 'west' },
          secrets: { authType: 'basic', username: 'user', password: 'secret' },
          specVersion,
        },
      });

      expect(result).toMatchObject({
        specVersion: '2.0',
        config: { region: 'west', authType: 'basic' },
      });
      expect(unsecuredSavedObjectsClient.create).toHaveBeenCalledWith(
        'action',
        expect.objectContaining({
          specVersion: '2.0',
          config: { region: 'west', authType: 'basic' },
          secrets: { authType: 'basic', username: 'user', password: 'secret' },
        }),
        expect.any(Object)
      );
    });

    test('keeps a pinned major other than 1 when no version is requested', async () => {
      unsecuredSavedObjectsClient.get.mockResolvedValue({
        ...existingRawAction,
        attributes: { ...existingRawAction.attributes, specVersion: '2.0' },
      });

      const result = await update({
        context: mockContext,
        id: 'connector-id',
        action: {
          ...action,
          config: { region: 'west' },
          secrets: { authType: 'basic', username: 'user', password: 'secret' },
        },
      });

      expect(result.specVersion).toBe('2.0');
    });

    test.each(['3', '1.8'])(
      'rejects unknown version %s before hooks or writes',
      async (specVersion) => {
        await expect(
          update({ context: mockContext, id: 'connector-id', action: { ...action, specVersion } })
        ).rejects.toMatchObject({
          output: {
            statusCode: 400,
            payload: {
              message: `Unknown spec_version "${specVersion}" for connector type "my-connector-type".`,
            },
          },
        });
        expect(unsecuredSavedObjectsClient.create).not.toHaveBeenCalled();
        expect(preSaveHook).not.toHaveBeenCalled();
        expect(postSaveHook).not.toHaveBeenCalled();
      }
    );

    test('downgrades a versioned connector if the requested version is lower than the stored version', async () => {
      unsecuredSavedObjectsClient.get.mockResolvedValue({
        ...existingRawAction,
        attributes: { ...existingRawAction.attributes, specVersion: '1.7' },
      });

      const result = await update({
        context: mockContext,
        id: 'connector-id',
        action: { ...action, specVersion: '1.3' },
      });

      expect(result.specVersion).toBe('1.3');
      expect(unsecuredSavedObjectsClient.create).toHaveBeenCalledWith(
        'action',
        expect.objectContaining({
          specVersion: '1.3',
          config: { ...action.config, retries: 3, authType: 'api_key_header' },
        }),
        expect.any(Object)
      );
    });

    test('overwrites the stored config and secrets when an empty config is valid for the target', async () => {
      const emptySpec: ConnectorSpec = {
        ...firstSpec,
        schema: z.object({ region: z.string().optional() }),
        auth: { types: ['none'] },
      };
      registeredActionType.specs?.set('3.0', emptySpec);

      const result = await update({
        context: mockContext,
        id: 'connector-id',
        action: { name: action.name, config: {}, secrets: { authType: 'none' }, specVersion: '3' },
      });

      expect(result.specVersion).toBe('3.0');
      expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).not.toHaveBeenCalled();
      const savedAttributes = unsecuredSavedObjectsClient.create.mock.calls[0][1];
      expect(savedAttributes).toMatchObject({
        specVersion: '3.0',
        config: { authType: 'none' },
        secrets: { authType: 'none' },
      });
    });

    test('rejects empty config and secrets that the target requires and writes nothing', async () => {
      await expect(
        update({
          context: mockContext,
          id: 'connector-id',
          action: { name: action.name, config: {}, secrets: {}, specVersion: '2' },
        })
      ).rejects.toMatchObject({
        output: {
          statusCode: 400,
          payload: { message: expect.stringContaining('error validating connector type config') },
        },
      });
      expect(encryptedSavedObjectsClient.getDecryptedAsInternalUser).not.toHaveBeenCalled();
      expect(unsecuredSavedObjectsClient.create).not.toHaveBeenCalled();
      expect(preSaveHook).not.toHaveBeenCalled();
      expect(postSaveHook).not.toHaveBeenCalled();
    });

    test('rejects an update when the pinned major has no accepted version left', async () => {
      for (const version of ['1.3', '1.9', '1.10']) {
        registeredActionType.specs?.delete(version);
      }

      await expect(
        update({ context: mockContext, id: 'connector-id', action })
      ).rejects.toMatchObject({
        output: {
          statusCode: 400,
          payload: {
            message: 'Unknown spec_version "1" for connector type "my-connector-type".',
          },
        },
      });
      expect(unsecuredSavedObjectsClient.create).not.toHaveBeenCalled();
      expect(preSaveHook).not.toHaveBeenCalled();
      expect(postSaveHook).not.toHaveBeenCalled();
    });

    test.each(['', 'latest', '1.3.0', '01', '1'.repeat(33)])(
      'rejects malformed selector %j before hooks or writes',
      async (specVersion) => {
        await expect(
          update({ context: mockContext, id: 'connector-id', action: { ...action, specVersion } })
        ).rejects.toMatchObject({
          output: {
            statusCode: 400,
            payload: { message: expect.stringContaining('Invalid spec_version') },
          },
        });
        expect(unsecuredSavedObjectsClient.create).not.toHaveBeenCalled();
        expect(preSaveHook).not.toHaveBeenCalled();
        expect(postSaveHook).not.toHaveBeenCalled();
      }
    );

    test.each([
      { config: { region: 'west' }, secrets: action.secrets, field: 'config' },
      {
        config: action.config,
        secrets: { authType: 'basic', username: 'user', password: 'secret' },
        field: 'secrets',
      },
    ])('rejects $field valid only for another version', async ({ config, secrets, field }) => {
      await expect(
        update({
          context: mockContext,
          id: 'connector-id',
          action: { ...action, config, secrets },
        })
      ).rejects.toMatchObject({
        output: {
          statusCode: 400,
          payload: { message: expect.stringContaining(`error validating connector type ${field}`) },
        },
      });
      expect(unsecuredSavedObjectsClient.create).not.toHaveBeenCalled();
      expect(preSaveHook).not.toHaveBeenCalled();
      expect(postSaveHook).not.toHaveBeenCalled();
    });

    test.each([undefined, firstSpec])('preserves unversioned updates for spec %p', async (spec) => {
      unsecuredSavedObjectsClient.get.mockResolvedValue(existingRawAction);
      jest.mocked(actionTypeRegistry.get).mockReturnValue(
        getConnectorType({
          spec,
          source: spec ? ACTION_TYPE_SOURCES.spec : ACTION_TYPE_SOURCES.stack,
        })
      );

      const result = await update({
        context: mockContext,
        id: 'connector-id',
        action: { ...action, config: {}, secrets: {} },
      });

      expect(result).not.toHaveProperty('specVersion');
      expect(unsecuredSavedObjectsClient.create.mock.calls[0][1]).not.toHaveProperty('specVersion');
    });

    test.each([undefined, firstSpec])(
      'rejects explicit versions without a version map',
      async (spec) => {
        unsecuredSavedObjectsClient.get.mockResolvedValue(existingRawAction);
        jest.mocked(actionTypeRegistry.get).mockReturnValue(
          getConnectorType({
            spec,
            source: spec ? ACTION_TYPE_SOURCES.spec : ACTION_TYPE_SOURCES.stack,
          })
        );

        await expect(
          update({
            context: mockContext,
            id: 'connector-id',
            action: { ...action, specVersion: '1' },
          })
        ).rejects.toMatchObject({ output: { statusCode: 400 } });
        expect(unsecuredSavedObjectsClient.create).not.toHaveBeenCalled();
      }
    );
  });

  describe('authMode in returned connector', () => {
    test('returns authMode "shared" when saved object has authMode "shared"', async () => {
      const soResult = makeSavedObjectResult({ authMode: 'shared' });
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce(soResult);
      unsecuredSavedObjectsClient.create.mockResolvedValueOnce(soResult);

      const result = await update({
        context: mockContext,
        id: '1',
        action: { name: 'Test Connector', config: {}, secrets: {} },
      });

      expect(result.authMode).toBe('shared');
    });

    test('returns authMode "per-user" when saved object has authMode "per-user"', async () => {
      const soResult = makeSavedObjectResult({ authMode: 'per-user' });
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce(soResult);
      unsecuredSavedObjectsClient.create.mockResolvedValueOnce(soResult);

      const result = await update({
        context: mockContext,
        id: '1',
        action: { name: 'Test Connector', config: {}, secrets: {} },
      });

      expect(result.authMode).toBe('per-user');
    });

    test('defaults authMode to "shared" when not set in saved object', async () => {
      const soResult = makeSavedObjectResult({});
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce(soResult);
      unsecuredSavedObjectsClient.create.mockResolvedValueOnce(soResult);

      const result = await update({
        context: mockContext,
        id: '1',
        action: { name: 'Test Connector', config: {}, secrets: {} },
      });

      expect(result.authMode).toBe('shared');
    });
  });

  describe('authType change restrictions', () => {
    test('rejects changing a per-user connector authType', async () => {
      const soResult = makeSavedObjectResult({
        authMode: 'per-user',
        secrets: { authType: 'oauth_authorization_code' },
      });
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce(soResult);

      await expect(
        update({
          context: mockContext,
          id: '1',
          action: {
            name: 'Test Connector',
            config: {},
            secrets: { authType: 'bearer' },
          },
        })
      ).rejects.toMatchInlineSnapshot(
        `[Error: Authentication type cannot be changed for per-user connectors. Connector: 1.]`
      );

      expect(unsecuredSavedObjectsClient.create).not.toHaveBeenCalled();
    });

    test('rejects changing a shared connector to a per-user authType', async () => {
      const soResult = makeSavedObjectResult({
        authMode: 'shared',
        secrets: { authType: 'bearer' },
      });
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce(soResult);

      await expect(
        update({
          context: mockContext,
          id: '1',
          action: {
            name: 'Test Connector',
            config: {},
            secrets: { authType: 'oauth_authorization_code' },
          },
        })
      ).rejects.toMatchInlineSnapshot(
        `[Error: Authentication type cannot be changed to a per-user type for shared connectors. Connector: 1.]`
      );

      expect(unsecuredSavedObjectsClient.create).not.toHaveBeenCalled();
    });

    test('allows updating a per-user connector when authType does not change', async () => {
      const soResult = makeSavedObjectResult({
        authMode: 'per-user',
        secrets: { authType: 'oauth_authorization_code' },
      });
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce(soResult);
      unsecuredSavedObjectsClient.create.mockResolvedValueOnce(soResult);

      const result = await update({
        context: mockContext,
        id: '1',
        action: {
          name: 'Test Connector',
          config: {},
          secrets: { authType: 'oauth_authorization_code' },
        },
      });

      expect(result.authMode).toBe('per-user');
    });
  });

  describe('Kibana managed auth types', () => {
    test('rejects switching an existing connector to a Kibana managed auth type', async () => {
      const soResult = makeSavedObjectResult({
        actionTypeId: '.slack2',
        authMode: 'shared',
        secrets: { authType: 'bearer' },
      });
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce(soResult);

      await expect(
        update({
          context: mockContext,
          id: '1',
          action: {
            name: 'Test Connector',
            config: {},
            secrets: { authType: 'relay', tenantKey: 'tenant-A' },
          },
        })
      ).rejects.toMatchInlineSnapshot(
        `[Error: Authentication type relay is set by Kibana and cannot be configured on a connector. Action type: .slack2.]`
      );

      expect(unsecuredSavedObjectsClient.create).not.toHaveBeenCalled();
    });
  });

  describe('spec connector config.authType on update', () => {
    test('rejects changing per-user auth type when saved config.authType is present', async () => {
      const soResult = makeSavedObjectResult({
        authMode: 'per-user',
        config: { authType: 'oauth_authorization_code' },
        secrets: {},
      });
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce(soResult);

      const actionType = getConnectorType({
        source: ACTION_TYPE_SOURCES.spec,
        validate: {
          config: { schema: z.any() },
          secrets: { schema: z.any() },
          params: { schema: z.object({}) },
        },
      });
      (actionTypeRegistry.get as jest.Mock).mockReturnValue(actionType);

      await expect(
        update({
          context: mockContext,
          id: '1',
          action: {
            name: 'Test Connector',
            config: {},
            secrets: { authType: 'bearer' },
          },
        })
      ).rejects.toMatchInlineSnapshot(
        `[Error: Authentication type cannot be changed for per-user connectors. Connector: 1.]`
      );

      expect(unsecuredSavedObjectsClient.create).not.toHaveBeenCalled();
    });

    test('persists config.authType from secrets when config is empty (spec source)', async () => {
      const soResult = makeSavedObjectResult({
        authMode: 'shared',
        config: { authType: 'bearer' },
        secrets: {},
      });
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce(soResult);
      unsecuredSavedObjectsClient.create.mockResolvedValueOnce(soResult);

      const actionType = getConnectorType({
        source: ACTION_TYPE_SOURCES.spec,
        validate: {
          config: { schema: z.any() },
          secrets: { schema: z.any() },
          params: { schema: z.object({}) },
        },
      });
      (actionTypeRegistry.get as jest.Mock).mockReturnValue(actionType);

      await update({
        context: mockContext,
        id: '1',
        action: {
          name: 'Test Connector',
          config: {},
          secrets: { authType: 'bearer', token: 'secret' },
        },
      });

      expect(unsecuredSavedObjectsClient.create).toHaveBeenCalledWith(
        'action',
        expect.objectContaining({
          config: { authType: 'bearer' },
          secrets: { authType: 'bearer', token: 'secret' },
        }),
        expect.anything()
      );
    });

    test('does not inject config.authType for stack source on update', async () => {
      const soResult = makeSavedObjectResult({
        authMode: 'shared',
        config: {},
        secrets: {},
      });
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce(soResult);
      unsecuredSavedObjectsClient.create.mockResolvedValueOnce(soResult);

      const actionType = getConnectorType({
        source: ACTION_TYPE_SOURCES.stack,
        validate: {
          config: { schema: z.any() },
          secrets: { schema: z.any() },
          params: { schema: z.object({}) },
        },
      });
      (actionTypeRegistry.get as jest.Mock).mockReturnValue(actionType);

      await update({
        context: mockContext,
        id: '1',
        action: {
          name: 'Test Connector',
          config: {},
          secrets: { authType: 'bearer', token: 't' },
        },
      });

      expect(unsecuredSavedObjectsClient.create).toHaveBeenCalledWith(
        'action',
        expect.objectContaining({
          config: {},
          secrets: { authType: 'bearer', token: 't' },
        }),
        expect.anything()
      );
    });
  });

  describe('authorization', () => {
    test('ensures user is authorised to update this type of action', async () => {
      await update({
        context: mockContext,
        id: 'connector-id',
        action: { name: 'new name', config: {}, secrets: {} },
      });

      expect(authorization.ensureAuthorized).toHaveBeenCalledWith({ operation: 'update' });
    });

    test('throws when user is not authorised to update', async () => {
      authorization.ensureAuthorized.mockRejectedValue(new Error('Unauthorized to update'));

      await expect(
        update({
          context: mockContext,
          id: 'connector-id',
          action: { name: 'new name', config: {}, secrets: {} },
        })
      ).rejects.toThrow('Unauthorized to update');
    });

    test('ensures user is authorised to update connector', async () => {
      const soResult = makeSavedObjectResult({});
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce(soResult);
      unsecuredSavedObjectsClient.create.mockResolvedValueOnce(soResult);

      await update({
        context: mockContext,
        id: '1',
        action: { name: 'Test Connector', config: {}, secrets: {} },
      });

      expect(authorization.ensureAuthorized).toHaveBeenCalledWith({ operation: 'update' });
    });

    test('throws when user is not authorised to update connector', async () => {
      authorization.ensureAuthorized.mockRejectedValue(
        new Error('Unauthorized to update connector')
      );

      await expect(
        update({
          context: mockContext,
          id: '1',
          action: { name: 'Test Connector', config: {}, secrets: {} },
        })
      ).rejects.toMatchInlineSnapshot(`[Error: Unauthorized to update connector]`);
    });
  });

  describe('preconfigured and system action guards', () => {
    test('throws when updating a system action', async () => {
      const contextWithSystemAction = {
        ...mockContext,
        inMemoryConnectors: [
          {
            id: 'connector-id',
            actionTypeId: 'my-connector-type',
            name: 'System Action',
            isSystemAction: true,
            isPreconfigured: false,
            config: {},
            secrets: {},
            isDeprecated: false,
            isConnectorTypeDeprecated: false,
          },
        ],
      };

      await expect(
        update({
          context: contextWithSystemAction,
          id: 'connector-id',
          action: { name: 'new name', config: {}, secrets: {} },
        })
      ).rejects.toThrow('System action connector-id can not be updated.');
    });

    test('throws when updating a preconfigured connector', async () => {
      const contextWithPreconfigured = {
        ...mockContext,
        inMemoryConnectors: [
          {
            id: 'connector-id',
            actionTypeId: 'my-connector-type',
            name: 'Preconfigured Connector',
            isPreconfigured: true,
            isSystemAction: false,
            config: {},
            secrets: {},
            isDeprecated: false,
            isConnectorTypeDeprecated: false,
          },
        ],
      };

      await expect(
        update({
          context: contextWithPreconfigured,
          id: 'connector-id',
          action: { name: 'new name', config: {}, secrets: {} },
        })
      ).rejects.toThrow('Preconfigured action connector-id can not be updated.');
    });

    test('throws when trying to update a preconfigured connector', async () => {
      await expect(
        update({
          context: {
            ...mockContext,
            inMemoryConnectors: [
              {
                id: '1',
                isPreconfigured: true,
                isSystemAction: false,
                actionTypeId: '.test',
                name: 'Test',
                isDeprecated: false,
                isConnectorTypeDeprecated: false,
                config: {},
                secrets: {},
              },
            ],
          },
          id: '1',
          action: { name: 'Test Connector', config: {}, secrets: {} },
        })
      ).rejects.toThrow();
    });
  });

  describe('schema validation', () => {
    test('validates config with the connector type schema and persists transformed value', async () => {
      const actionType = getConnectorType({
        validate: {
          config: { schema: z.any().transform(() => ({ validated: true })) },
          secrets: { schema: z.any() },
          params: { schema: z.object({}) },
        },
      });
      (actionTypeRegistry.get as jest.Mock).mockReturnValue(actionType);

      await update({
        context: mockContext,
        id: 'connector-id',
        action: { name: 'new name', config: { raw: true }, secrets: {} },
      });

      expect(unsecuredSavedObjectsClient.create).toHaveBeenCalledWith(
        'action',
        expect.objectContaining({ config: { validated: true } }),
        expect.anything()
      );
    });

    test('validates secrets with the connector type schema and persists transformed value', async () => {
      const actionType = getConnectorType({
        validate: {
          config: { schema: z.any() },
          secrets: { schema: z.any().transform(() => ({ validatedSecret: true })) },
          params: { schema: z.object({}) },
        },
      });
      (actionTypeRegistry.get as jest.Mock).mockReturnValue(actionType);

      await update({
        context: mockContext,
        id: 'connector-id',
        action: { name: 'new name', config: {}, secrets: { raw: 'secret' } },
      });

      expect(unsecuredSavedObjectsClient.create).toHaveBeenCalledWith(
        'action',
        expect.objectContaining({ secrets: { validatedSecret: true } }),
        expect.anything()
      );
    });

    test('throws when config fails schema validation', async () => {
      const actionType = getConnectorType({
        validate: {
          config: { schema: z.object({ requiredField: z.string() }) },
          secrets: { schema: z.any() },
          params: { schema: z.object({}) },
        },
      });
      (actionTypeRegistry.get as jest.Mock).mockReturnValue(actionType);

      await expect(
        update({
          context: mockContext,
          id: 'connector-id',
          action: { name: 'new name', config: {}, secrets: {} },
        })
      ).rejects.toThrow(/error validating connector type config/);
    });

    test('throws when secrets fail schema validation', async () => {
      const actionType = getConnectorType({
        validate: {
          config: { schema: z.any() },
          secrets: { schema: z.object({ apiKey: z.string() }) },
          params: { schema: z.object({}) },
        },
      });
      (actionTypeRegistry.get as jest.Mock).mockReturnValue(actionType);

      await expect(
        update({
          context: mockContext,
          id: 'connector-id',
          action: { name: 'new name', config: {}, secrets: {} },
        })
      ).rejects.toThrow(/error validating connector type secrets/);
    });

    test('calls validateConnector when connector validator is defined', async () => {
      const connectorValidator = jest.fn().mockReturnValue(null);
      const actionType = getConnectorType({
        validate: {
          config: { schema: z.any() },
          secrets: { schema: z.any() },
          params: { schema: z.object({}) },
          connector: connectorValidator,
        },
      });
      (actionTypeRegistry.get as jest.Mock).mockReturnValue(actionType);

      await update({
        context: mockContext,
        id: 'connector-id',
        action: { name: 'new name', config: { url: 'https://example.com' }, secrets: { key: 'k' } },
      });

      expect(connectorValidator).toHaveBeenCalledWith({ url: 'https://example.com' }, { key: 'k' });
    });

    test('throws when connector validator returns an error', async () => {
      const actionType = getConnectorType({
        validate: {
          config: { schema: z.any() },
          secrets: { schema: z.any() },
          params: { schema: z.object({}) },
          connector: () => 'config and secrets are incompatible',
        },
      });
      (actionTypeRegistry.get as jest.Mock).mockReturnValue(actionType);

      await expect(
        update({
          context: mockContext,
          id: 'connector-id',
          action: { name: 'new name', config: {}, secrets: {} },
        })
      ).rejects.toThrow(
        /error validating action type connector.*config and secrets are incompatible/
      );
    });

    test('throws when config has wrong type for Zod schema', async () => {
      const actionType = getConnectorType({
        validate: {
          config: { schema: z.object({ port: z.number() }) },
          secrets: { schema: z.any() },
          params: { schema: z.object({}) },
        },
      });
      (actionTypeRegistry.get as jest.Mock).mockReturnValue(actionType);

      await expect(
        update({
          context: mockContext,
          id: 'connector-id',
          action: { name: 'new name', config: { port: 'not-a-number' }, secrets: {} },
        })
      ).rejects.toThrow(/error validating connector type config/);
    });

    test('throws when secrets have wrong type for Zod schema', async () => {
      const actionType = getConnectorType({
        validate: {
          config: { schema: z.any() },
          secrets: { schema: z.object({ apiKey: z.string() }) },
          params: { schema: z.object({}) },
        },
      });
      (actionTypeRegistry.get as jest.Mock).mockReturnValue(actionType);

      await expect(
        update({
          context: mockContext,
          id: 'connector-id',
          action: { name: 'new name', config: {}, secrets: { apiKey: 12345 } },
        })
      ).rejects.toThrow(/error validating connector type secrets/);
    });
  });

  describe('successful update', () => {
    test('returns the updated connector', async () => {
      const result = await update({
        context: mockContext,
        id: 'connector-id',
        action: { name: 'new name', config: { field: 'value' }, secrets: {} },
      });

      expect(result).toEqual({
        id: 'connector-id',
        actionTypeId: 'my-connector-type',
        name: 'new name',
        isMissingSecrets: false,
        config: { field: 'value' },
        isPreconfigured: false,
        isSystemAction: false,
        isDeprecated: false,
        isConnectorTypeDeprecated: false,
        authMode: 'shared',
      });
    });

    test('persists the validated config and secrets to saved objects', async () => {
      await update({
        context: mockContext,
        id: 'connector-id',
        action: { name: 'new name', config: { field: 'value' }, secrets: { key: 'secret' } },
      });

      expect(unsecuredSavedObjectsClient.create).toHaveBeenCalledWith(
        'action',
        expect.objectContaining({
          name: 'new name',
          isMissingSecrets: false,
        }),
        expect.objectContaining({ id: 'connector-id', overwrite: true })
      );
    });

    test('ensures action type is enabled before saving', async () => {
      await update({
        context: mockContext,
        id: 'connector-id',
        action: { name: 'new name', config: {}, secrets: {} },
      });

      expect(actionTypeRegistry.ensureActionTypeEnabled).toHaveBeenCalledWith('my-connector-type');
    });

    test('deletes connector tokens after a successful update', async () => {
      await update({
        context: mockContext,
        id: 'connector-id',
        action: { name: 'new name', config: {}, secrets: {} },
      });

      expect(connectorTokenClient.deleteConnectorTokens).toHaveBeenCalledWith(
        expect.objectContaining({ connectorId: 'connector-id', skipRevocation: true })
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

      await update({
        context: { ...mockContext, evictClientPool },
        id: 'connector-id',
        action: { name: 'new name', config: {}, secrets: {} },
      });

      expect(evictClientPool).toHaveBeenCalledWith('connector-id');
      expect(callOrder).toEqual([
        'evictClientPoolStarted',
        'evictClientPoolFinished',
        'deleteConnectorTokens',
      ]);
    });
  });

  describe('auditLogger', () => {
    test('logs audit event on successful update', async () => {
      await update({
        context: mockContext,
        id: 'connector-id',
        action: { name: 'new name', config: {}, secrets: {} },
      });

      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({
            action: 'connector_update',
            outcome: 'unknown',
          }),
          kibana: { saved_object: { id: 'connector-id', type: 'action' } },
        })
      );
    });

    test('logs audit event when not authorised to update', async () => {
      authorization.ensureAuthorized.mockRejectedValue(new Error('Unauthorized'));

      await expect(
        update({
          context: mockContext,
          id: 'connector-id',
          action: { name: 'new name', config: {}, secrets: {} },
        })
      ).rejects.toThrow();

      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({ action: 'connector_update' }),
          error: { code: 'Error', message: 'Unauthorized' },
        })
      );
    });
  });

  describe('object-level security', () => {
    const acl: StoredAcl = {
      version: [1],
      owner: { type: ['user'], id: ['u_owner'] },
      general: { access: ['use'] },
      entries: [],
    };
    const restrictedRawAction: SavedObject<unknown> & { acl: StoredAcl } = {
      ...(existingRawAction as SavedObject<unknown>),
      acl,
    };
    const securityService = securityServiceMock.createStart();
    const scopedOls = securityServiceMock.createScopedOls();
    const ols = securityServiceMock.createOls();
    const olsContext: ActionsClientContext = {
      ...mockContext,
      securityService,
    };
    const updateParams = {
      context: olsContext,
      id: 'connector-id',
      action: { name: 'new name', config: {}, secrets: {} },
    };

    beforeEach(() => {
      ols.asScoped.mockReturnValue(scopedOls);
      securityService.authz.ols = ols;
      unsecuredSavedObjectsClient.get.mockResolvedValue(restrictedRawAction as never);
      (actionTypeRegistry.get as jest.Mock).mockReturnValue(
        getConnectorType({
          preSaveHook,
          validate: {
            config: { schema: z.any() },
            secrets: { schema: z.any() },
            params: { schema: z.object({}) },
          },
        })
      );
    });

    afterEach(() => {
      securityService.authz.ols = null;
    });

    test('decides edit with the stored ACL before the update runs', async () => {
      scopedOls.authorizeObjectAccess.mockResolvedValue(
        new Map([['connector-id', { status: 'allowed' }]])
      );

      await update(updateParams);

      expect(scopedOls.authorizeObjectAccess).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'action',
          operation: 'edit',
          objects: [{ id: 'connector-id', acl, name: 'old name' }],
        })
      );
      expect(unsecuredSavedObjectsClient.create).toHaveBeenCalled();
    });

    test('stops a forbidden update before any side effect', async () => {
      scopedOls.authorizeObjectAccess.mockResolvedValue(
        new Map([['connector-id', { status: 'forbidden', operation: 'edit' }]])
      );

      await expect(update(updateParams)).rejects.toMatchObject({
        output: { statusCode: 403 },
      });

      expect(preSaveHook).not.toHaveBeenCalled();
      expect(auditLogger.log).not.toHaveBeenCalledWith(
        expect.objectContaining({ event: expect.objectContaining({ outcome: 'unknown' }) })
      );
      expect(unsecuredSavedObjectsClient.create).not.toHaveBeenCalled();
    });

    test('reports a hidden connector as missing', async () => {
      scopedOls.authorizeObjectAccess.mockResolvedValue(
        new Map([['connector-id', { status: 'not_found' }]])
      );

      await expect(update(updateParams)).rejects.toMatchObject({
        output: { statusCode: 404 },
      });

      expect(preSaveHook).not.toHaveBeenCalled();
      expect(unsecuredSavedObjectsClient.create).not.toHaveBeenCalled();
    });

    test('makes no OLS call while object-level security is disabled', async () => {
      securityService.authz.ols = null;

      await update(updateParams);

      expect(ols.asScoped).not.toHaveBeenCalled();
      expect(unsecuredSavedObjectsClient.create).toHaveBeenCalled();
    });
  });

  describe('hooks', () => {
    test('calls preSaveHook before saving when defined', async () => {
      const actionType = getConnectorType({
        validate: {
          config: { schema: z.any() },
          secrets: { schema: z.any() },
          params: { schema: z.object({}) },
        },
        preSaveHook,
      });
      (actionTypeRegistry.get as jest.Mock).mockReturnValue(actionType);

      await update({
        context: mockContext,
        id: 'connector-id',
        action: { name: 'new name', config: { url: 'https://example.com' }, secrets: {} },
      });

      expect(preSaveHook).toHaveBeenCalledWith(
        expect.objectContaining({
          connectorId: 'connector-id',
          isUpdate: true,
          config: { url: 'https://example.com' },
        })
      );
    });

    test('throws when preSaveHook throws', async () => {
      preSaveHook.mockRejectedValue(new Error('pre-save failed'));
      const actionType = getConnectorType({
        validate: {
          config: { schema: z.any() },
          secrets: { schema: z.any() },
          params: { schema: z.object({}) },
        },
        preSaveHook,
      });
      (actionTypeRegistry.get as jest.Mock).mockReturnValue(actionType);

      await expect(
        update({
          context: mockContext,
          id: 'connector-id',
          action: { name: 'new name', config: {}, secrets: {} },
        })
      ).rejects.toThrow('pre-save failed');
    });

    test('calls postSaveHook after saving when defined', async () => {
      const actionType = getConnectorType({
        validate: {
          config: { schema: z.any() },
          secrets: { schema: z.any() },
          params: { schema: z.object({}) },
        },
        postSaveHook,
      });
      (actionTypeRegistry.get as jest.Mock).mockReturnValue(actionType);

      await update({
        context: mockContext,
        id: 'connector-id',
        action: { name: 'new name', config: {}, secrets: {} },
      });

      expect(postSaveHook).toHaveBeenCalledWith(
        expect.objectContaining({
          connectorId: 'connector-id',
          isUpdate: true,
          wasSuccessful: true,
        })
      );
    });
  });

  describe('inbound ingress credentials', () => {
    const securityService = securityServiceMock.createStart();
    const inboundContext: ActionsClientContext = {
      ...mockContext,
      spaceId: DEFAULT_SPACE_ID,
      securityService,
    };

    const previousApiKey = encodeApiKey('old-id', 'old-secret');
    const nextApiKey = encodeApiKey('es-id', 'es-secret');

    beforeEach(() => {
      (securityService.authc.apiKeys as { uiam?: unknown }).uiam = undefined;
      securityService.authc.apiKeys.grantAsInternalUser.mockResolvedValue({
        id: 'es-id',
        name: 'Actions: connector event identity connector-id',
        api_key: 'es-secret',
      });
      securityService.authc.apiKeys.invalidateAsInternalUser.mockResolvedValue({
        invalidated_api_keys: ['old-id'],
        previously_invalidated_api_keys: [],
        error_count: 0,
      });
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValue({
        ...existingRawAction,
        attributes: {
          ...existingRawAction.attributes,
          actionTypeId: '.inboundWebhook',
          config: {},
          apiKey: previousApiKey,
        },
      } as never);
      (actionTypeRegistry.get as jest.Mock).mockReturnValue(
        getConnectorType({
          id: '.inboundWebhook',
          source: ACTION_TYPE_SOURCES.spec,
          validate: {
            config: { schema: z.any() },
            secrets: { schema: z.any() },
            params: { schema: z.object({}) },
          },
        })
      );
      unsecuredSavedObjectsClient.create.mockImplementation(async (_type, attributes) => ({
        id: 'connector-id',
        type: 'action',
        attributes,
        references: [],
      }));
    });

    test('remints the last-saver API key and invalidates the previous framework key', async () => {
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce({
        ...existingRawAction,
        attributes: {
          ...existingRawAction.attributes,
          actionTypeId: '.inboundWebhook',
          config: {},
        },
      } as never);

      await update({
        context: inboundContext,
        id: 'connector-id',
        action: { name: 'renamed', config: {}, secrets: {} },
      });

      const saved = unsecuredSavedObjectsClient.create.mock.calls[0][1] as {
        apiKey?: string;
        secrets: Record<string, unknown>;
      };
      expect(saved.apiKey).toBe(nextApiKey);
      expect(saved.secrets).toEqual({});
      expect(securityService.authc.apiKeys.invalidateAsInternalUser).toHaveBeenCalledWith({
        ids: ['old-id'],
      });
    });

    test('ignores a client-supplied apiKey on update', async () => {
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce({
        ...existingRawAction,
        attributes: {
          ...existingRawAction.attributes,
          actionTypeId: '.inboundWebhook',
          config: {},
          apiKey: 'from-client',
        },
      } as never);

      await update({
        context: inboundContext,
        id: 'connector-id',
        action: { name: 'renamed', config: {}, secrets: {} },
      });

      const saved = unsecuredSavedObjectsClient.create.mock.calls[0][1] as {
        apiKey?: string;
      };
      expect(saved.apiKey).toBe(nextApiKey);
    });

    test('returns 400 when encryption is unavailable', async () => {
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce({
        ...existingRawAction,
        attributes: {
          ...existingRawAction.attributes,
          actionTypeId: '.inboundWebhook',
          config: {},
        },
      } as never);

      await expect(
        update({
          context: { ...inboundContext, isESOCanEncrypt: false },
          id: 'connector-id',
          action: { name: 'renamed', config: {}, secrets: {} },
        })
      ).rejects.toThrow('encrypted saved objects are not available');
      expect(unsecuredSavedObjectsClient.create).not.toHaveBeenCalled();
    });
  });

  describe('dual connector inbound events', () => {
    const securityService = securityServiceMock.createStart();
    const dualContext: ActionsClientContext = {
      ...mockContext,
      spaceId: DEFAULT_SPACE_ID,
      securityService,
    };

    const dualExisting = {
      ...existingRawAction,
      attributes: {
        ...existingRawAction.attributes,
        actionTypeId: '.dual',
        config: {},
      },
    };

    beforeEach(() => {
      (connectorTypeIsDual as jest.Mock).mockImplementation(
        (actionTypeId: string) => actionTypeId === '.dual'
      );
      (connectorTypeHasInboundEvents as jest.Mock).mockImplementation(
        (actionTypeId: string) => actionTypeId === '.dual' || actionTypeId === '.inboundWebhook'
      );
      (securityService.authc.apiKeys as { uiam?: unknown }).uiam = undefined;
      securityService.authc.apiKeys.grantAsInternalUser.mockResolvedValue({
        id: 'es-id',
        name: 'Actions: connector event identity connector-id',
        api_key: 'es-secret',
      });
      securityService.authc.apiKeys.invalidateAsInternalUser.mockResolvedValue({
        invalidated_api_keys: ['old-id'],
        previously_invalidated_api_keys: [],
        error_count: 0,
      });
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValue(
        dualExisting as never
      );
      (actionTypeRegistry.get as jest.Mock).mockReturnValue(
        getConnectorType({
          id: '.dual',
          source: ACTION_TYPE_SOURCES.spec,
          validate: {
            config: { schema: z.any() },
            secrets: { schema: z.any() },
            params: { schema: z.object({}) },
          },
        })
      );
      unsecuredSavedObjectsClient.get.mockResolvedValue(dualExisting as never);
      unsecuredSavedObjectsClient.find.mockResolvedValue({
        saved_objects: [],
        total: 0,
        page: 1,
        per_page: 10,
      } as never);
      unsecuredSavedObjectsClient.create.mockImplementation(async (type, attributes, options) => ({
        id: options?.id ?? 'connector-id',
        type,
        attributes,
        references: options?.references ?? [],
      }));
      unsecuredSavedObjectsClient.bulkDelete.mockResolvedValue({
        statuses: [],
      } as never);
    });

    test('omitted flag keeps inbound off and does not mint identity', async () => {
      const result = await update({
        context: dualContext,
        id: 'connector-id',
        action: { name: 'renamed', config: {}, secrets: {} },
      });

      const actionCreates = unsecuredSavedObjectsClient.create.mock.calls.filter(
        (call) => call[0] === 'action'
      );
      expect((actionCreates[0][1] as { apiKey?: string }).apiKey).toBeUndefined();
      expect(
        (actionCreates[0][1] as { hasInboundEventIdentity?: boolean }).hasInboundEventIdentity
      ).toBe(false);
      expect(result.isInboundEventsEnabled).toBe(false);
    });

    test('omitted flag keeps inbound on and remints identity', async () => {
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce({
        ...dualExisting,
        attributes: {
          ...dualExisting.attributes,
          hasInboundEventIdentity: true,
        },
      } as never);
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValue({
        ...dualExisting,
        attributes: {
          ...dualExisting.attributes,
          hasInboundEventIdentity: true,
          apiKey: encodeApiKey('old-id', 'old-secret'),
        },
      } as never);

      const result = await update({
        context: dualContext,
        id: 'connector-id',
        action: { name: 'renamed', config: {}, secrets: {} },
      });

      expect(result.isInboundEventsEnabled).toBe(true);
      expect(securityService.authc.apiKeys.grantAsInternalUser).toHaveBeenCalled();
      expect(unsecuredSavedObjectsClient.bulkDelete).not.toHaveBeenCalled();
      const saved = unsecuredSavedObjectsClient.create.mock.calls.find(
        (call) => call[0] === 'action'
      )?.[1] as { apiKey?: string; hasInboundEventIdentity?: boolean };
      expect(saved.apiKey).toBe(encodeApiKey('es-id', 'es-secret'));
      expect(saved.hasInboundEventIdentity).toBe(true);
      expect(securityService.authc.apiKeys.invalidateAsInternalUser).toHaveBeenCalledWith({
        ids: ['old-id'],
      });
    });

    test('enabling mints identity only', async () => {
      const result = await update({
        context: dualContext,
        id: 'connector-id',
        action: { name: 'renamed', config: {}, secrets: {}, isInboundEventsEnabled: true },
      });

      expect(result.isInboundEventsEnabled).toBe(true);
      expect(securityService.authc.apiKeys.grantAsInternalUser).toHaveBeenCalled();
      const saved = unsecuredSavedObjectsClient.create.mock.calls.find(
        (call) => call[0] === 'action'
      )?.[1] as { apiKey?: string; hasInboundEventIdentity?: boolean };
      expect(saved.apiKey).toBe(encodeApiKey('es-id', 'es-secret'));
      expect(saved.hasInboundEventIdentity).toBe(true);
      expect(
        unsecuredSavedObjectsClient.create.mock.calls.every((call) => call[0] === 'action')
      ).toBe(true);
    });

    test('disabling deletes credentials and does not remint identity', async () => {
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce({
        ...dualExisting,
        attributes: {
          ...dualExisting.attributes,
          hasInboundEventIdentity: true,
        },
      } as never);
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValue({
        ...dualExisting,
        attributes: {
          ...dualExisting.attributes,
          hasInboundEventIdentity: true,
          apiKey: encodeApiKey('old-id', 'old-secret'),
        },
      } as never);
      unsecuredSavedObjectsClient.find.mockResolvedValue({
        saved_objects: [
          {
            id: 'cred-1',
            type: CONNECTOR_INGRESS_CREDENTIAL_SAVED_OBJECT_TYPE,
            attributes: { connectorId: 'connector-id' },
            references: [],
          },
        ],
        total: 1,
        page: 1,
        per_page: 10,
      } as never);
      unsecuredSavedObjectsClient.bulkDelete.mockResolvedValue({
        statuses: [{ id: 'cred-1', success: true }],
      } as never);

      const result = await update({
        context: dualContext,
        id: 'connector-id',
        action: { name: 'renamed', config: {}, secrets: {}, isInboundEventsEnabled: false },
      });

      expect(result.isInboundEventsEnabled).toBe(false);
      expect(unsecuredSavedObjectsClient.bulkDelete).toHaveBeenCalled();
      const actionCreates = unsecuredSavedObjectsClient.create.mock.calls.filter(
        (call) => call[0] === 'action'
      );
      expect((actionCreates[0][1] as { apiKey?: string }).apiKey).toBeUndefined();
      expect(
        (actionCreates[0][1] as { hasInboundEventIdentity?: boolean }).hasInboundEventIdentity
      ).toBe(false);
      const bulkDeleteOrder = unsecuredSavedObjectsClient.bulkDelete.mock.invocationCallOrder[0];
      const actionCreateOrder = unsecuredSavedObjectsClient.create.mock.invocationCallOrder.find(
        (_, index) => unsecuredSavedObjectsClient.create.mock.calls[index][0] === 'action'
      );
      expect(actionCreateOrder).toBeLessThan(bulkDeleteOrder ?? Number.POSITIVE_INFINITY);
    });

    test('disabling deletes credentials when the previous identity cannot be decrypted', async () => {
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce({
        ...dualExisting,
        attributes: {
          ...dualExisting.attributes,
          hasInboundEventIdentity: true,
        },
      } as never);
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockRejectedValue(
        new Error('unable to decrypt')
      );
      unsecuredSavedObjectsClient.find.mockResolvedValue({
        saved_objects: [
          {
            id: 'cred-1',
            type: CONNECTOR_INGRESS_CREDENTIAL_SAVED_OBJECT_TYPE,
            attributes: { connectorId: 'connector-id' },
            references: [],
          },
        ],
        total: 1,
        page: 1,
        per_page: 10,
      } as never);
      unsecuredSavedObjectsClient.bulkDelete.mockResolvedValue({
        statuses: [{ id: 'cred-1', success: true }],
      } as never);

      const result = await update({
        context: dualContext,
        id: 'connector-id',
        action: { name: 'renamed', config: {}, secrets: {}, isInboundEventsEnabled: false },
      });

      expect(result.isInboundEventsEnabled).toBe(false);
      expect(unsecuredSavedObjectsClient.bulkDelete).toHaveBeenCalledWith([
        { type: CONNECTOR_INGRESS_CREDENTIAL_SAVED_OBJECT_TYPE, id: 'cred-1' },
      ]);
      const actionCreateOrder = unsecuredSavedObjectsClient.create.mock.invocationCallOrder.find(
        (_, index) => unsecuredSavedObjectsClient.create.mock.calls[index][0] === 'action'
      );
      expect(actionCreateOrder).toBeLessThan(
        unsecuredSavedObjectsClient.bulkDelete.mock.invocationCallOrder[0]
      );
      expect(securityService.authc.apiKeys.invalidateAsInternalUser).not.toHaveBeenCalled();
      const saved = unsecuredSavedObjectsClient.create.mock.calls.find(
        (call) => call[0] === 'action'
      )?.[1] as { hasInboundEventIdentity?: boolean };
      expect(saved.hasInboundEventIdentity).toBe(false);
    });

    test('a failed disable leaves the existing ingress credential in place', async () => {
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce({
        ...dualExisting,
        attributes: {
          ...dualExisting.attributes,
          hasInboundEventIdentity: true,
        },
      } as never);
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValue({
        ...dualExisting,
        attributes: {
          ...dualExisting.attributes,
          hasInboundEventIdentity: true,
          apiKey: encodeApiKey('old-id', 'old-secret'),
        },
      } as never);
      unsecuredSavedObjectsClient.find.mockResolvedValue({
        saved_objects: [
          {
            id: 'cred-1',
            type: CONNECTOR_INGRESS_CREDENTIAL_SAVED_OBJECT_TYPE,
            attributes: { connectorId: 'connector-id' },
            references: [],
          },
        ],
        total: 1,
        page: 1,
        per_page: 10,
      } as never);
      unsecuredSavedObjectsClient.create.mockRejectedValueOnce(new Error('version conflict'));

      await expect(
        update({
          context: dualContext,
          id: 'connector-id',
          action: { name: 'renamed', config: {}, secrets: {}, isInboundEventsEnabled: false },
        })
      ).rejects.toThrow('version conflict');
      expect(unsecuredSavedObjectsClient.bulkDelete).not.toHaveBeenCalled();
    });

    test('a failed credential delete still invalidates the previous identity', async () => {
      unsecuredSavedObjectsClient.get.mockResolvedValueOnce({
        ...dualExisting,
        attributes: {
          ...dualExisting.attributes,
          hasInboundEventIdentity: true,
        },
      } as never);
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValue({
        ...dualExisting,
        attributes: {
          ...dualExisting.attributes,
          hasInboundEventIdentity: true,
          apiKey: encodeApiKey('old-id', 'old-secret'),
        },
      } as never);
      unsecuredSavedObjectsClient.find.mockResolvedValue({
        saved_objects: [
          {
            id: 'cred-1',
            type: CONNECTOR_INGRESS_CREDENTIAL_SAVED_OBJECT_TYPE,
            attributes: { connectorId: 'connector-id' },
            references: [],
          },
        ],
        total: 1,
        page: 1,
        per_page: 10,
      } as never);
      unsecuredSavedObjectsClient.bulkDelete.mockResolvedValue({
        statuses: [{ id: 'cred-1', success: false }],
      } as never);

      await expect(
        update({
          context: dualContext,
          id: 'connector-id',
          action: { name: 'renamed', config: {}, secrets: {}, isInboundEventsEnabled: false },
        })
      ).rejects.toThrow('Failed to delete 1 ingest credential(s) for connector "connector-id"');
      expect(securityService.authc.apiKeys.invalidateAsInternalUser).toHaveBeenCalledWith({
        ids: ['old-id'],
      });
    });

    test('an explicit disable deletes credentials when inbound events are already off', async () => {
      unsecuredSavedObjectsClient.find.mockResolvedValue({
        saved_objects: [
          {
            id: 'cred-1',
            type: CONNECTOR_INGRESS_CREDENTIAL_SAVED_OBJECT_TYPE,
            attributes: { connectorId: 'connector-id' },
            references: [],
          },
        ],
        total: 1,
        page: 1,
        per_page: 10,
      } as never);
      unsecuredSavedObjectsClient.bulkDelete.mockResolvedValue({
        statuses: [{ id: 'cred-1', success: true }],
      } as never);

      const result = await update({
        context: dualContext,
        id: 'connector-id',
        action: { name: 'renamed', config: {}, secrets: {}, isInboundEventsEnabled: false },
      });

      expect(result.isInboundEventsEnabled).toBe(false);
      expect(unsecuredSavedObjectsClient.bulkDelete).toHaveBeenCalledWith([
        { type: CONNECTOR_INGRESS_CREDENTIAL_SAVED_OBJECT_TYPE, id: 'cred-1' },
      ]);
    });

    test('rejects the flag on a non-dual type', async () => {
      unsecuredSavedObjectsClient.get.mockResolvedValue({
        ...dualExisting,
        attributes: {
          ...dualExisting.attributes,
          actionTypeId: '.slack',
        },
      } as never);
      (actionTypeRegistry.get as jest.Mock).mockReturnValue(
        getConnectorType({
          id: '.slack',
          preSaveHook,
          validate: {
            config: { schema: z.any() },
            secrets: { schema: z.any() },
            params: { schema: z.object({}) },
          },
        })
      );

      await expect(
        update({
          context: dualContext,
          id: 'connector-id',
          action: { name: 'renamed', config: {}, secrets: {}, isInboundEventsEnabled: true },
        })
      ).rejects.toThrow(
        'Inbound events can only be turned on for connectors that both send and receive.'
      );
      expect(preSaveHook).not.toHaveBeenCalled();
    });
  });

  describe('dual connector outbound actions', () => {
    const securityService = securityServiceMock.createStart();
    const dualContext: ActionsClientContext = {
      ...mockContext,
      spaceId: DEFAULT_SPACE_ID,
      securityService,
    };

    const buildExisting = ({
      outboundEnabled = true,
      hasInboundEventIdentity = false,
      selectedActions,
    }: {
      outboundEnabled?: boolean;
      hasInboundEventIdentity?: boolean;
      selectedActions?: string[];
    }) => ({
      ...existingRawAction,
      attributes: {
        ...existingRawAction.attributes,
        actionTypeId: '.dual',
        config: {
          ...(outboundEnabled ? {} : { outboundEnabled: false }),
          ...(selectedActions ? { selectedActions } : {}),
        },
        hasInboundEventIdentity,
      },
    });

    const arrangeExisting = (existing: SavedObject<{ hasInboundEventIdentity?: boolean }>) => {
      unsecuredSavedObjectsClient.get.mockResolvedValue(existing);
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValue({
        ...existing,
        attributes: {
          ...existing.attributes,
          ...(existing.attributes.hasInboundEventIdentity
            ? { apiKey: encodeApiKey('old-id', 'old-secret') }
            : {}),
        },
      });
    };

    const isRecord = (value: unknown): value is Record<string, unknown> =>
      typeof value === 'object' && value !== null;

    const savedAction = () => {
      const attributes = unsecuredSavedObjectsClient.create.mock.calls.find(
        (call) => call[0] === 'action'
      )?.[1];
      if (!isRecord(attributes)) {
        throw new Error('No connector was saved');
      }
      return attributes;
    };

    beforeEach(() => {
      jest
        .mocked(connectorTypeIsDual)
        .mockImplementation((actionTypeId: string) => actionTypeId === '.dual');
      jest
        .mocked(connectorTypeHasInboundEvents)
        .mockImplementation(
          (actionTypeId: string) => actionTypeId === '.dual' || actionTypeId === '.inboundWebhook'
        );
      Object.assign(securityService.authc.apiKeys, { uiam: undefined });
      securityService.authc.apiKeys.grantAsInternalUser.mockResolvedValue({
        id: 'es-id',
        name: 'Actions: connector event identity connector-id',
        api_key: 'es-secret',
      });
      securityService.authc.apiKeys.invalidateAsInternalUser.mockResolvedValue({
        invalidated_api_keys: ['old-id'],
        previously_invalidated_api_keys: [],
        error_count: 0,
      });
      jest.mocked(actionTypeRegistry.get).mockReturnValue(
        getConnectorType({
          id: '.dual',
          source: ACTION_TYPE_SOURCES.spec,
          validate: {
            config: { schema: z.any() },
            secrets: { schema: z.any() },
            params: { schema: z.object({}) },
          },
        })
      );
      unsecuredSavedObjectsClient.find.mockResolvedValue({
        saved_objects: [],
        total: 0,
        page: 1,
        per_page: 10,
      });
      unsecuredSavedObjectsClient.create.mockImplementation(async (type, attributes, options) => ({
        id: options?.id ?? 'connector-id',
        type,
        attributes,
        references: options?.references ?? [],
      }));
      unsecuredSavedObjectsClient.bulkDelete.mockResolvedValue({ statuses: [] });
      arrangeExisting(buildExisting({}));
    });

    test('omitted field keeps outbound on and writes no config key', async () => {
      const result = await update({
        context: dualContext,
        id: 'connector-id',
        action: { name: 'renamed', config: {}, secrets: {} },
      });

      expect(result.isOutboundActionsEnabled).toBe(true);
      expect(savedAction().config).toEqual({});
    });

    test('omitted field keeps outbound off', async () => {
      arrangeExisting(buildExisting({ outboundEnabled: false, hasInboundEventIdentity: true }));

      const result = await update({
        context: dualContext,
        id: 'connector-id',
        action: { name: 'renamed', config: {}, secrets: {} },
      });

      expect(result.isOutboundActionsEnabled).toBe(false);
      expect(savedAction().config).toEqual({ outboundEnabled: false, selectedActions: [] });
    });

    test('false turns outbound off when inbound is on', async () => {
      arrangeExisting(buildExisting({ hasInboundEventIdentity: true }));

      const result = await update({
        context: dualContext,
        id: 'connector-id',
        action: { name: 'renamed', config: {}, secrets: {}, isOutboundActionsEnabled: false },
      });

      expect(result.isOutboundActionsEnabled).toBe(false);
      expect(result.isInboundEventsEnabled).toBe(true);
      expect(savedAction().config).toEqual({ outboundEnabled: false, selectedActions: [] });
    });

    test('true turns outbound on and removes the key', async () => {
      arrangeExisting(buildExisting({ outboundEnabled: false, hasInboundEventIdentity: true }));

      const result = await update({
        context: dualContext,
        id: 'connector-id',
        action: { name: 'renamed', config: {}, secrets: {}, isOutboundActionsEnabled: true },
      });

      expect(result.isOutboundActionsEnabled).toBe(true);
      expect(savedAction().config).toEqual({});
    });

    test('turning outbound off replaces a saved selection with an empty list', async () => {
      arrangeExisting(
        buildExisting({ hasInboundEventIdentity: true, selectedActions: ['sendMessage'] })
      );

      await update({
        context: dualContext,
        id: 'connector-id',
        action: {
          name: 'renamed',
          config: { selectedActions: ['sendMessage'] },
          secrets: {},
          isOutboundActionsEnabled: false,
        },
      });

      expect(savedAction().config).toEqual({ outboundEnabled: false, selectedActions: [] });
    });

    test('turning outbound on starts with all actions selected', async () => {
      arrangeExisting(buildExisting({ outboundEnabled: false, hasInboundEventIdentity: true }));

      // A client that read the connector while outbound was off sends the empty list back.
      await update({
        context: dualContext,
        id: 'connector-id',
        action: {
          name: 'renamed',
          config: { selectedActions: [] },
          secrets: {},
          isOutboundActionsEnabled: true,
        },
      });

      expect(savedAction().config).toEqual({});
    });

    test('rejects outbound off while inbound is off', async () => {
      await expect(
        update({
          context: dualContext,
          id: 'connector-id',
          action: { name: 'renamed', config: {}, secrets: {}, isOutboundActionsEnabled: false },
        })
      ).rejects.toThrow(/at least one of inbound events or outbound actions/);
      expect(unsecuredSavedObjectsClient.create).not.toHaveBeenCalled();
    });

    test('rejects inbound off while outbound is off', async () => {
      arrangeExisting(buildExisting({ outboundEnabled: false, hasInboundEventIdentity: true }));

      await expect(
        update({
          context: dualContext,
          id: 'connector-id',
          action: { name: 'renamed', config: {}, secrets: {}, isInboundEventsEnabled: false },
        })
      ).rejects.toThrow(/at least one of inbound events or outbound actions/);
      expect(unsecuredSavedObjectsClient.create).not.toHaveBeenCalled();
    });

    test('still updates a connector that is already off in both directions', async () => {
      // For example after an import, which clears the inbound identity and keeps the config.
      arrangeExisting(buildExisting({ outboundEnabled: false, hasInboundEventIdentity: false }));

      const result = await update({
        context: dualContext,
        id: 'connector-id',
        action: { name: 'renamed', config: {}, secrets: {} },
      });

      expect(result.isInboundEventsEnabled).toBe(false);
      expect(result.isOutboundActionsEnabled).toBe(false);
      expect(savedAction().config).toEqual({ outboundEnabled: false, selectedActions: [] });
    });

    test('allows both switches in one request when one stays on', async () => {
      arrangeExisting(buildExisting({ hasInboundEventIdentity: true }));

      const result = await update({
        context: dualContext,
        id: 'connector-id',
        action: {
          name: 'renamed',
          config: {},
          secrets: {},
          isInboundEventsEnabled: false,
          isOutboundActionsEnabled: true,
        },
      });

      expect(result.isInboundEventsEnabled).toBe(false);
      expect(result.isOutboundActionsEnabled).toBe(true);
    });

    test('ignores a client config.outboundEnabled', async () => {
      const result = await update({
        context: dualContext,
        id: 'connector-id',
        action: { name: 'renamed', config: { outboundEnabled: false }, secrets: {} },
      });

      expect(result.isOutboundActionsEnabled).toBe(true);
      expect(savedAction().config).toEqual({});
    });

    describe('lenient validation and auth type', () => {
      const dualSpec: ConnectorSpec = {
        metadata: {
          id: '.dual',
          displayName: 'Dual',
          description: 'A connector that both sends and receives',
          minimumLicense: 'basic',
          supportedFeatureIds: ['workflows'],
        },
        schema: z.object({ instanceUrl: z.url() }),
        auth: { types: ['api_key_header'] },
        actions: {},
        test: { enabled: false, handler: jest.fn() },
      };

      const PER_USER = 'oauth_authorization_code';

      const buildPerUserExisting = ({ outboundEnabled }: { outboundEnabled: boolean }) => ({
        ...existingRawAction,
        attributes: {
          ...existingRawAction.attributes,
          actionTypeId: '.dual',
          authMode: 'per-user',
          config: {
            instanceUrl: 'https://saved.example.com',
            authType: PER_USER,
            ...(outboundEnabled ? {} : { outboundEnabled: false }),
          },
          secrets: outboundEnabled ? { authType: PER_USER } : {},
          hasInboundEventIdentity: true,
        },
      });

      beforeEach(() => {
        jest.mocked(actionTypeRegistry.get).mockReturnValue(
          getConnectorType({
            id: '.dual',
            source: ACTION_TYPE_SOURCES.spec,
            validate: {
              config: { schema: z.object({ instanceUrl: z.url() }) },
              secrets: { schema: z.object({ authType: z.string(), token: z.string().optional() }) },
              params: { schema: z.object({}) },
            },
          })
        );
        jest.mocked(actionTypeRegistry.getSpec).mockReturnValue(dualSpec);
      });

      afterEach(() => {
        jest.mocked(actionTypeRegistry.getSpec).mockReset();
      });

      test('turning outbound off deletes the tokens of a per-user connector', async () => {
        arrangeExisting(buildPerUserExisting({ outboundEnabled: true }));

        await update({
          context: dualContext,
          id: 'connector-id',
          action: { name: 'renamed', config: {}, secrets: {}, isOutboundActionsEnabled: false },
        });

        expect(connectorTokenClient.deleteConnectorTokens).toHaveBeenCalledWith({
          connectorId: 'connector-id',
          authMode: 'per-user',
          skipRevocation: true,
        });
        const saved = savedAction();
        expect(saved.secrets).toEqual({});
        expect(saved.authMode).toBe('per-user');
      });

      test('off with no secrets saves with no config fields', async () => {
        arrangeExisting(buildExisting({ hasInboundEventIdentity: true }));

        await update({
          context: dualContext,
          id: 'connector-id',
          action: { name: 'renamed', config: {}, secrets: {}, isOutboundActionsEnabled: false },
        });

        expect(savedAction().config).toEqual({ outboundEnabled: false, selectedActions: [] });
      });

      test('off with no secrets keeps the saved config.authType when another one is sent', async () => {
        arrangeExisting(buildPerUserExisting({ outboundEnabled: true }));

        await update({
          context: dualContext,
          id: 'connector-id',
          action: {
            name: 'renamed',
            config: { instanceUrl: 'https://saved.example.com', authType: 'bearer' },
            secrets: {},
            isOutboundActionsEnabled: false,
          },
        });

        expect(savedAction().config).toEqual({
          instanceUrl: 'https://saved.example.com',
          authType: PER_USER,
          outboundEnabled: false,
          selectedActions: [],
        });
      });

      test('off with no secrets removes config.authType when the saved config has none', async () => {
        arrangeExisting(buildExisting({ hasInboundEventIdentity: true }));

        await update({
          context: dualContext,
          id: 'connector-id',
          action: {
            name: 'renamed',
            config: { authType: 'bearer' },
            secrets: {},
            isOutboundActionsEnabled: false,
          },
        });

        expect(savedAction().config).toEqual({ outboundEnabled: false, selectedActions: [] });
      });

      test('off with secrets sent validates them and keeps the auth type check', async () => {
        arrangeExisting(buildPerUserExisting({ outboundEnabled: true }));

        await expect(
          update({
            context: dualContext,
            id: 'connector-id',
            action: {
              name: 'renamed',
              config: {},
              secrets: { authType: 'bearer' },
              isOutboundActionsEnabled: false,
            },
          })
        ).rejects.toThrow('Authentication type cannot be changed for per-user connectors.');
      });

      test('off with invalid secrets is rejected', async () => {
        arrangeExisting(buildExisting({ hasInboundEventIdentity: true }));

        await expect(
          update({
            context: dualContext,
            id: 'connector-id',
            action: {
              name: 'renamed',
              config: {},
              secrets: { token: 42 },
              isOutboundActionsEnabled: false,
            },
          })
        ).rejects.toThrow(/error validating connector type secrets/);
      });

      test('a per-user connector goes off and on again with the same auth type', async () => {
        arrangeExisting(buildPerUserExisting({ outboundEnabled: false }));

        const result = await update({
          context: dualContext,
          id: 'connector-id',
          action: {
            name: 'renamed',
            config: { instanceUrl: 'https://saved.example.com', authType: PER_USER },
            secrets: { authType: PER_USER },
            isOutboundActionsEnabled: true,
          },
        });

        expect(result.isOutboundActionsEnabled).toBe(true);
        expect(result.authMode).toBe('per-user');
        expect(savedAction().config).toEqual({
          instanceUrl: 'https://saved.example.com',
          authType: PER_USER,
        });
      });

      test('turning on a per-user connector with another auth type is rejected', async () => {
        arrangeExisting(buildPerUserExisting({ outboundEnabled: false }));

        await expect(
          update({
            context: dualContext,
            id: 'connector-id',
            action: {
              name: 'renamed',
              config: { instanceUrl: 'https://saved.example.com' },
              secrets: { authType: 'bearer' },
              isOutboundActionsEnabled: true,
            },
          })
        ).rejects.toThrow('Authentication type cannot be changed for per-user connectors.');
        expect(unsecuredSavedObjectsClient.create).not.toHaveBeenCalled();
      });

      test('turning on with no secrets and no config is rejected as today', async () => {
        arrangeExisting(buildExisting({ outboundEnabled: false, hasInboundEventIdentity: true }));

        await expect(
          update({
            context: dualContext,
            id: 'connector-id',
            action: { name: 'renamed', config: {}, secrets: {}, isOutboundActionsEnabled: true },
          })
        ).rejects.toThrow(/error validating connector type config/);
        expect(unsecuredSavedObjectsClient.create).not.toHaveBeenCalled();
      });

      describe('connector created with outbound off (no auth mode chosen)', () => {
        const buildNotChosen = ({
          outboundEnabled,
          configAuthType,
        }: {
          outboundEnabled: boolean;
          configAuthType?: string;
        }) => {
          const { authMode: _authMode, ...attributes } = existingRawAction.attributes;
          return {
            ...existingRawAction,
            attributes: {
              ...attributes,
              actionTypeId: '.dual',
              config: {
                instanceUrl: 'https://saved.example.com',
                ...(configAuthType ? { authType: configAuthType } : {}),
                ...(outboundEnabled ? {} : { outboundEnabled: false }),
              },
              secrets: {},
              hasInboundEventIdentity: true,
            },
          };
        };

        test('turning on with a per-user auth type is accepted and saves authMode per-user', async () => {
          arrangeExisting(buildNotChosen({ outboundEnabled: false }));

          const result = await update({
            context: dualContext,
            id: 'connector-id',
            action: {
              name: 'renamed',
              config: { instanceUrl: 'https://saved.example.com', authType: PER_USER },
              secrets: { authType: PER_USER },
              isOutboundActionsEnabled: true,
            },
          });

          expect(result.authMode).toBe('per-user');
          expect(savedAction()).toEqual(expect.objectContaining({ authMode: 'per-user' }));
        });

        test('turning on with a shared auth type saves authMode shared', async () => {
          arrangeExisting(buildNotChosen({ outboundEnabled: false }));

          const result = await update({
            context: dualContext,
            id: 'connector-id',
            action: {
              name: 'renamed',
              config: { instanceUrl: 'https://saved.example.com' },
              secrets: { authType: 'bearer' },
              isOutboundActionsEnabled: true,
            },
          });

          expect(result.authMode).toBe('shared');
          expect(savedAction()).toEqual(expect.objectContaining({ authMode: 'shared' }));
        });

        test('staying off with no secrets saves no authMode', async () => {
          arrangeExisting(buildNotChosen({ outboundEnabled: false }));

          await update({
            context: dualContext,
            id: 'connector-id',
            action: { name: 'renamed', config: {}, secrets: {} },
          });

          expect(savedAction()).not.toHaveProperty('authMode');
        });

        test('an old shared connector with no config.authType and outbound on cannot become per-user', async () => {
          arrangeExisting(buildNotChosen({ outboundEnabled: true }));

          await expect(
            update({
              context: dualContext,
              id: 'connector-id',
              action: {
                name: 'renamed',
                config: { instanceUrl: 'https://saved.example.com', authType: PER_USER },
                secrets: { authType: PER_USER },
              },
            })
          ).rejects.toThrow(
            'Authentication type cannot be changed to a per-user type for shared connectors.'
          );
          expect(unsecuredSavedObjectsClient.create).not.toHaveBeenCalled();
        });

        test('turning outbound off on an old shared connector saves authMode shared', async () => {
          arrangeExisting(buildNotChosen({ outboundEnabled: true }));

          const result = await update({
            context: dualContext,
            id: 'connector-id',
            action: { name: 'renamed', config: {}, secrets: {}, isOutboundActionsEnabled: false },
          });

          expect(result.authMode).toBe('shared');
          expect(savedAction()).toEqual(expect.objectContaining({ authMode: 'shared' }));
        });

        test('an old shared connector turned off cannot then be turned on with a per-user auth type', async () => {
          const existing = buildNotChosen({ outboundEnabled: true });
          arrangeExisting(existing);

          await update({
            context: dualContext,
            id: 'connector-id',
            action: { name: 'renamed', config: {}, secrets: {}, isOutboundActionsEnabled: false },
          });

          const savedOff = savedAction();
          unsecuredSavedObjectsClient.create.mockClear();
          arrangeExisting({
            ...existing,
            attributes: { ...existing.attributes, ...savedOff },
          });

          await expect(
            update({
              context: dualContext,
              id: 'connector-id',
              action: {
                name: 'renamed',
                config: { instanceUrl: 'https://saved.example.com', authType: PER_USER },
                secrets: { authType: PER_USER },
                isOutboundActionsEnabled: true,
              },
            })
          ).rejects.toThrow(
            'Authentication type cannot be changed to a per-user type for shared connectors.'
          );
          expect(unsecuredSavedObjectsClient.create).not.toHaveBeenCalled();
        });

        test('saves no authMode when outbound stays on', async () => {
          arrangeExisting(buildNotChosen({ outboundEnabled: true }));

          await update({
            context: dualContext,
            id: 'connector-id',
            action: {
              name: 'renamed',
              config: { instanceUrl: 'https://saved.example.com' },
              secrets: { authType: 'bearer' },
            },
          });

          expect(savedAction()).not.toHaveProperty('authMode');
        });
      });
    });

    test('rejects the field on a non-dual type', async () => {
      unsecuredSavedObjectsClient.get.mockResolvedValue(existingRawAction);
      jest.mocked(actionTypeRegistry.get).mockReturnValue(
        getConnectorType({
          validate: {
            config: { schema: z.any() },
            secrets: { schema: z.any() },
            params: { schema: z.object({}) },
          },
        })
      );

      await expect(
        update({
          context: dualContext,
          id: 'connector-id',
          action: { name: 'renamed', config: {}, secrets: {}, isOutboundActionsEnabled: false },
        })
      ).rejects.toThrow(
        'Outbound actions can only be turned off for connectors that both send and receive.'
      );
      expect(unsecuredSavedObjectsClient.create).not.toHaveBeenCalled();
    });
  });
});
