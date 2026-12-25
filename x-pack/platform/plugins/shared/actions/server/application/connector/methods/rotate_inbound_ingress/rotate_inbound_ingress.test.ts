/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ACTION_TYPE_SOURCES } from '@kbn/actions-types';
import { computeTokenHmac } from '@kbn/crypto';
import { DEFAULT_SPACE_ID, asSpaceId } from '@kbn/core-spaces-common';
import type { StoredAcl } from '@kbn/ols';
import type { SavedObject } from '@kbn/core/server';
import { securityServiceMock } from '@kbn/core/server/mocks';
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
import { rotateInboundIngress } from './rotate_inbound_ingress';
import { getConnectorType } from '../../../../fixtures';
import type { ActionsClientContext } from '../../../../actions_client';
import { actionExecutorMock } from '../../../../lib/action_executor.mock';
import { connectorTokenClientMock } from '../../../../lib/connector_token_client.mock';
import { encryptedSavedObjectsMock } from '@kbn/encrypted-saved-objects-plugin/server/mocks';
import { parseIngestToken } from '../../../../inbound/ingress_credential';
import { CONNECTOR_INGRESS_CREDENTIAL_SAVED_OBJECT_TYPE } from '../../../../constants/saved_objects';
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

const unsecuredSavedObjectsClient = savedObjectsClientMock.create();
const scopedClusterClient = elasticsearchServiceMock.createScopedClusterClient();
const authorization = actionsAuthorizationMock.create();
const request = httpServerMock.createKibanaRequest();
const auditLogger = auditLoggerMock.create();
const logger = loggingSystemMock.create().get() as jest.Mocked<Logger>;
const actionExecutor = actionExecutorMock.create();
const connectorTokenClient = connectorTokenClientMock.create();
const encryptedSavedObjectsClient = encryptedSavedObjectsMock.createClient();
const bulkExecutionEnqueuer = jest.fn();
const getEventLogClient = jest.fn();
const getAxiosInstanceWithAuth = jest.fn();

