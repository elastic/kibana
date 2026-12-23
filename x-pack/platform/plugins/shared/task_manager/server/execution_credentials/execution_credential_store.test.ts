/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { SavedObjectsErrorHelpers, SPACES_EXTENSION_ID } from '@kbn/core/server';
import {
  coreMock,
  httpServerMock,
  loggingSystemMock,
  savedObjectsClientMock,
} from '@kbn/core/server/mocks';
import { isExternalUiamCredential } from '@kbn/core-security-server';
import { asSpaceId } from '@kbn/core-spaces-common';
import type { EncryptedSavedObjectsClient } from '@kbn/encrypted-saved-objects-shared';
import type { ApiKeySOFields, ApiKeyStrategy, InvalidationTarget } from '../api_key_strategy';
import { EsAndUiamApiKeyStrategy } from '../api_key_strategy';
import { ApiKeyType } from '../config';
import { EXECUTION_CREDENTIAL_SO_NAME, INVALIDATE_API_KEY_SO_NAME } from '../saved_objects';
import type { ExecutionCredentialAttributes } from '../saved_objects/schemas/execution_credential';
import { ExecutionCredentialError } from './errors';
import { ExecutionCredentialStore } from './execution_credential_store';

const OWNER_TYPE = 'workflow:owner-identity';
const CREDENTIAL_ID = 'workflow:uid-1:owner-identity:act-1';
const BASE_PARAMS = {
  workflowUid: 'uid-1',
  activationId: 'act-1',
  spaceId: 'team-a',
  owner: { profile_uid: 'u_alice', username: 'alice', realm: 'native' },
} as const;

const createRequest = (spaceId = 'team-a'): KibanaRequest =>
  httpServerMock.createKibanaRequest({ spaceId });

const createBulkCreateSuccessResponse = (
  objects: Array<{ type: string; attributes: unknown }>
) => ({
  saved_objects: objects.map((obj, index) => ({
    id: `inv-${index + 1}`,
    type: obj.type,
    attributes: obj.attributes,
    references: [],
  })),
});

const setupStore = ({
  registeredOwners = new Set([OWNER_TYPE]),
  canEncrypt = true,
  registerEsoClient = true,
  isEncryptionError,
  enrichFakeRequest = jest.fn(),
  apiKeyStrategy: customApiKeyStrategy,
}: {
  registeredOwners?: Set<string>;
  canEncrypt?: boolean;
  registerEsoClient?: boolean;
  isEncryptionError?: (error: Error) => boolean;
  enrichFakeRequest?: jest.Mock;
  apiKeyStrategy?: ApiKeyStrategy;
} = {}) => {
  const coreStart = coreMock.createStart();
  const credentialSoClient = savedObjectsClientMock.create();
  const invalidationSoClient = savedObjectsClientMock.create();
  invalidationSoClient.bulkCreate.mockImplementation(async (objects) =>
    createBulkCreateSuccessResponse(objects)
  );
  coreStart.savedObjects.getUnsafeInternalClient.mockImplementation((opts) => {
    if (opts?.includedHiddenTypes?.includes(EXECUTION_CREDENTIAL_SO_NAME)) {
      return credentialSoClient;
    }
    if (opts?.includedHiddenTypes?.includes(INVALIDATE_API_KEY_SO_NAME)) {
      return invalidationSoClient;
    }
    return savedObjectsClientMock.create();
  });

  const apiKeyStrategy: jest.Mocked<ApiKeyStrategy> = {
    shouldGrantUiam: true,
    typeToUse: 'es' as ApiKeyStrategy['typeToUse'],
    grantApiKeys: jest.fn(),
    getApiKeyForFakeRequest: jest.fn(),
    getApiKeyIdsForInvalidation: jest.fn().mockReturnValue([]),
    markForInvalidation: jest.fn().mockResolvedValue(undefined),
  };

  const logger = loggingSystemMock.createLogger();
  const store = new ExecutionCredentialStore({
    savedObjectsService: coreStart.savedObjects,
    security: coreStart.security,
    apiKeyStrategy: customApiKeyStrategy ?? apiKeyStrategy,
    logger,
    registeredOwners,
    canEncryptSavedObjects: () => canEncrypt,
    enrichFakeRequest,
  });

  const esoClient: jest.Mocked<EncryptedSavedObjectsClient> = {
    getDecryptedAsInternalUser: jest.fn(),
    createPointInTimeFinderDecryptedAsInternalUser: jest.fn(),
  };
  if (registerEsoClient) {
    store.registerEncryptedSavedObjectsClient(esoClient, isEncryptionError);
  }

  return {
    store,
    coreStart,
    credentialSoClient,
    invalidationSoClient,
    esoClient,
    apiKeyStrategy,
    enrichFakeRequest,
    logger,
  };
};

