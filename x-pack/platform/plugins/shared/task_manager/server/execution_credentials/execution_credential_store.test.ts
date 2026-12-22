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

const setupStore = ({
  registeredOwners = new Set([OWNER_TYPE]),
  canEncrypt = true,
  registerEsoClient = true,
  isEncryptionError,
  enrichFakeRequest = jest.fn(),
}: {
  registeredOwners?: Set<string>;
  canEncrypt?: boolean;
  registerEsoClient?: boolean;
  isEncryptionError?: (error: Error) => boolean;
  enrichFakeRequest?: jest.Mock;
} = {}) => {
  const coreStart = coreMock.createStart();
  const credentialSoClient = savedObjectsClientMock.create();
  const invalidationSoClient = savedObjectsClientMock.create();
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
    apiKeyStrategy,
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

    it('rolls back newly created API keys if saved object creation fails', async () => {
      const { store, credentialSoClient, invalidationSoClient, apiKeyStrategy } = setupStore();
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

      expect(apiKeyStrategy.markForInvalidation).toHaveBeenCalledWith(
        [createdTarget],
        expect.anything(),
        invalidationSoClient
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

    it('replaces the full key set with mergeAttributes: false and invalidates previous keys', async () => {
      const { store, esoClient, credentialSoClient, invalidationSoClient, apiKeyStrategy } =
        setupStore();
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

      expect(apiKeyStrategy.markForInvalidation).toHaveBeenCalledWith(
        [{ apiKeyId: 'old-es-id' }, { apiKeyId: 'old-uiam-id', uiamApiKey: 'essu_old_uiam' }],
        expect.anything(),
        invalidationSoClient
      );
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

    it('rolls back newly granted keys on version conflict without invalidating previous keys', async () => {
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

      expect(apiKeyStrategy.markForInvalidation).toHaveBeenCalledTimes(1);
      expect(apiKeyStrategy.markForInvalidation).toHaveBeenCalledWith(
        [newTarget],
        expect.anything(),
        invalidationSoClient
      );
    });

    it('allows replacing an undecryptable credential when isEncryptionError matches', async () => {
      const encryptionErr = new Error('decryption failed');
      const { store, esoClient, credentialSoClient, invalidationSoClient, apiKeyStrategy } =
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
      expect(apiKeyStrategy.markForInvalidation).toHaveBeenCalledWith(
        [{ apiKeyId: 'old-es-id' }],
        expect.anything(),
        invalidationSoClient
      );
    });
  });

  describe('removeIfExists', () => {
    it('is a no-op when the credential does not exist', async () => {
      const { store, esoClient, credentialSoClient, apiKeyStrategy } = setupStore();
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
      expect(apiKeyStrategy.markForInvalidation).not.toHaveBeenCalled();
    });

    it('refuses to delete a credential belonging to a different ownerType', async () => {
      const { store, esoClient, credentialSoClient } = setupStore();
      esoClient.getDecryptedAsInternalUser.mockResolvedValue({
        id: CREDENTIAL_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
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

    it('deletes the saved object and queues Kibana-owned keys for invalidation', async () => {
      const { store, esoClient, credentialSoClient, invalidationSoClient, apiKeyStrategy } =
        setupStore();
      esoClient.getDecryptedAsInternalUser.mockResolvedValue({
        id: CREDENTIAL_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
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

      expect(credentialSoClient.delete).toHaveBeenCalledWith(
        EXECUTION_CREDENTIAL_SO_NAME,
        CREDENTIAL_ID
      );
      expect(apiKeyStrategy.markForInvalidation).toHaveBeenCalledWith(
        [{ apiKeyId: 'es-1' }, { apiKeyId: 'uiam-1', uiamApiKey: 'essu_secret_1' }],
        expect.anything(),
        invalidationSoClient
      );
    });

    it('never invalidates user-created API keys on removal', async () => {
      const { store, esoClient, credentialSoClient, apiKeyStrategy } = setupStore();
      esoClient.getDecryptedAsInternalUser.mockResolvedValue({
        id: CREDENTIAL_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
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
        CREDENTIAL_ID
      );
      expect(apiKeyStrategy.markForInvalidation).not.toHaveBeenCalled();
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
  });
});