const actionTypeRegistry: ActionTypeRegistry = {
  get: jest.fn(),
  isSystemActionType: jest.fn().mockReturnValue(false),
  ensureActionTypeEnabled: jest.fn(),
  isDeprecated: jest.fn().mockReturnValue(false),
  getUtils: jest.fn().mockReturnValue({
    isHostnameAllowed: jest.fn().mockReturnValue(true),
    isUriAllowed: jest.fn().mockReturnValue(true),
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
  spaceId: DEFAULT_SPACE_ID,
};

const decryptedInbound = {
  id: 'connector-id',
  type: 'action',
  attributes: {
    actionTypeId: '.inboundWebhook',
    name: 'sales-ingress',
    isMissingSecrets: false,
    config: {},
    secrets: {},
    authMode: 'shared',
    apiKey: 'stored-last-saver-key',
  },
  references: [],
  version: '1',
};

describe('rotateInboundIngress', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (connectorTypeHasInboundEvents as jest.Mock).mockImplementation((actionTypeId: string) =>
      jest.requireActual('@kbn/connector-specs').connectorTypeHasInboundEvents(actionTypeId)
    );
    (connectorTypeIsDual as jest.Mock).mockImplementation((actionTypeId: string) =>
      jest.requireActual('@kbn/connector-specs').connectorTypeIsDual(actionTypeId)
    );
    authorization.ensureAuthorized.mockResolvedValue(undefined);
    connectorTokenClient.deleteConnectorTokens.mockResolvedValue(undefined);
    authTypeRegistry.get.mockImplementation((authTypeId: string) => ({
      id: authTypeId,
      schema: z.object({}),
      configure: jest.fn(async (_ctx, axiosInstance) => axiosInstance),
    }));
    encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValue(
      decryptedInbound as never
    );
    unsecuredSavedObjectsClient.find.mockResolvedValue({
      saved_objects: [],
      total: 0,
      page: 1,
      per_page: 10,
    } as never);
    unsecuredSavedObjectsClient.create.mockImplementation(async (type, attributes, options) => ({
      id: options?.id ?? 'generated-id',
      type,
      attributes,
      references: options?.references ?? [],
    }));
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
  });

  it('mints a credential SO and returns the token once without writing connector config', async () => {
    const result = await rotateInboundIngress({
      context: mockContext,
      id: 'connector-id',
    });

    expect(result.ingestToken).toEqual(expect.any(String));
    const parsed = parseIngestToken(result.ingestToken);
    expect(parsed).toBeDefined();

    const created = unsecuredSavedObjectsClient.create.mock.calls.find(
      (call: [string, ...unknown[]]) => call[0] === CONNECTOR_INGRESS_CREDENTIAL_SAVED_OBJECT_TYPE
    );
    expect(created).toBeDefined();
    expect(created?.[1]).toEqual(
      expect.objectContaining({
        connectorId: 'connector-id',
        ingestTokenHash: computeTokenHmac(result.ingestToken, 'connector-id', 'default'),
      })
    );
    expect(created?.[2]).toEqual(
      expect.objectContaining({
        id: parsed?.credentialId,
      })
    );
    expect(created?.[2]).not.toEqual(expect.objectContaining({ overwrite: true }));
    expect(parsed?.credentialId).not.toBe('connector-id');
    expect(
      unsecuredSavedObjectsClient.create.mock.calls.some(
        (call: [string, ...unknown[]]) => call[0] === 'action'
      )
    ).toBe(false);
  });

  it('rejects connectors that do not declare inbound events', async () => {
    encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValue({
      ...decryptedInbound,
      attributes: {
        ...decryptedInbound.attributes,
        actionTypeId: '.slack',
      },
    } as never);

    await expect(
      rotateInboundIngress({ context: mockContext, id: 'connector-id' })
    ).rejects.toThrow('This connector does not use inbound ingest credentials.');
    expect(unsecuredSavedObjectsClient.create).not.toHaveBeenCalled();
  });

  it('mints the first ingest credential for a dual connector that has identity', async () => {
    (connectorTypeHasInboundEvents as jest.Mock).mockImplementation(
      (actionTypeId: string) => actionTypeId === '.inboundWebhook' || actionTypeId === '.dual'
    );
    (connectorTypeIsDual as jest.Mock).mockImplementation(
      (actionTypeId: string) => actionTypeId === '.dual'
    );
    encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValue({
      ...decryptedInbound,
      attributes: {
        ...decryptedInbound.attributes,
        actionTypeId: '.dual',
        hasInboundEventIdentity: true,
      },
    } as never);
    unsecuredSavedObjectsClient.get.mockResolvedValue({
      ...decryptedInbound,
      attributes: {
        ...decryptedInbound.attributes,
        actionTypeId: '.dual',
        hasInboundEventIdentity: true,
      },
    } as never);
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

    const result = await rotateInboundIngress({
      context: mockContext,
      id: 'connector-id',
    });

    expect(result.ingestToken).toEqual(expect.any(String));
    expect(unsecuredSavedObjectsClient.create).toHaveBeenCalledWith(
      CONNECTOR_INGRESS_CREDENTIAL_SAVED_OBJECT_TYPE,
      expect.any(Object),
      expect.any(Object)
    );
  });

  it('rotates ingest credentials for dual connectors that already have a credential', async () => {
    (connectorTypeHasInboundEvents as jest.Mock).mockImplementation(
      (actionTypeId: string) => actionTypeId === '.inboundWebhook' || actionTypeId === '.dual'
    );
    (connectorTypeIsDual as jest.Mock).mockImplementation(
      (actionTypeId: string) => actionTypeId === '.dual'
    );
    encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValue({
      ...decryptedInbound,
      attributes: {
        ...decryptedInbound.attributes,
        actionTypeId: '.dual',
        hasInboundEventIdentity: true,
      },
    } as never);
    unsecuredSavedObjectsClient.get.mockResolvedValue({
      ...decryptedInbound,
      attributes: {
        ...decryptedInbound.attributes,
        actionTypeId: '.dual',
        hasInboundEventIdentity: true,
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

    const result = await rotateInboundIngress({
      context: mockContext,
      id: 'connector-id',
    });

    expect(result.ingestToken).toEqual(expect.any(String));
    expect(unsecuredSavedObjectsClient.create).toHaveBeenCalledWith(
      CONNECTOR_INGRESS_CREDENTIAL_SAVED_OBJECT_TYPE,
      expect.any(Object),
      expect.any(Object)
    );
  });

  it('rejects dual connectors that are not enabled', async () => {
    (connectorTypeHasInboundEvents as jest.Mock).mockImplementation(
      (actionTypeId: string) => actionTypeId === '.dual'
    );
    (connectorTypeIsDual as jest.Mock).mockImplementation(
      (actionTypeId: string) => actionTypeId === '.dual'
    );
    encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValue({
      ...decryptedInbound,
      attributes: {
        ...decryptedInbound.attributes,
        actionTypeId: '.dual',
        apiKey: undefined,
      },
    } as never);

    await expect(
      rotateInboundIngress({ context: mockContext, id: 'connector-id' })
    ).rejects.toThrow('Inbound events are not enabled for this connector.');
    expect(
      unsecuredSavedObjectsClient.create.mock.calls.some(
        (call: [string, ...unknown[]]) => call[0] === CONNECTOR_INGRESS_CREDENTIAL_SAVED_OBJECT_TYPE
      )
    ).toBe(false);
  });

  describe('object-level security', () => {
    const acl: StoredAcl = {
      version: [1],
      owner: { type: ['user'], id: ['u_owner'] },
      general: { access: ['use'] },
      entries: [],
    };
    const restrictedInbound: SavedObject<unknown> & { acl: StoredAcl } = {
      ...(decryptedInbound as SavedObject<unknown>),
      acl,
    };
    const securityService = securityServiceMock.createStart();
    const scopedOls = securityServiceMock.createScopedOls();
    const ols = securityServiceMock.createOls();
    const olsContext: ActionsClientContext = {
      ...mockContext,
      securityService,
      spaceId: asSpaceId('inbound-space'),
    };
    const mintedCredentials = () =>
      unsecuredSavedObjectsClient.create.mock.calls.filter(
        (call: [string, ...unknown[]]) => call[0] === CONNECTOR_INGRESS_CREDENTIAL_SAVED_OBJECT_TYPE
      );

    beforeEach(() => {
      ols.asScoped.mockReturnValue(scopedOls);
      securityService.authz.ols = ols;
      encryptedSavedObjectsClient.getDecryptedAsInternalUser.mockResolvedValue(
        restrictedInbound as never
      );
    });

    afterEach(() => {
      securityService.authz.ols = null;
    });

    it('decides edit in the resolved inbound space with the stored ACL, then rotates', async () => {
      scopedOls.authorizeObjectAccess.mockResolvedValue(
        new Map([['connector-id', { status: 'allowed' }]])
      );

      const result = await rotateInboundIngress({ context: olsContext, id: 'connector-id' });

      expect(scopedOls.authorizeObjectAccess).toHaveBeenCalledWith({
        type: 'action',
        spaceId: asSpaceId('inbound-space'),
        operation: 'edit',
        objects: [{ id: 'connector-id', acl, name: 'sales-ingress' }],
      });
      expect(result.ingestToken).toEqual(expect.any(String));
      expect(mintedCredentials()).toHaveLength(1);
    });

    it('mints nothing when the caller cannot edit the connector', async () => {
      scopedOls.authorizeObjectAccess.mockResolvedValue(
        new Map([['connector-id', { status: 'forbidden', operation: 'edit' }]])
      );

      await expect(
        rotateInboundIngress({ context: olsContext, id: 'connector-id' })
      ).rejects.toMatchObject({ output: { statusCode: 403 } });

      expect(mintedCredentials()).toHaveLength(0);
    });

    it('reports a hidden connector as missing and mints nothing', async () => {
      scopedOls.authorizeObjectAccess.mockResolvedValue(
        new Map([['connector-id', { status: 'not_found' }]])
      );

      await expect(
        rotateInboundIngress({ context: olsContext, id: 'connector-id' })
      ).rejects.toMatchObject({ output: { statusCode: 404 } });

      expect(mintedCredentials()).toHaveLength(0);
    });

    it('makes no OLS call while object-level security is disabled', async () => {
      securityService.authz.ols = null;

      const result = await rotateInboundIngress({ context: olsContext, id: 'connector-id' });

      expect(ols.asScoped).not.toHaveBeenCalled();
      expect(result.ingestToken).toEqual(expect.any(String));
    });
  });
});