describe('ExecutionCredentialStore', () => {
  describe('create', () => {
    it('grants ES and UIAM keys and stores an ExecutionCredential-aligned saved object', async () => {
      const { store, coreStart, credentialSoClient, apiKeyStrategy } = setupStore();
      const request = createRequest('team-a');

      apiKeyStrategy.grantApiKeys.mockResolvedValue(
        new Map<string, ApiKeySOFields>([
          [
            CREDENTIAL_ID,
            {
              apiKey: 'ZXMtaWQ6ZXMtc2VjcmV0',
              uiamApiKey: 'essu_uiam_secret',
              userScope: {
                apiKeyId: 'es-id',
                uiamApiKeyId: 'uiam-id',
                spaceId: asSpaceId('team-a'),
                apiKeyCreatedByUser: false,
                userProfileId: 'u_alice',
                userName: 'alice',
              },
            },
          ],
        ])
      );

      await store.create(
        CREDENTIAL_ID,
        { ownerType: OWNER_TYPE, params: BASE_PARAMS },
        { request, cloneApiKey: true }
      );

      expect(coreStart.savedObjects.getUnsafeInternalClient).toHaveBeenCalledWith({
        includedHiddenTypes: [EXECUTION_CREDENTIAL_SO_NAME],
        excludedExtensions: [SPACES_EXTENSION_ID],
      });
      expect(credentialSoClient.create).toHaveBeenCalledWith(
        EXECUTION_CREDENTIAL_SO_NAME,
        {
          credentialType: 'api_keys',
          ownerType: OWNER_TYPE,
          spaceId: 'team-a',
          params: BASE_PARAMS,
          apiKeys: {
            createdByUser: false,
            esKeyId: 'es-id',
            uiamKeyId: 'uiam-id',
            userProfileId: 'u_alice',
            userName: 'alice',
          },
          secrets: {
            es: { id: 'es-id', encoded: 'ZXMtaWQ6ZXMtc2VjcmV0' },
            uiam: { id: 'uiam-id', secret: 'essu_uiam_secret', external: false },
          },
        },
        { id: CREDENTIAL_ID, overwrite: false }
      );
    });

    it('omits esKeyId and secrets.es for UIAM-only credentials', async () => {
      const { store, credentialSoClient, apiKeyStrategy } = setupStore();
      apiKeyStrategy.grantApiKeys.mockResolvedValue(
        new Map<string, ApiKeySOFields>([
          [
            CREDENTIAL_ID,
            {
              uiamApiKey: 'essu_only_secret',
              userScope: {
                // UIAM-only tasks mirror uiamApiKeyId onto apiKeyId
                apiKeyId: 'uiam-only-id',
                uiamApiKeyId: 'uiam-only-id',
                spaceId: asSpaceId('team-a'),
                apiKeyCreatedByUser: false,
                userProfileId: 'u_alice',
                userName: 'alice',
              },
            },
          ],
        ])
      );

      await store.create(
        CREDENTIAL_ID,
        { ownerType: OWNER_TYPE, params: BASE_PARAMS },
        { request: createRequest('team-a'), cloneApiKey: true }
      );

      const stored = credentialSoClient.create.mock.calls[0][1] as ExecutionCredentialAttributes;
      expect(stored.apiKeys?.esKeyId).toBeUndefined();
      expect(stored.apiKeys?.uiamKeyId).toBe('uiam-only-id');
      expect(stored.secrets?.es).toBeUndefined();
      expect(stored.secrets?.uiam).toEqual({
        id: 'uiam-only-id',
        secret: 'essu_only_secret',
        external: false,
      });
    });

    it('persists external user-created UIAM credentials without key ids', async () => {
      const { store, credentialSoClient, apiKeyStrategy } = setupStore();
      apiKeyStrategy.grantApiKeys.mockResolvedValue(
        new Map<string, ApiKeySOFields>([
          [
            CREDENTIAL_ID,
            {
              uiamApiKey: 'essu_user_cloud_key',
              userScope: {
                apiKeyId: '',
                spaceId: asSpaceId('team-a'),
                apiKeyCreatedByUser: true,
                uiamApiKeyExternal: true,
                userProfileId: 'u_alice',
                userName: 'alice',
              },
            },
          ],
        ])
      );

      await store.create(
        CREDENTIAL_ID,
        { ownerType: OWNER_TYPE, params: BASE_PARAMS },
        { request: createRequest('team-a') }
      );

      const stored = credentialSoClient.create.mock.calls[0][1] as ExecutionCredentialAttributes;
      expect(stored.apiKeys).toEqual({
        createdByUser: true,
        uiamExternal: true,
        userProfileId: 'u_alice',
        userName: 'alice',
      });
      expect(stored.secrets).toEqual({
        uiam: { secret: 'essu_user_cloud_key', external: true },
      });
    });

    it('rolls back newly created API keys if saved object creation fails and logs if rollback fails', async () => {
      const { store, credentialSoClient, invalidationSoClient, apiKeyStrategy, logger } =
        setupStore();
      const createdTarget: InvalidationTarget = { apiKeyId: 'es-new' };
      apiKeyStrategy.grantApiKeys.mockImplementation(async (_tasks, _req, _sec, opts) => {
        opts?.onApiKeyCreated?.(createdTarget);
        return new Map([
          [
            CREDENTIAL_ID,
            {
              apiKey: 'ZXMtbmV3OnNlY3JldA==',
              userScope: {
                apiKeyId: 'es-new',
                spaceId: asSpaceId('team-a'),
                apiKeyCreatedByUser: false,
              },
            },
          ],
        ]);
      });
      credentialSoClient.create.mockRejectedValue(
        SavedObjectsErrorHelpers.createConflictError(EXECUTION_CREDENTIAL_SO_NAME, CREDENTIAL_ID)
      );

      await expect(
        store.create(
          CREDENTIAL_ID,
          { ownerType: OWNER_TYPE, params: BASE_PARAMS },
          { request: createRequest('team-a'), cloneApiKey: true }
        )
      ).rejects.toThrow(/conflict/i);

      expect(invalidationSoClient.bulkCreate).toHaveBeenCalledWith([
        {
          type: INVALIDATE_API_KEY_SO_NAME,
          attributes: expect.objectContaining({ apiKeyId: 'es-new' }),
        },
      ]);
      expect(logger.error).not.toHaveBeenCalled();

      // When rollback itself fails (per-item error), log explicitly without masking the original error
      invalidationSoClient.bulkCreate.mockResolvedValueOnce({
        saved_objects: [
          {
            id: 'inv-1',
            type: INVALIDATE_API_KEY_SO_NAME,
            attributes: {},
            references: [],
            error: { statusCode: 429, error: 'Too Many Requests', message: 'rejected' },
          },
        ],
      });

      await expect(
        store.create(
          CREDENTIAL_ID,
          { ownerType: OWNER_TYPE, params: BASE_PARAMS },
          { request: createRequest('team-a'), cloneApiKey: true }
        )
      ).rejects.toThrow(/conflict/i);

      expect(logger.error).toHaveBeenCalledWith(
        expect.stringMatching(new RegExp(`es-new.*${CREDENTIAL_ID}`))
      );
    });

    it('rejects unregistered owner types and missing encryption key without granting keys', async () => {
      const { store, apiKeyStrategy } = setupStore({ registeredOwners: new Set() });
      await expect(
        store.create(
          CREDENTIAL_ID,
          { ownerType: OWNER_TYPE, params: BASE_PARAMS },
          { request: createRequest() }
        )
      ).rejects.toThrow(ExecutionCredentialError);
      expect(apiKeyStrategy.grantApiKeys).not.toHaveBeenCalled();

      const { store: unencryptedStore, apiKeyStrategy: unencryptedStrategy } = setupStore({
        canEncrypt: false,
      });
      await expect(
        unencryptedStore.create(
          CREDENTIAL_ID,
          { ownerType: OWNER_TYPE, params: BASE_PARAMS },
          { request: createRequest() }
        )
      ).rejects.toThrow(/Encrypted Saved Objects/);
      expect(unencryptedStrategy.grantApiKeys).not.toHaveBeenCalled();
    });
  });

  describe('replace', () => {
    const existingAttributes: ExecutionCredentialAttributes = {
      credentialType: 'api_keys',
      ownerType: OWNER_TYPE,
      spaceId: 'team-a',
      params: { ...BASE_PARAMS },
      apiKeys: {
        createdByUser: false,
        esKeyId: 'old-es-id',
        uiamKeyId: 'old-uiam-id',
        userProfileId: 'u_alice',
        userName: 'alice',
      },
      secrets: {
        es: { id: 'old-es-id', encoded: 'b2xkLWVzOnNlY3JldA==' },
        uiam: { id: 'old-uiam-id', secret: 'essu_old_uiam', external: false },
      },
    };

    it('queues previous keys before granting replacement keys and updating with mergeAttributes: false', async () => {
      const { store, esoClient, credentialSoClient, invalidationSoClient, apiKeyStrategy } =
        setupStore();
      const callOrder: string[] = [];
      invalidationSoClient.bulkCreate.mockImplementation(async (objects) => {
        callOrder.push('queueInvalidation');
        return createBulkCreateSuccessResponse(objects);
      });
      credentialSoClient.update.mockImplementation(async () => {
        callOrder.push('updateCredential');
        return {} as never;
      });
      esoClient.getDecryptedAsInternalUser.mockResolvedValue({
        id: CREDENTIAL_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        version: 'v1',
        attributes: existingAttributes,
        references: [],
      });
      apiKeyStrategy.grantApiKeys.mockImplementation(async () => {
        callOrder.push('grantKeys');
        return new Map<string, ApiKeySOFields>([
          [
            CREDENTIAL_ID,
            {
              uiamApiKey: 'essu_new_uiam',
              userScope: {
                apiKeyId: 'new-uiam-id',
                uiamApiKeyId: 'new-uiam-id',
                spaceId: asSpaceId('team-a'),
                apiKeyCreatedByUser: false,
                userProfileId: 'u_alice',
                userName: 'alice',
              },
            },
          ],
        ]);
      });

      await store.replace(
        CREDENTIAL_ID,
        { ownerType: OWNER_TYPE, params: BASE_PARAMS },
        { request: createRequest('team-a'), cloneApiKey: true }
      );

      expect(callOrder).toEqual(['queueInvalidation', 'grantKeys', 'updateCredential']);
      expect(credentialSoClient.update).toHaveBeenCalledWith(
        EXECUTION_CREDENTIAL_SO_NAME,
        CREDENTIAL_ID,
        {
          credentialType: 'api_keys',
          ownerType: OWNER_TYPE,
          spaceId: 'team-a',
          params: BASE_PARAMS,
          apiKeys: {
            createdByUser: false,
            uiamKeyId: 'new-uiam-id',
            userProfileId: 'u_alice',
            userName: 'alice',
          },
          secrets: {
            uiam: { id: 'new-uiam-id', secret: 'essu_new_uiam', external: false },
          },
        },
        { version: 'v1', mergeAttributes: false }
      );

      expect(invalidationSoClient.bulkCreate).toHaveBeenCalledWith([
        {
          type: INVALIDATE_API_KEY_SO_NAME,
          attributes: expect.objectContaining({ apiKeyId: 'old-es-id' }),
        },
        {
          type: INVALIDATE_API_KEY_SO_NAME,
          attributes: expect.objectContaining({
            apiKeyId: 'old-uiam-id',
            uiamApiKey: 'essu_old_uiam',
          }),
        },
      ]);
    });

    it('preserves the complete stored binding when rotating with a subset of expected params', async () => {
      const { store, esoClient, credentialSoClient, apiKeyStrategy } = setupStore();
      esoClient.getDecryptedAsInternalUser.mockResolvedValue({
        id: CREDENTIAL_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        version: 'v1',
        attributes: existingAttributes,
        references: [],
      });
      apiKeyStrategy.grantApiKeys.mockResolvedValue(
        new Map<string, ApiKeySOFields>([
          [
            CREDENTIAL_ID,
            {
              apiKey: 'bmV3LWVzOnNlY3JldA==',
              userScope: {
                apiKeyId: 'new-es-id',
                spaceId: asSpaceId('team-a'),
                apiKeyCreatedByUser: false,
              },
            },
          ],
        ])
      );

      await store.replace(
        CREDENTIAL_ID,
        { ownerType: OWNER_TYPE, params: { workflowUid: 'uid-1' } },
        { request: createRequest('team-a'), cloneApiKey: true }
      );

      expect(credentialSoClient.update).toHaveBeenCalledWith(
        EXECUTION_CREDENTIAL_SO_NAME,
        CREDENTIAL_ID,
        expect.objectContaining({
          ownerType: OWNER_TYPE,
          params: BASE_PARAMS,
        }),
        { version: 'v1', mergeAttributes: false }
      );
    });

    it('aborts replace before granting replacement keys if invalidation queue throws, returns partial errors, or omits results', async () => {
      const runWithInvalidationMock = async (
        setupInvalidation: (
          bulkCreate: ReturnType<typeof savedObjectsClientMock.create>['bulkCreate']
        ) => void
      ) => {
        const { store, esoClient, credentialSoClient, invalidationSoClient, apiKeyStrategy } =
          setupStore();
        esoClient.getDecryptedAsInternalUser.mockResolvedValue({
          id: CREDENTIAL_ID,
          type: EXECUTION_CREDENTIAL_SO_NAME,
          version: 'v1',
          attributes: existingAttributes,
          references: [],
        });
        setupInvalidation(invalidationSoClient.bulkCreate);

        await expect(
          store.replace(
            CREDENTIAL_ID,
            { ownerType: OWNER_TYPE, params: BASE_PARAMS },
            { request: createRequest('team-a'), cloneApiKey: true }
          )
        ).rejects.toThrow();

        expect(apiKeyStrategy.grantApiKeys).not.toHaveBeenCalled();
        expect(credentialSoClient.update).not.toHaveBeenCalled();
      };

      await runWithInvalidationMock((mock) => {
        mock.mockRejectedValue(new Error('ES unavailable'));
      });
      await runWithInvalidationMock((mock) => {
        mock.mockResolvedValue({
          saved_objects: [
            {
              id: 'inv-1',
              type: INVALIDATE_API_KEY_SO_NAME,
              attributes: {},
              references: [],
            },
            {
              id: 'inv-2',
              type: INVALIDATE_API_KEY_SO_NAME,
              attributes: {},
              references: [],
              error: { statusCode: 429, error: 'Too Many Requests', message: 'rejected' },
            },
          ],
        });
      });
      await runWithInvalidationMock((mock) => {
        mock.mockResolvedValue({ saved_objects: [] });
      });
    });

    it('cleans up pre-queued markers when grantKeys fails before update is attempted', async () => {
      const { store, esoClient, credentialSoClient, invalidationSoClient, apiKeyStrategy } =
        setupStore();
      esoClient.getDecryptedAsInternalUser.mockResolvedValue({
        id: CREDENTIAL_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        version: 'v1',
        attributes: existingAttributes,
        references: [],
      });
      apiKeyStrategy.grantApiKeys.mockRejectedValue(new Error('grant failed'));

      await expect(
        store.replace(
          CREDENTIAL_ID,
          { ownerType: OWNER_TYPE, params: BASE_PARAMS },
          { request: createRequest('team-a'), cloneApiKey: true }
        )
      ).rejects.toThrow('grant failed');

      expect(credentialSoClient.update).not.toHaveBeenCalled();
      expect(invalidationSoClient.delete).toHaveBeenCalledWith(INVALIDATE_API_KEY_SO_NAME, 'inv-1');
      expect(invalidationSoClient.delete).toHaveBeenCalledWith(INVALIDATE_API_KEY_SO_NAME, 'inv-2');
    });

    it('rejects spaceId mismatch without granting keys', async () => {
      const { store, esoClient, apiKeyStrategy } = setupStore();
      esoClient.getDecryptedAsInternalUser.mockResolvedValue({
        id: CREDENTIAL_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        version: 'v1',
        attributes: existingAttributes,
        references: [],
      });

      await expect(
        store.replace(
          CREDENTIAL_ID,
          { ownerType: OWNER_TYPE, params: BASE_PARAMS },
          { request: createRequest('other-space'), cloneApiKey: true }
        )
      ).rejects.toThrow(ExecutionCredentialError);

      expect(apiKeyStrategy.grantApiKeys).not.toHaveBeenCalled();
    });

    it('rolls back newly granted keys on version conflict via strict invalidation queue', async () => {
      const { store, esoClient, credentialSoClient, invalidationSoClient, apiKeyStrategy } =
        setupStore();
      esoClient.getDecryptedAsInternalUser.mockResolvedValue({
        id: CREDENTIAL_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        version: 'v1',
        attributes: existingAttributes,
        references: [],
      });
      const newTarget: InvalidationTarget = { apiKeyId: 'new-es-id' };
      apiKeyStrategy.grantApiKeys.mockImplementation(async (_tasks, _req, _sec, opts) => {
        opts?.onApiKeyCreated?.(newTarget);
        return new Map([
          [
            CREDENTIAL_ID,
            {
              apiKey: 'bmV3LWVzOnNlY3JldA==',
              userScope: {
                apiKeyId: 'new-es-id',
                spaceId: asSpaceId('team-a'),
                apiKeyCreatedByUser: false,
              },
            },
          ],
        ]);
      });
      credentialSoClient.update.mockRejectedValue(
        SavedObjectsErrorHelpers.createConflictError(EXECUTION_CREDENTIAL_SO_NAME, CREDENTIAL_ID)
      );

      await expect(
        store.replace(
          CREDENTIAL_ID,
          { ownerType: OWNER_TYPE, params: BASE_PARAMS },
          { request: createRequest('team-a'), cloneApiKey: true }
        )
      ).rejects.toThrow(/conflict/i);

      expect(invalidationSoClient.bulkCreate).toHaveBeenCalledTimes(2);
      expect(invalidationSoClient.bulkCreate).toHaveBeenLastCalledWith([
        {
          type: INVALIDATE_API_KEY_SO_NAME,
          attributes: expect.objectContaining({ apiKeyId: 'new-es-id' }),
        },
      ]);
    });

    it('allows replacing an undecryptable credential, queues ES key, and logs an error for undecryptable UIAM key', async () => {
      const encryptionErr = new Error('decryption failed');
      const { store, esoClient, credentialSoClient, invalidationSoClient, apiKeyStrategy, logger } =
        setupStore({ isEncryptionError: (err) => err === encryptionErr });
      esoClient.getDecryptedAsInternalUser.mockRejectedValue(encryptionErr);
      credentialSoClient.get.mockResolvedValue({
        id: CREDENTIAL_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        version: 'v2',
        attributes: {
          ...existingAttributes,
          secrets: undefined,
        },
        references: [],
      });
      apiKeyStrategy.grantApiKeys.mockResolvedValue(
        new Map([
          [
            CREDENTIAL_ID,
            {
              apiKey: 'cmVwYWlyZWQ6c2VjcmV0',
              userScope: {
                apiKeyId: 'repaired-id',
                spaceId: asSpaceId('team-a'),
                apiKeyCreatedByUser: false,
              },
            },
          ],
        ])
      );

      await store.replace(
        CREDENTIAL_ID,
        { ownerType: OWNER_TYPE, params: BASE_PARAMS },
        { request: createRequest('team-a'), cloneApiKey: true }
      );

      expect(credentialSoClient.update).toHaveBeenCalledWith(
        EXECUTION_CREDENTIAL_SO_NAME,
        CREDENTIAL_ID,
        expect.objectContaining({
          apiKeys: expect.objectContaining({ esKeyId: 'repaired-id' }),
        }),
        { version: 'v2', mergeAttributes: false }
      );
      expect(invalidationSoClient.bulkCreate).toHaveBeenCalledWith([
        {
          type: INVALIDATE_API_KEY_SO_NAME,
          attributes: expect.objectContaining({ apiKeyId: 'old-es-id' }),
        },
      ]);
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringMatching(new RegExp(`old-uiam-id.*${CREDENTIAL_ID}`))
      );
      expect(logger.error).not.toHaveBeenCalledWith(expect.stringContaining('essu_'));
    });
  });

  describe('removeIfExists', () => {
    it('is a no-op when the credential does not exist', async () => {
      const { store, esoClient, credentialSoClient, invalidationSoClient } = setupStore();
      esoClient.getDecryptedAsInternalUser.mockRejectedValue(
        SavedObjectsErrorHelpers.createGenericNotFoundError(
          EXECUTION_CREDENTIAL_SO_NAME,
          CREDENTIAL_ID
        )
      );

      await expect(
        store.removeIfExists(CREDENTIAL_ID, { ownerType: OWNER_TYPE })
      ).resolves.toBeUndefined();
      expect(credentialSoClient.delete).not.toHaveBeenCalled();
      expect(invalidationSoClient.bulkCreate).not.toHaveBeenCalled();
    });

    it('refuses to delete a credential belonging to a different ownerType', async () => {
      const { store, esoClient, credentialSoClient } = setupStore();
      esoClient.getDecryptedAsInternalUser.mockResolvedValue({
        id: CREDENTIAL_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        version: 'v1',
        attributes: {
          credentialType: 'api_keys',
          ownerType: 'other:owner',
          spaceId: 'team-a',
          params: BASE_PARAMS,
        },
        references: [],
      });

      await expect(store.removeIfExists(CREDENTIAL_ID, { ownerType: OWNER_TYPE })).rejects.toThrow(
        ExecutionCredentialError
      );
      expect(credentialSoClient.delete).not.toHaveBeenCalled();
    });

    it('queues Kibana-owned keys before deleting the saved object with optimistic version check', async () => {
      const { store, esoClient, credentialSoClient, invalidationSoClient } = setupStore();
      const callOrder: string[] = [];
      invalidationSoClient.bulkCreate.mockImplementation(async (objects) => {
        callOrder.push('queueInvalidation');
        return createBulkCreateSuccessResponse(objects);
      });
      credentialSoClient.delete.mockImplementation(async () => {
        callOrder.push('deleteCredential');
        return {};
      });
      esoClient.getDecryptedAsInternalUser.mockResolvedValue({
        id: CREDENTIAL_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        version: 'v3',
        attributes: {
          credentialType: 'api_keys',
          ownerType: OWNER_TYPE,
          spaceId: 'team-a',
          params: BASE_PARAMS,
          apiKeys: {
            createdByUser: false,
            esKeyId: 'es-1',
            uiamKeyId: 'uiam-1',
          },
          secrets: {
            es: { id: 'es-1', encoded: 'ZXMtMTpzZWNyZXQ=' },
            uiam: { id: 'uiam-1', secret: 'essu_secret_1', external: false },
          },
        },
        references: [],
      });

      await store.removeIfExists(CREDENTIAL_ID, { ownerType: OWNER_TYPE });

      expect(callOrder).toEqual(['queueInvalidation', 'deleteCredential']);
      expect(invalidationSoClient.bulkCreate).toHaveBeenCalledWith([
        {
          type: INVALIDATE_API_KEY_SO_NAME,
          attributes: expect.objectContaining({ apiKeyId: 'es-1' }),
        },
        {
          type: INVALIDATE_API_KEY_SO_NAME,
          attributes: expect.objectContaining({
            apiKeyId: 'uiam-1',
            uiamApiKey: 'essu_secret_1',
          }),
        },
      ]);
      expect(credentialSoClient.delete).toHaveBeenCalledWith(
        EXECUTION_CREDENTIAL_SO_NAME,
        CREDENTIAL_ID,
        { version: 'v3' }
      );
    });

    it('propagates version conflict when a concurrent replace updates the credential before delete', async () => {
      const { store, esoClient, credentialSoClient, invalidationSoClient, apiKeyStrategy } =
        setupStore();
      let storedVersion = 'v1';
      let storedAttributes: ExecutionCredentialAttributes = {
        credentialType: 'api_keys',
        ownerType: OWNER_TYPE,
        spaceId: 'team-a',
        params: { ...BASE_PARAMS },
        apiKeys: {
          createdByUser: false,
          esKeyId: 'es-v1',
        },
        secrets: {
          es: { id: 'es-v1', encoded: 'ZXMtdjE6c2VjcmV0' },
        },
      };

      esoClient.getDecryptedAsInternalUser.mockImplementation(async () => ({
        id: CREDENTIAL_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        version: storedVersion,
        attributes: storedAttributes,
        references: [],
      }));

      let releaseDelete!: () => void;
      const deleteGate = new Promise<void>((resolve) => {
        releaseDelete = resolve;
      });
      let enteredRemoveQueue!: () => void;
      const removeQueued = new Promise<void>((resolve) => {
        enteredRemoveQueue = resolve;
      });

      let bulkCreateCalls = 0;
      invalidationSoClient.bulkCreate.mockImplementation(async (objects) => {
        bulkCreateCalls += 1;
        if (bulkCreateCalls === 1) {
          enteredRemoveQueue();
          await deleteGate;
        }
        return createBulkCreateSuccessResponse(objects);
      });

      apiKeyStrategy.grantApiKeys.mockResolvedValue(
        new Map<string, ApiKeySOFields>([
          [
            CREDENTIAL_ID,
            {
              apiKey: 'ZXMtdjI6c2VjcmV0',
              userScope: {
                apiKeyId: 'es-v2',
                spaceId: asSpaceId('team-a'),
                apiKeyCreatedByUser: false,
              },
            },
          ],
        ])
      );

      credentialSoClient.update.mockImplementation(async (_type, _id, attributes, opts) => {
        if (opts?.version !== storedVersion) {
          throw SavedObjectsErrorHelpers.createConflictError(
            EXECUTION_CREDENTIAL_SO_NAME,
            CREDENTIAL_ID
          );
        }
        storedVersion = 'v2';
        storedAttributes = attributes as ExecutionCredentialAttributes;
        return {} as never;
      });

      credentialSoClient.delete.mockImplementation(async (_type, _id, opts) => {
        if (opts?.version !== storedVersion) {
          throw SavedObjectsErrorHelpers.createConflictError(
            EXECUTION_CREDENTIAL_SO_NAME,
            CREDENTIAL_ID
          );
        }
        return {};
      });

      // Start removeIfExists on v1; pause after it queues v1 for invalidation
      const removePromise = store.removeIfExists(CREDENTIAL_ID, { ownerType: OWNER_TYPE });
      await removeQueued;

      // Concurrent replace reads v1 and advances the stored document to v2
      await store.replace(
        CREDENTIAL_ID,
        { ownerType: OWNER_TYPE, params: BASE_PARAMS },
        { request: createRequest('team-a'), cloneApiKey: true }
      );
      expect(storedVersion).toBe('v2');

      // Resume removeIfExists: its version-checked delete must fail with conflict, leaving v2 intact
      releaseDelete();
      await expect(removePromise).rejects.toThrow(/conflict/i);
      expect(storedVersion).toBe('v2');
      expect(storedAttributes.apiKeys?.esKeyId).toBe('es-v2');
    });

    it('aborts removeIfExists without deleting if invalidation queue throws or returns partial errors', async () => {
      const runWithInvalidationMock = async (
        setupInvalidation: (
          bulkCreate: ReturnType<typeof savedObjectsClientMock.create>['bulkCreate']
        ) => void
      ) => {
        const { store, esoClient, credentialSoClient, invalidationSoClient } = setupStore();
        esoClient.getDecryptedAsInternalUser.mockResolvedValue({
          id: CREDENTIAL_ID,
          type: EXECUTION_CREDENTIAL_SO_NAME,
          version: 'v1',
          attributes: {
            credentialType: 'api_keys',
            ownerType: OWNER_TYPE,
            spaceId: 'team-a',
            params: BASE_PARAMS,
            apiKeys: {
              createdByUser: false,
              esKeyId: 'es-1',
            },
            secrets: {
              es: { id: 'es-1', encoded: 'ZXMtMTpzZWNyZXQ=' },
            },
          },
          references: [],
        });
        setupInvalidation(invalidationSoClient.bulkCreate);

        await expect(
          store.removeIfExists(CREDENTIAL_ID, { ownerType: OWNER_TYPE })
        ).rejects.toThrow();

        expect(credentialSoClient.delete).not.toHaveBeenCalled();
      };

      await runWithInvalidationMock((mock) => {
        mock.mockRejectedValue(new Error('ES unavailable'));
      });
      await runWithInvalidationMock((mock) => {
        mock.mockResolvedValue({
          saved_objects: [
            {
              id: 'inv-1',
              type: INVALIDATE_API_KEY_SO_NAME,
              attributes: {},
              references: [],
              error: { statusCode: 503, error: 'Service Unavailable', message: 'failed' },
            },
          ],
        });
      });
      await runWithInvalidationMock((mock) => {
        mock.mockResolvedValue({ saved_objects: [] });
      });
    });

    it('logs an error for an undecryptable UIAM key on removal while still queueing ES key and deleting', async () => {
      const encryptionErr = new Error('decryption failed');
      const { store, esoClient, credentialSoClient, invalidationSoClient, logger } = setupStore({
        isEncryptionError: (err) => err === encryptionErr,
      });
      esoClient.getDecryptedAsInternalUser.mockRejectedValue(encryptionErr);
      credentialSoClient.get.mockResolvedValue({
        id: CREDENTIAL_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        version: 'v4',
        attributes: {
          credentialType: 'api_keys',
          ownerType: OWNER_TYPE,
          spaceId: 'team-a',
          params: BASE_PARAMS,
          apiKeys: {
            createdByUser: false,
            esKeyId: 'es-corrupt',
            uiamKeyId: 'uiam-corrupt',
          },
        },
        references: [],
      });

      await store.removeIfExists(CREDENTIAL_ID, { ownerType: OWNER_TYPE });

      expect(invalidationSoClient.bulkCreate).toHaveBeenCalledWith([
        {
          type: INVALIDATE_API_KEY_SO_NAME,
          attributes: expect.objectContaining({ apiKeyId: 'es-corrupt' }),
        },
      ]);
      expect(credentialSoClient.delete).toHaveBeenCalledWith(
        EXECUTION_CREDENTIAL_SO_NAME,
        CREDENTIAL_ID,
        { version: 'v4' }
      );
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringMatching(new RegExp(`uiam-corrupt.*${CREDENTIAL_ID}`))
      );
    });

    it('never invalidates user-created API keys on removal', async () => {
      const { store, esoClient, credentialSoClient, invalidationSoClient } = setupStore();
      esoClient.getDecryptedAsInternalUser.mockResolvedValue({
        id: CREDENTIAL_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        version: 'v1',
        attributes: {
          credentialType: 'api_keys',
          ownerType: OWNER_TYPE,
          spaceId: 'team-a',
          params: BASE_PARAMS,
          apiKeys: {
            createdByUser: true,
            esKeyId: 'user-es-key',
          },
          secrets: {
            es: { id: 'user-es-key', encoded: 'dXNlci1rZXk6c2VjcmV0' },
          },
        },
        references: [],
      });

      await store.removeIfExists(CREDENTIAL_ID, { ownerType: OWNER_TYPE });

      expect(credentialSoClient.delete).toHaveBeenCalledWith(
        EXECUTION_CREDENTIAL_SO_NAME,
        CREDENTIAL_ID,
        { version: 'v1' }
      );
      expect(invalidationSoClient.bulkCreate).not.toHaveBeenCalled();
    });
  });

  describe('getFakeRequest', () => {
    const storedAttributes: ExecutionCredentialAttributes = {
      credentialType: 'api_keys',
      ownerType: OWNER_TYPE,
      spaceId: 'team-a',
      params: { ...BASE_PARAMS },
      apiKeys: {
        createdByUser: false,
        esKeyId: 'es-id',
        uiamKeyId: 'uiam-id',
        userProfileId: 'u_alice',
        userName: 'alice',
      },
      secrets: {
        es: { id: 'es-id', encoded: 'ZXMtaWQ6ZXMtc2VjcmV0' },
        uiam: { id: 'uiam-id', secret: 'essu_uiam_secret', external: false },
      },
    };

    it('returns an enriched fake request without emitting task-run telemetry', async () => {
      const { store, esoClient, apiKeyStrategy, enrichFakeRequest } = setupStore();
      esoClient.getDecryptedAsInternalUser.mockResolvedValue({
        id: CREDENTIAL_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        attributes: storedAttributes,
        references: [],
      });
      apiKeyStrategy.getApiKeyForFakeRequest.mockReturnValue('ZXMtaWQ6ZXMtc2VjcmV0');

      const request = await store.getFakeRequest(CREDENTIAL_ID, {
        ownerType: OWNER_TYPE,
        params: BASE_PARAMS,
      });

      expect(esoClient.getDecryptedAsInternalUser).toHaveBeenCalledWith(
        EXECUTION_CREDENTIAL_SO_NAME,
        CREDENTIAL_ID
      );
      expect(apiKeyStrategy.getApiKeyForFakeRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          id: CREDENTIAL_ID,
          taskType: OWNER_TYPE,
          apiKey: 'ZXMtaWQ6ZXMtc2VjcmV0',
          uiamApiKey: 'essu_uiam_secret',
        }),
        { recordTelemetry: false }
      );
      expect(request.headers.authorization).toBe('ApiKey ZXMtaWQ6ZXMtc2VjcmV0');
      expect(request.spaceId).toBe('team-a');
      expect(isExternalUiamCredential(request)).toBe(false);
      expect(enrichFakeRequest).toHaveBeenCalledWith(request, {
        profileId: 'u_alice',
        username: 'alice',
      });
    });

    it('marks external UIAM credentials when the selected key is an external UIAM key', async () => {
      const { store, esoClient, apiKeyStrategy } = setupStore();
      esoClient.getDecryptedAsInternalUser.mockResolvedValue({
        id: CREDENTIAL_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        attributes: {
          ...storedAttributes,
          apiKeys: {
            createdByUser: true,
            uiamExternal: true,
            userProfileId: 'u_alice',
            userName: 'alice',
          },
          secrets: {
            uiam: { secret: 'essu_external_key', external: true },
          },
        },
        references: [],
      });
      apiKeyStrategy.getApiKeyForFakeRequest.mockReturnValue('essu_external_key');

      const request = await store.getFakeRequest(CREDENTIAL_ID, {
        ownerType: OWNER_TYPE,
        params: BASE_PARAMS,
      });

      expect(request.headers.authorization).toBe('ApiKey essu_external_key');
      expect(isExternalUiamCredential(request)).toBe(true);
    });

    it('refuses empty params, undefined param values, owner mismatch, param mismatch, and missing keys', async () => {
      const { store, esoClient, apiKeyStrategy } = setupStore();

      await expect(
        store.getFakeRequest(CREDENTIAL_ID, { ownerType: OWNER_TYPE, params: {} })
      ).rejects.toThrow(ExecutionCredentialError);

      await expect(
        store.getFakeRequest(CREDENTIAL_ID, {
          ownerType: OWNER_TYPE,
          params: { workflowUid: undefined },
        })
      ).rejects.toThrow(ExecutionCredentialError);

      expect(esoClient.getDecryptedAsInternalUser).not.toHaveBeenCalled();

      esoClient.getDecryptedAsInternalUser.mockResolvedValue({
        id: CREDENTIAL_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        attributes: { ...storedAttributes, ownerType: 'other:owner' },
        references: [],
      });
      await expect(
        store.getFakeRequest(CREDENTIAL_ID, { ownerType: OWNER_TYPE, params: BASE_PARAMS })
      ).rejects.toThrow(ExecutionCredentialError);

      esoClient.getDecryptedAsInternalUser.mockResolvedValue({
        id: CREDENTIAL_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        attributes: {
          ...storedAttributes,
          params: { ...BASE_PARAMS, activationId: 'other-act' },
        },
        references: [],
      });
      await expect(
        store.getFakeRequest(CREDENTIAL_ID, { ownerType: OWNER_TYPE, params: BASE_PARAMS })
      ).rejects.toThrow(ExecutionCredentialError);

      esoClient.getDecryptedAsInternalUser.mockResolvedValue({
        id: CREDENTIAL_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        attributes: storedAttributes,
        references: [],
      });
      apiKeyStrategy.getApiKeyForFakeRequest.mockReturnValue(undefined);
      await expect(
        store.getFakeRequest(CREDENTIAL_ID, { ownerType: OWNER_TYPE, params: BASE_PARAMS })
      ).rejects.toThrow(ExecutionCredentialError);
    });

    it('propagates Saved Objects not-found errors unchanged', async () => {
      const { store, esoClient } = setupStore();
      const notFound = SavedObjectsErrorHelpers.createGenericNotFoundError(
        EXECUTION_CREDENTIAL_SO_NAME,
        CREDENTIAL_ID
      );
      esoClient.getDecryptedAsInternalUser.mockRejectedValue(notFound);

      await expect(
        store.getFakeRequest(CREDENTIAL_ID, { ownerType: OWNER_TYPE, params: BASE_PARAMS })
      ).rejects.toBe(notFound);
    });

    it('selects the right ES or UIAM key through the real EsAndUiamApiKeyStrategy', async () => {
      const coreStart = coreMock.createStart();
      const logger = loggingSystemMock.createLogger();

      const uiamStrategy = new EsAndUiamApiKeyStrategy(ApiKeyType.UIAM, coreStart.security, logger);
      const { store: uiamStore, esoClient: uiamEsoClient } = setupStore({
        apiKeyStrategy: uiamStrategy,
      });

      // Dual ES + UIAM with typeToUse = uiam selects UIAM
      uiamEsoClient.getDecryptedAsInternalUser.mockResolvedValue({
        id: CREDENTIAL_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        attributes: storedAttributes,
        references: [],
      });
      const uiamReq = await uiamStore.getFakeRequest(CREDENTIAL_ID, {
        ownerType: OWNER_TYPE,
        params: BASE_PARAMS,
      });
      expect(uiamReq.headers.authorization).toBe('ApiKey essu_uiam_secret');

      // ES-only with typeToUse = uiam falls back to ES
      uiamEsoClient.getDecryptedAsInternalUser.mockResolvedValue({
        id: CREDENTIAL_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        attributes: {
          ...storedAttributes,
          apiKeys: { createdByUser: false, esKeyId: 'es-id' },
          secrets: { es: { id: 'es-id', encoded: 'ZXMtaWQ6ZXMtc2VjcmV0' } },
        },
        references: [],
      });
      const fallbackEsReq = await uiamStore.getFakeRequest(CREDENTIAL_ID, {
        ownerType: OWNER_TYPE,
        params: BASE_PARAMS,
      });
      expect(fallbackEsReq.headers.authorization).toBe('ApiKey ZXMtaWQ6ZXMtc2VjcmV0');

      const esStrategy = new EsAndUiamApiKeyStrategy(ApiKeyType.ES, coreStart.security, logger);
      const { store: esStore, esoClient: esEsoClient } = setupStore({
        apiKeyStrategy: esStrategy,
      });

      // Dual ES + UIAM with typeToUse = es selects ES
      esEsoClient.getDecryptedAsInternalUser.mockResolvedValue({
        id: CREDENTIAL_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        attributes: storedAttributes,
        references: [],
      });
      const esReq = await esStore.getFakeRequest(CREDENTIAL_ID, {
        ownerType: OWNER_TYPE,
        params: BASE_PARAMS,
      });
      expect(esReq.headers.authorization).toBe('ApiKey ZXMtaWQ6ZXMtc2VjcmV0');

      // UIAM-only with typeToUse = es falls back to UIAM
      esEsoClient.getDecryptedAsInternalUser.mockResolvedValue({
        id: CREDENTIAL_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        attributes: {
          ...storedAttributes,
          apiKeys: { createdByUser: false, uiamKeyId: 'uiam-id' },
          secrets: { uiam: { id: 'uiam-id', secret: 'essu_uiam_secret', external: false } },
        },
        references: [],
      });
      const fallbackUiamReq = await esStore.getFakeRequest(CREDENTIAL_ID, {
        ownerType: OWNER_TYPE,
        params: BASE_PARAMS,
      });
      expect(fallbackUiamReq.headers.authorization).toBe('ApiKey essu_uiam_secret');
    });
  });
});
