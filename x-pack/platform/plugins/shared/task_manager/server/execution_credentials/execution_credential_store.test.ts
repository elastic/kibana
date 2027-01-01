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
import { ExecutionCredentialDecryptionError } from './decryption_error';
import { ExecutionCredentialError } from './errors';
import {
  createExecutionCredentialClient,
  ExecutionCredentialStore,
  toExecutionCredentialStoredId,
} from './execution_credential_store';

const OWNER_TYPE = 'workflow:owner-identity';
const CREDENTIAL_ID = 'uid-1:act-1';
const STORED_ID = toExecutionCredentialStoredId(OWNER_TYPE, CREDENTIAL_ID);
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
    client: createExecutionCredentialClient(OWNER_TYPE, () => store),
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
  describe('toExecutionCredentialStoredId', () => {
    it('prevents collisions across owner types even when owner types and IDs contain colons', () => {
      expect(toExecutionCredentialStoredId('a', 'b:c')).not.toBe(
        toExecutionCredentialStoredId('a:b', 'c')
      );
      expect(toExecutionCredentialStoredId('owner/one', 'id-1')).not.toBe(
        toExecutionCredentialStoredId('owner%2Fone', 'id-1')
      );
      expect(toExecutionCredentialStoredId('workflow:owner-identity', '123')).not.toBe(
        toExecutionCredentialStoredId('alerting:rule', '123')
      );
    });
  });

  describe('scanMetadata', () => {
    const options = { pageSize: 1, maxPages: 2 };
    const setupScan = (id = STORED_ID, ownerType = OWNER_TYPE) => {
      const context = setupStore({ registerEsoClient: false });
      const close = jest.fn().mockResolvedValue(undefined);
      const read = jest.fn();
      context.credentialSoClient.createPointInTimeFinder.mockReturnValue({
        close,
        async *find() {
          for (const currentId of [id, STORED_ID + ':2', STORED_ID + ':3']) {
            read();
            yield {
              page: 1,
              per_page: 1,
              total: 3,
              saved_objects: [
                {
                  id: currentId,
                  type: EXECUTION_CREDENTIAL_SO_NAME,
                  references: [],
                  score: 0,
                  attributes: {
                    ownerType,
                    spaceId: 'team-a',
                    params: BASE_PARAMS,
                    secrets: 'excluded',
                    apiKeys: { esKeyId: 'excluded' },
                  },
                  updated_at: '2026-01-01T00:00:00.000Z',
                },
              ],
            };
          }
        },
      });
      return { ...context, read, close };
    };

    it('projects only binding metadata, preserves colons in IDs and stops before an extra read', async () => {
      const { client, credentialSoClient, read, close } = setupScan();
      const pages = [];
      for await (const page of client.scanMetadata(options)) pages.push(page);
      const metadata = {
        spaceId: 'team-a',
        params: BASE_PARAMS,
        updatedAt: '2026-01-01T00:00:00.000Z',
      };
      expect(pages).toStrictEqual([
        [{ ...metadata, id: CREDENTIAL_ID }],
        [{ ...metadata, id: CREDENTIAL_ID + ':2' }],
      ]);
      expect(credentialSoClient.createPointInTimeFinder).toHaveBeenCalledWith(
        expect.objectContaining({
          type: EXECUTION_CREDENTIAL_SO_NAME,
          fields: ['ownerType', 'spaceId', 'params'],
          perPage: 1,
        })
      );
      expect(read).toHaveBeenCalledTimes(2);
      expect(close).toHaveBeenCalledTimes(1);
    });

    it('propagates a failed page read and closes the snapshot', async () => {
      const { client, read, close } = setupScan();
      const failure = new Error('search failed');
      read.mockImplementationOnce(() => {
        throw failure;
      });
      await expect(client.scanMetadata(options)[Symbol.asyncIterator]().next()).rejects.toBe(
        failure
      );
      expect(close).toHaveBeenCalledTimes(1);
    });

    it('closes the snapshot when a caller stops early', async () => {
      const { client, read, close } = setupScan();
      for await (const page of client.scanMetadata(options)) {
        expect(page).toHaveLength(1);
        break;
      }
      expect(read).toHaveBeenCalledTimes(1);
      expect(close).toHaveBeenCalledTimes(1);
    });

    it.each([
      [STORED_ID, 'other'],
      [toExecutionCredentialStoredId('other', CREDENTIAL_ID), OWNER_TYPE],
    ])('refuses inconsistent owner metadata for %s and %s', async (id, ownerType) => {
      const { client, close } = setupScan(id, ownerType);
      await expect(client.scanMetadata(options)[Symbol.asyncIterator]().next()).rejects.toThrow(
        ExecutionCredentialError
      );
      expect(close).toHaveBeenCalledTimes(1);
    });

    it.each([
      [0, 1],
      [1, 0],
      [101, 1],
      [1, 101],
      [1.5, 1],
      [1, NaN],
    ])('rejects invalid limits %s and %s before querying', async (pageSize, maxPages) => {
      const { client, credentialSoClient } = setupStore();
      await expect(
        client.scanMetadata({ pageSize, maxPages })[Symbol.asyncIterator]().next()
      ).rejects.toThrow(RangeError);
      expect(credentialSoClient.createPointInTimeFinder).not.toHaveBeenCalled();
    });

    it('rejects unregistered owners before querying', async () => {
      const { client, credentialSoClient } = setupStore({ registeredOwners: new Set() });
      await expect(client.scanMetadata(options)[Symbol.asyncIterator]().next()).rejects.toThrow(
        'not registered'
      );
      expect(credentialSoClient.createPointInTimeFinder).not.toHaveBeenCalled();
    });
  });

  describe('create', () => {
    it('grants ES and UIAM keys and stores an owner-prefixed ExecutionCredential saved object', async () => {
      const { client, coreStart, credentialSoClient, apiKeyStrategy } = setupStore();
      const request = createRequest('team-a');

      apiKeyStrategy.grantApiKeys.mockResolvedValue(
        new Map<string, ApiKeySOFields>([
          [
            STORED_ID,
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

      await client.create(CREDENTIAL_ID, { params: BASE_PARAMS }, { request, cloneApiKey: true });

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
        { id: STORED_ID, overwrite: false }
      );
    });

    it('isolates two owner types using the same caller-supplied id', async () => {
      const otherOwner = 'alerting:rule';
      const sharedId = 'shared-123';
      const { store, credentialSoClient, apiKeyStrategy } = setupStore({
        registeredOwners: new Set([OWNER_TYPE, otherOwner]),
      });
      apiKeyStrategy.grantApiKeys.mockImplementation(async (tasks) => {
        const map = new Map<string, ApiKeySOFields>();
        for (const task of tasks) {
          map.set(task.id!, {
            apiKey: 'ZXMtaWQ6ZXMtc2VjcmV0',
            userScope: {
              apiKeyId: `es-${task.taskType}`,
              spaceId: asSpaceId('team-a'),
              apiKeyCreatedByUser: false,
            },
          });
        }
        return map;
      });

      const workflowsClient = createExecutionCredentialClient(OWNER_TYPE, () => store);
      const alertingClient = createExecutionCredentialClient(otherOwner, () => store);

      await workflowsClient.create(
        sharedId,
        { params: { workflowUid: 'wf-1' } },
        { request: createRequest('team-a') }
      );
      await alertingClient.create(
        sharedId,
        { params: { ruleId: 'rule-1' } },
        { request: createRequest('team-a') }
      );

      expect(credentialSoClient.create).toHaveBeenNthCalledWith(
        1,
        EXECUTION_CREDENTIAL_SO_NAME,
        expect.objectContaining({ ownerType: OWNER_TYPE }),
        { id: toExecutionCredentialStoredId(OWNER_TYPE, sharedId), overwrite: false }
      );
      expect(credentialSoClient.create).toHaveBeenNthCalledWith(
        2,
        EXECUTION_CREDENTIAL_SO_NAME,
        expect.objectContaining({ ownerType: otherOwner }),
        { id: toExecutionCredentialStoredId(otherOwner, sharedId), overwrite: false }
      );
    });

    it('omits esKeyId and secrets.es for UIAM-only credentials', async () => {
      const { client, credentialSoClient, apiKeyStrategy } = setupStore();
      apiKeyStrategy.grantApiKeys.mockResolvedValue(
        new Map<string, ApiKeySOFields>([
          [
            STORED_ID,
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

      await client.create(
        CREDENTIAL_ID,
        { params: BASE_PARAMS },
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
      const { client, credentialSoClient, apiKeyStrategy } = setupStore();
      apiKeyStrategy.grantApiKeys.mockResolvedValue(
        new Map<string, ApiKeySOFields>([
          [
            STORED_ID,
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

      await client.create(
        CREDENTIAL_ID,
        { params: BASE_PARAMS },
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
      const { client, credentialSoClient, invalidationSoClient, apiKeyStrategy, logger } =
        setupStore();
      const createdTarget: InvalidationTarget = { apiKeyId: 'es-new' };
      apiKeyStrategy.grantApiKeys.mockImplementation(async (_tasks, _req, _sec, opts) => {
        opts?.onApiKeyCreated?.(createdTarget);
        return new Map([
          [
            STORED_ID,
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
        SavedObjectsErrorHelpers.createConflictError(EXECUTION_CREDENTIAL_SO_NAME, STORED_ID)
      );

      await expect(
        client.create(
          CREDENTIAL_ID,
          { params: BASE_PARAMS },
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

      // When rollback itself partially fails (one marker succeeds, one fails), preserve the
      // successful rollback marker and log explicitly without masking the original error
      const secondTarget: InvalidationTarget = {
        apiKeyId: 'uiam-new',
        uiamApiKey: 'essu_new_secret',
      };
      apiKeyStrategy.grantApiKeys.mockImplementationOnce(async (_tasks, _req, _sec, opts) => {
        opts?.onApiKeyCreated?.(createdTarget);
        opts?.onApiKeyCreated?.(secondTarget);
        return new Map([
          [
            STORED_ID,
            {
              apiKey: 'ZXMtbmV3OnNlY3JldA==',
              uiamApiKey: 'essu_new_secret',
              userScope: {
                apiKeyId: 'es-new',
                uiamApiKeyId: 'uiam-new',
                spaceId: asSpaceId('team-a'),
                apiKeyCreatedByUser: false,
              },
            },
          ],
        ]);
      });
      invalidationSoClient.bulkCreate.mockResolvedValueOnce({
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

      await expect(
        client.create(
          CREDENTIAL_ID,
          { params: BASE_PARAMS },
          { request: createRequest('team-a'), cloneApiKey: true }
        )
      ).rejects.toThrow(/conflict/i);

      expect(invalidationSoClient.delete).not.toHaveBeenCalled();
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringMatching(new RegExp(`es-new.*${CREDENTIAL_ID}`))
      );
    });

    it('rejects empty id, unregistered owner types, and missing encryption key without granting keys', async () => {
      const { client: registeredClient, apiKeyStrategy: registeredStrategy } = setupStore();
      await expect(
        registeredClient.create('   ', { params: BASE_PARAMS }, { request: createRequest() })
      ).rejects.toThrow(ExecutionCredentialError);
      expect(registeredStrategy.grantApiKeys).not.toHaveBeenCalled();

      const { client, apiKeyStrategy } = setupStore({ registeredOwners: new Set() });
      await expect(
        client.create(CREDENTIAL_ID, { params: BASE_PARAMS }, { request: createRequest() })
      ).rejects.toThrow(ExecutionCredentialError);
      expect(apiKeyStrategy.grantApiKeys).not.toHaveBeenCalled();

      const { client: unencryptedClient, apiKeyStrategy: unencryptedStrategy } = setupStore({
        canEncrypt: false,
      });
      await expect(
        unencryptedClient.create(
          CREDENTIAL_ID,
          { params: BASE_PARAMS },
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
      const { client, esoClient, credentialSoClient, invalidationSoClient, apiKeyStrategy } =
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
        id: STORED_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        version: 'v1',
        attributes: existingAttributes,
        references: [],
      });
      apiKeyStrategy.grantApiKeys.mockImplementation(async () => {
        callOrder.push('grantKeys');
        return new Map<string, ApiKeySOFields>([
          [
            STORED_ID,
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

      await client.replace(
        CREDENTIAL_ID,
        { params: BASE_PARAMS },
        { request: createRequest('team-a'), cloneApiKey: true }
      );

      expect(callOrder).toEqual(['queueInvalidation', 'grantKeys', 'updateCredential']);
      expect(credentialSoClient.update).toHaveBeenCalledWith(
        EXECUTION_CREDENTIAL_SO_NAME,
        STORED_ID,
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
      const { client, esoClient, credentialSoClient, apiKeyStrategy } = setupStore();
      esoClient.getDecryptedAsInternalUser.mockResolvedValue({
        id: STORED_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        version: 'v1',
        attributes: existingAttributes,
        references: [],
      });
      apiKeyStrategy.grantApiKeys.mockResolvedValue(
        new Map<string, ApiKeySOFields>([
          [
            STORED_ID,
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

      await client.replace(
        CREDENTIAL_ID,
        { params: { workflowUid: 'uid-1' } },
        { request: createRequest('team-a'), cloneApiKey: true }
      );

      expect(credentialSoClient.update).toHaveBeenCalledWith(
        EXECUTION_CREDENTIAL_SO_NAME,
        STORED_ID,
        expect.objectContaining({
          ownerType: OWNER_TYPE,
          params: BASE_PARAMS,
        }),
        { version: 'v1', mergeAttributes: false }
      );
    });

    it('aborts replace before granting replacement keys and cleans up partially created markers if invalidation queue fails', async () => {
      const runWithInvalidationMock = async (
        setupInvalidation: (
          bulkCreate: ReturnType<typeof savedObjectsClientMock.create>['bulkCreate']
        ) => void,
        expectedDeletedMarkerIds: string[] = []
      ) => {
        const { client, esoClient, credentialSoClient, invalidationSoClient, apiKeyStrategy } =
          setupStore();
        esoClient.getDecryptedAsInternalUser.mockResolvedValue({
          id: STORED_ID,
          type: EXECUTION_CREDENTIAL_SO_NAME,
          version: 'v1',
          attributes: existingAttributes,
          references: [],
        });
        setupInvalidation(invalidationSoClient.bulkCreate);

        await expect(
          client.replace(
            CREDENTIAL_ID,
            { params: BASE_PARAMS },
            { request: createRequest('team-a'), cloneApiKey: true }
          )
        ).rejects.toThrow();

        expect(apiKeyStrategy.grantApiKeys).not.toHaveBeenCalled();
        expect(credentialSoClient.update).not.toHaveBeenCalled();
        expect(invalidationSoClient.delete).toHaveBeenCalledTimes(expectedDeletedMarkerIds.length);
        for (const markerId of expectedDeletedMarkerIds) {
          expect(invalidationSoClient.delete).toHaveBeenCalledWith(
            INVALIDATE_API_KEY_SO_NAME,
            markerId
          );
        }
      };

      await runWithInvalidationMock((mock) => {
        mock.mockRejectedValue(new Error('ES unavailable'));
      });
      await runWithInvalidationMock(
        (mock) => {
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
        },
        ['inv-1']
      );
      await runWithInvalidationMock(
        (mock) => {
          mock.mockResolvedValue({
            saved_objects: [
              {
                id: 'inv-only',
                type: INVALIDATE_API_KEY_SO_NAME,
                attributes: {},
                references: [],
              },
            ],
          });
        },
        ['inv-only']
      );
    });

    it('cleans up pre-queued markers when grantKeys fails before update is attempted', async () => {
      const { client, esoClient, credentialSoClient, invalidationSoClient, apiKeyStrategy } =
        setupStore();
      esoClient.getDecryptedAsInternalUser.mockResolvedValue({
        id: STORED_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        version: 'v1',
        attributes: existingAttributes,
        references: [],
      });
      apiKeyStrategy.grantApiKeys.mockRejectedValue(new Error('grant failed'));

      await expect(
        client.replace(
          CREDENTIAL_ID,
          { params: BASE_PARAMS },
          { request: createRequest('team-a'), cloneApiKey: true }
        )
      ).rejects.toThrow('grant failed');

      expect(credentialSoClient.update).not.toHaveBeenCalled();
      expect(invalidationSoClient.delete).toHaveBeenCalledWith(INVALIDATE_API_KEY_SO_NAME, 'inv-1');
      expect(invalidationSoClient.delete).toHaveBeenCalledWith(INVALIDATE_API_KEY_SO_NAME, 'inv-2');
    });

    it('rejects spaceId mismatch without granting keys', async () => {
      const { client, esoClient, apiKeyStrategy } = setupStore();
      esoClient.getDecryptedAsInternalUser.mockResolvedValue({
        id: STORED_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        version: 'v1',
        attributes: existingAttributes,
        references: [],
      });

      await expect(
        client.replace(
          CREDENTIAL_ID,
          { params: BASE_PARAMS },
          { request: createRequest('other-space'), cloneApiKey: true }
        )
      ).rejects.toThrow(ExecutionCredentialError);

      expect(apiKeyStrategy.grantApiKeys).not.toHaveBeenCalled();
    });

    it('rolls back newly granted keys and cleans up pre-queued markers on definitive update rejection when the stored version is unchanged', async () => {
      const { client, esoClient, credentialSoClient, invalidationSoClient, apiKeyStrategy } =
        setupStore();
      esoClient.getDecryptedAsInternalUser.mockResolvedValue({
        id: STORED_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        version: 'v1',
        attributes: existingAttributes,
        references: [],
      });
      credentialSoClient.get.mockResolvedValue({
        id: STORED_ID,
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
            STORED_ID,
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
        SavedObjectsErrorHelpers.createConflictError(EXECUTION_CREDENTIAL_SO_NAME, STORED_ID)
      );

      await expect(
        client.replace(
          CREDENTIAL_ID,
          { params: BASE_PARAMS },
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
      expect(credentialSoClient.get).toHaveBeenCalledWith(EXECUTION_CREDENTIAL_SO_NAME, STORED_ID);
      expect(invalidationSoClient.delete).toHaveBeenCalledWith(INVALIDATE_API_KEY_SO_NAME, 'inv-1');
      expect(invalidationSoClient.delete).toHaveBeenCalledWith(INVALIDATE_API_KEY_SO_NAME, 'inv-2');
    });

    it('preserves pre-queued markers when a 409 follows a committed write (version changed) or the version verification read fails', async () => {
      for (const setupVerificationRead of [
        // Simulates a 502 after ES committed the update to v2, followed by an ES client retry returning 409
        (clientMock: ReturnType<typeof setupStore>['credentialSoClient']) =>
          clientMock.get.mockResolvedValue({
            id: STORED_ID,
            type: EXECUTION_CREDENTIAL_SO_NAME,
            version: 'v2',
            attributes: existingAttributes,
            references: [],
          }),
        // Verification read fails transiently
        (clientMock: ReturnType<typeof setupStore>['credentialSoClient']) =>
          clientMock.get.mockRejectedValue(
            SavedObjectsErrorHelpers.decorateEsUnavailableError(
              new Error('503 Service Unavailable')
            )
          ),
      ]) {
        const { client, esoClient, credentialSoClient, invalidationSoClient, apiKeyStrategy } =
          setupStore();
        esoClient.getDecryptedAsInternalUser.mockResolvedValue({
          id: STORED_ID,
          type: EXECUTION_CREDENTIAL_SO_NAME,
          version: 'v1',
          attributes: existingAttributes,
          references: [],
        });
        setupVerificationRead(credentialSoClient);
        apiKeyStrategy.grantApiKeys.mockImplementation(async (_tasks, _req, _sec, opts) => {
          opts?.onApiKeyCreated?.({ apiKeyId: 'new-es-id' });
          return new Map([
            [
              STORED_ID,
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
          SavedObjectsErrorHelpers.createConflictError(EXECUTION_CREDENTIAL_SO_NAME, STORED_ID)
        );

        await expect(
          client.replace(
            CREDENTIAL_ID,
            { params: BASE_PARAMS },
            { request: createRequest('team-a'), cloneApiKey: true }
          )
        ).rejects.toThrow(/conflict/i);

        expect(invalidationSoClient.bulkCreate).toHaveBeenCalledTimes(2);
        expect(invalidationSoClient.delete).not.toHaveBeenCalled();
      }
    });

    it('keeps pre-queued markers on ambiguous update failures (e.g. timeout or 5xx) so replaced keys cannot leak', async () => {
      for (const ambiguousError of [
        new Error('Request timed out'),
        SavedObjectsErrorHelpers.decorateEsUnavailableError(new Error('503 Service Unavailable')),
        SavedObjectsErrorHelpers.decorateGeneralError(new Error('500 Internal Server Error')),
      ]) {
        const { client, esoClient, credentialSoClient, invalidationSoClient, apiKeyStrategy } =
          setupStore();
        esoClient.getDecryptedAsInternalUser.mockResolvedValue({
          id: STORED_ID,
          type: EXECUTION_CREDENTIAL_SO_NAME,
          version: 'v1',
          attributes: existingAttributes,
          references: [],
        });
        apiKeyStrategy.grantApiKeys.mockImplementation(async (_tasks, _req, _sec, opts) => {
          opts?.onApiKeyCreated?.({ apiKeyId: 'new-es-id' });
          return new Map([
            [
              STORED_ID,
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
        credentialSoClient.update.mockRejectedValue(ambiguousError);

        await expect(
          client.replace(
            CREDENTIAL_ID,
            { params: BASE_PARAMS },
            { request: createRequest('team-a'), cloneApiKey: true }
          )
        ).rejects.toBe(ambiguousError);

        // Newly granted keys are rolled back, while pre-queued markers stay intact.
        expect(invalidationSoClient.bulkCreate).toHaveBeenCalledTimes(2);
        expect(invalidationSoClient.delete).not.toHaveBeenCalled();
      }
    });

    it('allows replacing an undecryptable credential, queues ES key, and logs an error for undecryptable UIAM key', async () => {
      const encryptionErr = new Error('decryption failed');
      const {
        client,
        esoClient,
        credentialSoClient,
        invalidationSoClient,
        apiKeyStrategy,
        logger,
      } = setupStore({ isEncryptionError: (err) => err === encryptionErr });
      esoClient.getDecryptedAsInternalUser.mockRejectedValue(encryptionErr);
      credentialSoClient.get.mockResolvedValue({
        id: STORED_ID,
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
            STORED_ID,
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

      await client.replace(
        CREDENTIAL_ID,
        { params: BASE_PARAMS },
        { request: createRequest('team-a'), cloneApiKey: true }
      );

      expect(credentialSoClient.update).toHaveBeenCalledWith(
        EXECUTION_CREDENTIAL_SO_NAME,
        STORED_ID,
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

    it('re-reads decrypted attributes when a concurrent repair replaces an undecryptable credential with a healthy UIAM key', async () => {
      const encryptionErr = new Error('decryption failed');
      const {
        client,
        esoClient,
        credentialSoClient,
        invalidationSoClient,
        apiKeyStrategy,
        logger,
      } = setupStore({ isEncryptionError: (err) => err === encryptionErr });
      const repairedAttributes: ExecutionCredentialAttributes = {
        ...existingAttributes,
        apiKeys: {
          createdByUser: false,
          esKeyId: 'repaired-es-v2',
          uiamKeyId: 'repaired-uiam-v2',
        },
        secrets: {
          es: { id: 'repaired-es-v2', encoded: 'cmVwYWlyZWQ6c2VjcmV0' },
          uiam: { id: 'repaired-uiam-v2', secret: 'essu_healthy_v2', external: false },
        },
      };
      // First decrypted read fails on undecryptable v1; concurrent repair writes healthy v2 before
      // the fallback raw read, so the retry decrypted read returns v2 with its UIAM secret intact.
      esoClient.getDecryptedAsInternalUser
        .mockRejectedValueOnce(encryptionErr)
        .mockResolvedValueOnce({
          id: STORED_ID,
          type: EXECUTION_CREDENTIAL_SO_NAME,
          version: 'v2',
          attributes: repairedAttributes,
          references: [],
        });
      credentialSoClient.get.mockResolvedValue({
        id: STORED_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        version: 'v2',
        attributes: {
          ...repairedAttributes,
          secrets: undefined,
        },
        references: [],
      });
      apiKeyStrategy.grantApiKeys.mockResolvedValue(
        new Map([
          [
            STORED_ID,
            {
              apiKey: 'bmV3LXYzOnNlY3JldA==',
              userScope: {
                apiKeyId: 'new-es-v3',
                spaceId: asSpaceId('team-a'),
                apiKeyCreatedByUser: false,
              },
            },
          ],
        ])
      );

      await client.replace(
        CREDENTIAL_ID,
        { params: BASE_PARAMS },
        { request: createRequest('team-a'), cloneApiKey: true }
      );

      expect(invalidationSoClient.bulkCreate).toHaveBeenCalledWith([
        {
          type: INVALIDATE_API_KEY_SO_NAME,
          attributes: expect.objectContaining({ apiKeyId: 'repaired-es-v2' }),
        },
        {
          type: INVALIDATE_API_KEY_SO_NAME,
          attributes: expect.objectContaining({
            apiKeyId: 'repaired-uiam-v2',
            uiamApiKey: 'essu_healthy_v2',
          }),
        },
      ]);
      expect(credentialSoClient.update).toHaveBeenCalledWith(
        EXECUTION_CREDENTIAL_SO_NAME,
        STORED_ID,
        expect.anything(),
        { version: 'v2', mergeAttributes: false }
      );
      expect(logger.error).not.toHaveBeenCalled();
    });
  });

  describe('removeIfExists', () => {
    it('is a no-op when the credential does not exist', async () => {
      const { client, esoClient, credentialSoClient, invalidationSoClient } = setupStore();
      esoClient.getDecryptedAsInternalUser.mockRejectedValue(
        SavedObjectsErrorHelpers.createGenericNotFoundError(EXECUTION_CREDENTIAL_SO_NAME, STORED_ID)
      );

      await expect(client.removeIfExists(CREDENTIAL_ID)).resolves.toBeUndefined();
      expect(credentialSoClient.delete).not.toHaveBeenCalled();
      expect(invalidationSoClient.bulkCreate).not.toHaveBeenCalled();
    });

    it('refuses to delete a credential whose stored ownerType does not match', async () => {
      const { client, esoClient, credentialSoClient } = setupStore();
      esoClient.getDecryptedAsInternalUser.mockResolvedValue({
        id: STORED_ID,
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

      await expect(client.removeIfExists(CREDENTIAL_ID)).rejects.toThrow(ExecutionCredentialError);
      expect(credentialSoClient.delete).not.toHaveBeenCalled();
    });

    it('queues Kibana-owned keys before deleting the saved object with optimistic version check', async () => {
      const { client, esoClient, credentialSoClient, invalidationSoClient } = setupStore();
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
        id: STORED_ID,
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

      await client.removeIfExists(CREDENTIAL_ID);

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
        STORED_ID,
        { version: 'v3' }
      );
    });

    it('propagates version conflict and preserves pre-queued markers when a concurrent replace updates the credential before delete', async () => {
      const { client, esoClient, credentialSoClient, invalidationSoClient, apiKeyStrategy } =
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
        id: STORED_ID,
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
        const callIndex = bulkCreateCalls;
        if (callIndex === 1) {
          enteredRemoveQueue();
          await deleteGate;
        }
        return {
          saved_objects: objects.map((obj, index) => ({
            id: `inv-${callIndex}-${index + 1}`,
            type: obj.type,
            attributes: obj.attributes,
            references: [],
          })),
        };
      });

      apiKeyStrategy.grantApiKeys.mockResolvedValue(
        new Map<string, ApiKeySOFields>([
          [
            STORED_ID,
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
            STORED_ID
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
            STORED_ID
          );
        }
        return {};
      });

      credentialSoClient.get.mockImplementation(async () => ({
        id: STORED_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        version: storedVersion,
        attributes: storedAttributes,
        references: [],
      }));

      // Start removeIfExists on v1; pause after it queues v1 for invalidation
      const removePromise = client.removeIfExists(CREDENTIAL_ID);
      await removeQueued;

      // Concurrent replace reads v1 and advances the stored document to v2
      await client.replace(
        CREDENTIAL_ID,
        { params: BASE_PARAMS },
        { request: createRequest('team-a'), cloneApiKey: true }
      );
      expect(storedVersion).toBe('v2');

      // Resume removeIfExists: its version-checked delete fails with conflict, leaves v2 intact,
      // and preserves pre-queued markers because the stored version already changed from v1 to v2
      releaseDelete();
      await expect(removePromise).rejects.toThrow(/conflict/i);
      expect(storedVersion).toBe('v2');
      expect(storedAttributes.apiKeys?.esKeyId).toBe('es-v2');
      expect(invalidationSoClient.delete).not.toHaveBeenCalled();
    });

    it('keeps pre-queued markers on ambiguous delete failures and when delete returns 404', async () => {
      const storedDoc = {
        id: STORED_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        version: 'v1',
        attributes: {
          credentialType: 'api_keys' as const,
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
      };

      const { client, esoClient, credentialSoClient, invalidationSoClient } = setupStore();
      esoClient.getDecryptedAsInternalUser.mockResolvedValue(storedDoc);
      const timeoutError = new Error('Request timed out');
      credentialSoClient.delete.mockRejectedValueOnce(timeoutError);

      await expect(client.removeIfExists(CREDENTIAL_ID)).rejects.toBe(timeoutError);
      expect(invalidationSoClient.delete).not.toHaveBeenCalled();

      credentialSoClient.delete.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createGenericNotFoundError(EXECUTION_CREDENTIAL_SO_NAME, STORED_ID)
      );
      await expect(client.removeIfExists(CREDENTIAL_ID)).resolves.toBeUndefined();
      expect(invalidationSoClient.delete).not.toHaveBeenCalled();
    });

    it('aborts removeIfExists without deleting and cleans up partially created markers if invalidation queue fails', async () => {
      const runWithInvalidationMock = async (
        setupInvalidation: (
          bulkCreate: ReturnType<typeof savedObjectsClientMock.create>['bulkCreate']
        ) => void,
        expectedDeletedMarkerIds: string[] = []
      ) => {
        const { client, esoClient, credentialSoClient, invalidationSoClient } = setupStore();
        esoClient.getDecryptedAsInternalUser.mockResolvedValue({
          id: STORED_ID,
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
              uiamKeyId: 'uiam-1',
            },
            secrets: {
              es: { id: 'es-1', encoded: 'ZXMtMTpzZWNyZXQ=' },
              uiam: { id: 'uiam-1', secret: 'essu_secret_1', external: false },
            },
          },
          references: [],
        });
        setupInvalidation(invalidationSoClient.bulkCreate);

        await expect(client.removeIfExists(CREDENTIAL_ID)).rejects.toThrow();

        expect(credentialSoClient.delete).not.toHaveBeenCalled();
        expect(invalidationSoClient.delete).toHaveBeenCalledTimes(expectedDeletedMarkerIds.length);
        for (const markerId of expectedDeletedMarkerIds) {
          expect(invalidationSoClient.delete).toHaveBeenCalledWith(
            INVALIDATE_API_KEY_SO_NAME,
            markerId
          );
        }
      };

      await runWithInvalidationMock((mock) => {
        mock.mockRejectedValue(new Error('ES unavailable'));
      });
      await runWithInvalidationMock(
        (mock) => {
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
                error: { statusCode: 503, error: 'Service Unavailable', message: 'failed' },
              },
            ],
          });
        },
        ['inv-1']
      );
      await runWithInvalidationMock((mock) => {
        mock.mockResolvedValue({ saved_objects: [] });
      });
    });

    it('logs an error for an undecryptable UIAM key on removal while still queueing ES key and deleting', async () => {
      const encryptionErr = new Error('decryption failed');
      const { client, esoClient, credentialSoClient, invalidationSoClient, logger } = setupStore({
        isEncryptionError: (err) => err === encryptionErr,
      });
      esoClient.getDecryptedAsInternalUser.mockRejectedValue(encryptionErr);
      credentialSoClient.get.mockResolvedValue({
        id: STORED_ID,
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

      await client.removeIfExists(CREDENTIAL_ID);

      expect(invalidationSoClient.bulkCreate).toHaveBeenCalledWith([
        {
          type: INVALIDATE_API_KEY_SO_NAME,
          attributes: expect.objectContaining({ apiKeyId: 'es-corrupt' }),
        },
      ]);
      expect(credentialSoClient.delete).toHaveBeenCalledWith(
        EXECUTION_CREDENTIAL_SO_NAME,
        STORED_ID,
        { version: 'v4' }
      );
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringMatching(new RegExp(`uiam-corrupt.*${CREDENTIAL_ID}`))
      );
    });

    it('re-reads decrypted attributes on removal when a concurrent repair replaces an undecryptable credential with a healthy UIAM key', async () => {
      const encryptionErr = new Error('decryption failed');
      const { client, esoClient, credentialSoClient, invalidationSoClient, logger } = setupStore({
        isEncryptionError: (err) => err === encryptionErr,
      });
      const repairedAttributes: ExecutionCredentialAttributes = {
        credentialType: 'api_keys',
        ownerType: OWNER_TYPE,
        spaceId: 'team-a',
        params: BASE_PARAMS,
        apiKeys: {
          createdByUser: false,
          esKeyId: 'es-repaired-v2',
          uiamKeyId: 'uiam-repaired-v2',
        },
        secrets: {
          es: { id: 'es-repaired-v2', encoded: 'cmVwYWlyZWQ6c2VjcmV0' },
          uiam: { id: 'uiam-repaired-v2', secret: 'essu_healthy_v2', external: false },
        },
      };
      esoClient.getDecryptedAsInternalUser
        .mockRejectedValueOnce(encryptionErr)
        .mockResolvedValueOnce({
          id: STORED_ID,
          type: EXECUTION_CREDENTIAL_SO_NAME,
          version: 'v2',
          attributes: repairedAttributes,
          references: [],
        });
      credentialSoClient.get.mockResolvedValue({
        id: STORED_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        version: 'v2',
        attributes: {
          ...repairedAttributes,
          secrets: undefined,
        },
        references: [],
      });

      await client.removeIfExists(CREDENTIAL_ID);

      expect(invalidationSoClient.bulkCreate).toHaveBeenCalledWith([
        {
          type: INVALIDATE_API_KEY_SO_NAME,
          attributes: expect.objectContaining({ apiKeyId: 'es-repaired-v2' }),
        },
        {
          type: INVALIDATE_API_KEY_SO_NAME,
          attributes: expect.objectContaining({
            apiKeyId: 'uiam-repaired-v2',
            uiamApiKey: 'essu_healthy_v2',
          }),
        },
      ]);
      expect(credentialSoClient.delete).toHaveBeenCalledWith(
        EXECUTION_CREDENTIAL_SO_NAME,
        STORED_ID,
        { version: 'v2' }
      );
      expect(logger.error).not.toHaveBeenCalled();
    });

    it('never invalidates user-created API keys on removal', async () => {
      const { client, esoClient, credentialSoClient, invalidationSoClient } = setupStore();
      esoClient.getDecryptedAsInternalUser.mockResolvedValue({
        id: STORED_ID,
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

      await client.removeIfExists(CREDENTIAL_ID);

      expect(credentialSoClient.delete).toHaveBeenCalledWith(
        EXECUTION_CREDENTIAL_SO_NAME,
        STORED_ID,
        { version: 'v1' }
      );
      expect(invalidationSoClient.bulkCreate).not.toHaveBeenCalled();
    });
  });

  describe('withRequest', () => {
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

    it('passes an enriched fake request to the callback without emitting task-run telemetry and returns its result', async () => {
      const { client, esoClient, apiKeyStrategy, enrichFakeRequest } = setupStore();
      esoClient.getDecryptedAsInternalUser.mockResolvedValue({
        id: STORED_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        attributes: storedAttributes,
        references: [],
      });
      apiKeyStrategy.getApiKeyForFakeRequest.mockReturnValue('ZXMtaWQ6ZXMtc2VjcmV0');

      const result = await client.withRequest(
        CREDENTIAL_ID,
        { params: BASE_PARAMS },
        async (request) => {
          expect(request.headers.authorization).toBe('ApiKey ZXMtaWQ6ZXMtc2VjcmV0');
          expect(request.spaceId).toBe('team-a');
          expect(isExternalUiamCredential(request)).toBe(false);
          expect(enrichFakeRequest).toHaveBeenCalledWith(request, {
            profileId: 'u_alice',
            username: 'alice',
          });
          return 'callback-result';
        }
      );

      expect(result).toBe('callback-result');
      expect(esoClient.getDecryptedAsInternalUser).toHaveBeenCalledWith(
        EXECUTION_CREDENTIAL_SO_NAME,
        STORED_ID
      );
      expect(apiKeyStrategy.getApiKeyForFakeRequest).toHaveBeenCalledWith(
        {
          apiKey: 'ZXMtaWQ6ZXMtc2VjcmV0',
          uiamApiKey: 'essu_uiam_secret',
          userScope: { apiKeyCreatedByUser: false },
        },
        { recordTelemetry: false }
      );
    });

    it('propagates errors thrown by the callback unchanged', async () => {
      const { client, esoClient, apiKeyStrategy } = setupStore();
      esoClient.getDecryptedAsInternalUser.mockResolvedValue({
        id: STORED_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        attributes: storedAttributes,
        references: [],
      });
      apiKeyStrategy.getApiKeyForFakeRequest.mockReturnValue('ZXMtaWQ6ZXMtc2VjcmV0');

      const callbackError = new Error('downstream execution failed');
      await expect(
        client.withRequest(CREDENTIAL_ID, { params: BASE_PARAMS }, async () => {
          throw callbackError;
        })
      ).rejects.toBe(callbackError);
    });

    it('marks external UIAM credentials when the selected key is an external UIAM key', async () => {
      const { client, esoClient, apiKeyStrategy } = setupStore();
      esoClient.getDecryptedAsInternalUser.mockResolvedValue({
        id: STORED_ID,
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

      await client.withRequest(CREDENTIAL_ID, { params: BASE_PARAMS }, async (request) => {
        expect(request.headers.authorization).toBe('ApiKey essu_external_key');
        expect(isExternalUiamCredential(request)).toBe(true);
      });
    });

    it('refuses empty params, undefined param values, owner mismatch, param mismatch, and missing keys without invoking callback', async () => {
      const { client, esoClient, apiKeyStrategy } = setupStore();
      const callback = jest.fn();

      await expect(client.withRequest(CREDENTIAL_ID, { params: {} }, callback)).rejects.toThrow(
        ExecutionCredentialError
      );

      await expect(
        client.withRequest(CREDENTIAL_ID, { params: { workflowUid: undefined } }, callback)
      ).rejects.toThrow(ExecutionCredentialError);

      expect(esoClient.getDecryptedAsInternalUser).not.toHaveBeenCalled();

      esoClient.getDecryptedAsInternalUser.mockResolvedValue({
        id: STORED_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        attributes: { ...storedAttributes, ownerType: 'other:owner' },
        references: [],
      });
      await expect(
        client.withRequest(CREDENTIAL_ID, { params: BASE_PARAMS }, callback)
      ).rejects.toThrow(ExecutionCredentialError);

      esoClient.getDecryptedAsInternalUser.mockResolvedValue({
        id: STORED_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        attributes: {
          ...storedAttributes,
          params: { ...BASE_PARAMS, activationId: 'other-act' },
        },
        references: [],
      });
      await expect(
        client.withRequest(CREDENTIAL_ID, { params: BASE_PARAMS }, callback)
      ).rejects.toThrow(ExecutionCredentialError);

      esoClient.getDecryptedAsInternalUser.mockResolvedValue({
        id: STORED_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        attributes: storedAttributes,
        references: [],
      });
      apiKeyStrategy.getApiKeyForFakeRequest.mockReturnValue(undefined);
      await expect(
        client.withRequest(CREDENTIAL_ID, { params: BASE_PARAMS }, callback)
      ).rejects.toThrow(ExecutionCredentialError);

      expect(callback).not.toHaveBeenCalled();
    });

    it('propagates Saved Objects not-found errors unchanged', async () => {
      const { client, esoClient } = setupStore();
      const notFound = SavedObjectsErrorHelpers.createGenericNotFoundError(
        EXECUTION_CREDENTIAL_SO_NAME,
        STORED_ID
      );
      esoClient.getDecryptedAsInternalUser.mockRejectedValue(notFound);

      await expect(
        client.withRequest(CREDENTIAL_ID, { params: BASE_PARAMS }, jest.fn())
      ).rejects.toBe(notFound);
    });

    it('throws ExecutionCredentialDecryptionError when decryption fails for a matching credential, and ExecutionCredentialError on binding mismatch', async () => {
      const encryptionErr = new Error('unable to decrypt attributes');
      const { client, esoClient, credentialSoClient } = setupStore({
        isEncryptionError: (err) => err === encryptionErr,
      });
      esoClient.getDecryptedAsInternalUser.mockRejectedValue(encryptionErr);
      credentialSoClient.get.mockResolvedValue({
        id: STORED_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        attributes: {
          ...storedAttributes,
          secrets: undefined,
        },
        references: [],
      });

      const callback = jest.fn();
      await expect(
        client.withRequest(CREDENTIAL_ID, { params: BASE_PARAMS }, callback)
      ).rejects.toThrow(ExecutionCredentialDecryptionError);
      expect(callback).not.toHaveBeenCalled();

      // A binding mismatch on an undecryptable credential must NOT be classified as a repairable decryption error.
      const mismatchError = await client
        .withRequest(CREDENTIAL_ID, { params: { workflowUid: 'wrong-uid' } }, callback)
        .catch((err) => err);
      expect(mismatchError).toBeInstanceOf(ExecutionCredentialError);
      expect(mismatchError).not.toBeInstanceOf(ExecutionCredentialDecryptionError);
    });

    it('selects the right ES or UIAM key through the real EsAndUiamApiKeyStrategy', async () => {
      const coreStart = coreMock.createStart();
      const logger = loggingSystemMock.createLogger();

      const uiamStrategy = new EsAndUiamApiKeyStrategy(ApiKeyType.UIAM, coreStart.security, logger);
      const { client: uiamClient, esoClient: uiamEsoClient } = setupStore({
        apiKeyStrategy: uiamStrategy,
      });

      // Dual ES + UIAM with typeToUse = uiam selects UIAM
      uiamEsoClient.getDecryptedAsInternalUser.mockResolvedValue({
        id: STORED_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        attributes: storedAttributes,
        references: [],
      });
      const uiamAuth = await uiamClient.withRequest(
        CREDENTIAL_ID,
        { params: BASE_PARAMS },
        async (req) => req.headers.authorization
      );
      expect(uiamAuth).toBe('ApiKey essu_uiam_secret');

      // ES-only with typeToUse = uiam falls back to ES
      uiamEsoClient.getDecryptedAsInternalUser.mockResolvedValue({
        id: STORED_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        attributes: {
          ...storedAttributes,
          apiKeys: { createdByUser: false, esKeyId: 'es-id' },
          secrets: { es: { id: 'es-id', encoded: 'ZXMtaWQ6ZXMtc2VjcmV0' } },
        },
        references: [],
      });
      const fallbackEsAuth = await uiamClient.withRequest(
        CREDENTIAL_ID,
        { params: BASE_PARAMS },
        async (req) => req.headers.authorization
      );
      expect(fallbackEsAuth).toBe('ApiKey ZXMtaWQ6ZXMtc2VjcmV0');

      const esStrategy = new EsAndUiamApiKeyStrategy(ApiKeyType.ES, coreStart.security, logger);
      const { client: esClient, esoClient: esEsoClient } = setupStore({
        apiKeyStrategy: esStrategy,
      });

      // Dual ES + UIAM with typeToUse = es selects ES
      esEsoClient.getDecryptedAsInternalUser.mockResolvedValue({
        id: STORED_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        attributes: storedAttributes,
        references: [],
      });
      const esAuth = await esClient.withRequest(
        CREDENTIAL_ID,
        { params: BASE_PARAMS },
        async (req) => req.headers.authorization
      );
      expect(esAuth).toBe('ApiKey ZXMtaWQ6ZXMtc2VjcmV0');

      // UIAM-only with typeToUse = es falls back to UIAM
      esEsoClient.getDecryptedAsInternalUser.mockResolvedValue({
        id: STORED_ID,
        type: EXECUTION_CREDENTIAL_SO_NAME,
        attributes: {
          ...storedAttributes,
          apiKeys: { createdByUser: false, uiamKeyId: 'uiam-id' },
          secrets: { uiam: { id: 'uiam-id', secret: 'essu_uiam_secret', external: false } },
        },
        references: [],
      });
      const fallbackUiamAuth = await esClient.withRequest(
        CREDENTIAL_ID,
        { params: BASE_PARAMS },
        async (req) => req.headers.authorization
      );
      expect(fallbackUiamAuth).toBe('ApiKey essu_uiam_secret');
    });
  });
});
