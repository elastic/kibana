/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual } from 'lodash';
import type {
  KibanaRequest,
  Logger,
  SavedObjectsClientContract,
  SavedObjectsServiceStart,
  SecurityServiceStart,
} from '@kbn/core/server';
import { SavedObjectsErrorHelpers, SPACES_EXTENSION_ID } from '@kbn/core/server';
import type { FakeRequestEnricher } from '@kbn/core-security-server';
import { isUiamCredential } from '@kbn/core-security-server';
import { brandSpaceId } from '@kbn/core-spaces-common';
import type { EncryptedSavedObjectsClient } from '@kbn/encrypted-saved-objects-shared';
import type { ApiKeySOFields, ApiKeyStrategy, InvalidationTarget } from '../api_key_strategy';
import { markApiKeysForInvalidationStrict } from '../api_key_strategy';
import { getUiamApiKeySecret } from '../lib/api_key_utils';
import { EXECUTION_CREDENTIAL_SO_NAME, INVALIDATE_API_KEY_SO_NAME } from '../saved_objects';
import type {
  ExecutionCredentialAttributes,
  ExecutionCredentialSecrets,
} from '../saved_objects/schemas/execution_credential';
import type { ConcreteTaskInstance, TaskInstance, TaskUserScope } from '../task';
import { buildTaskFakeRequest } from '../task_running/fake_request_factory';
import { ExecutionCredentialError } from './errors';
import type {
  ExecutionCredentialExpectation,
  ExecutionCredentialStoreContract,
  ExecutionCredentialWriteOpts,
} from './types';

interface ExecutionCredentialStoreOpts {
  savedObjectsService: SavedObjectsServiceStart;
  security: SecurityServiceStart;
  apiKeyStrategy: ApiKeyStrategy;
  logger: Logger;
  registeredOwners: ReadonlySet<string>;
  canEncryptSavedObjects: () => boolean;
  enrichFakeRequest?: FakeRequestEnricher;
}

const DEFAULT_SPACE_ID = 'default';

const validateExpectedParams = (
  id: string,
  params: Readonly<Record<string, unknown>>
): Array<[string, unknown]> => {
  const entries = Object.entries(params);
  if (entries.length === 0) {
    throw new ExecutionCredentialError(id, 'expected params must not be empty');
  }
  const undefinedEntry = entries.find(([, value]) => value === undefined);
  if (undefinedEntry) {
    throw new ExecutionCredentialError(id, `expected param "${undefinedEntry[0]}" must be defined`);
  }
  return entries;
};

const assertStoredMatchesExpected = (
  id: string,
  attributes: ExecutionCredentialAttributes,
  expectedOwnerType: string,
  expectedEntries: Array<[string, unknown]>
): void => {
  if (attributes.ownerType !== expectedOwnerType) {
    throw new ExecutionCredentialError(
      id,
      `expected owner type "${expectedOwnerType}" but found "${attributes.ownerType}"`
    );
  }
  if (attributes.credentialType !== 'api_keys') {
    throw new ExecutionCredentialError(
      id,
      `unsupported credential type "${String(attributes.credentialType)}"`
    );
  }
  const mismatchedEntry = expectedEntries.find(
    ([name, value]) =>
      attributes.params == null ||
      typeof attributes.params !== 'object' ||
      !Object.prototype.hasOwnProperty.call(attributes.params, name) ||
      !isEqual(attributes.params[name], value)
  );
  if (mismatchedEntry !== undefined) {
    throw new ExecutionCredentialError(id, `param "${mismatchedEntry[0]}" doesn't match`);
  }
};

const toStoredAttributes = (
  input: ExecutionCredentialExpectation,
  spaceId: string,
  granted: ApiKeySOFields
): ExecutionCredentialAttributes => {
  const { apiKey, uiamApiKey, userScope } = granted;
  const esId = apiKey && userScope.apiKeyId ? userScope.apiKeyId : undefined;
  const uiamId = uiamApiKey ? userScope.uiamApiKeyId : undefined;
  const uiamSecret = uiamApiKey ? getUiamApiKeySecret(uiamApiKey) : undefined;
  const uiamExternal = userScope.uiamApiKeyExternal === true;

  const secrets: ExecutionCredentialSecrets = {
    ...(apiKey && esId ? { es: { id: esId, encoded: apiKey } } : {}),
    ...(uiamSecret
      ? {
          uiam: {
            ...(uiamId ? { id: uiamId } : {}),
            secret: uiamSecret,
            external: uiamExternal,
          },
        }
      : {}),
  };

  return {
    credentialType: 'api_keys',
    ownerType: input.ownerType,
    spaceId,
    params: { ...input.params },
    apiKeys: {
      createdByUser: userScope.apiKeyCreatedByUser,
      ...(esId ? { esKeyId: esId } : {}),
      ...(uiamId ? { uiamKeyId: uiamId } : {}),
      ...(uiamExternal ? { uiamExternal: true } : {}),
      ...(userScope.userProfileId ? { userProfileId: userScope.userProfileId } : {}),
      ...(userScope.userName ? { userName: userScope.userName } : {}),
    },
    secrets,
  };
};

const toStrategyTaskView = (
  id: string,
  attributes: ExecutionCredentialAttributes
): ConcreteTaskInstance => {
  const { apiKeys, secrets, spaceId, ownerType } = attributes;
  const esEncoded = secrets?.es?.encoded;
  const uiamSecret = secrets?.uiam?.secret;
  const userScope: TaskUserScope | undefined = apiKeys
    ? {
        apiKeyId: apiKeys.esKeyId ?? apiKeys.uiamKeyId ?? '',
        ...(apiKeys.uiamKeyId ? { uiamApiKeyId: apiKeys.uiamKeyId } : {}),
        spaceId: brandSpaceId(spaceId),
        apiKeyCreatedByUser: apiKeys.createdByUser,
        ...(apiKeys.uiamExternal ? { uiamApiKeyExternal: true } : {}),
        ...(apiKeys.userProfileId ? { userProfileId: apiKeys.userProfileId } : {}),
        ...(apiKeys.userName ? { userName: apiKeys.userName } : {}),
      }
    : undefined;

  return {
    id,
    taskType: ownerType,
    params: attributes.params,
    state: {},
    status: 'idle',
    attempts: 0,
    scheduledAt: new Date(0),
    runAt: new Date(0),
    startedAt: null,
    retryAt: null,
    ...(esEncoded ? { apiKey: esEncoded } : {}),
    ...(uiamSecret ? { uiamApiKey: uiamSecret } : {}),
    ...(userScope ? { userScope } : {}),
  } as ConcreteTaskInstance;
};

const getInvalidationTargets = (
  id: string,
  attributes: ExecutionCredentialAttributes,
  logger: Logger
): InvalidationTarget[] => {
  const { apiKeys, secrets } = attributes;
  if (!apiKeys || apiKeys.createdByUser) {
    return [];
  }

  const targets: InvalidationTarget[] = [];
  if (apiKeys.esKeyId) {
    targets.push({ apiKeyId: apiKeys.esKeyId });
  }
  if (apiKeys.uiamKeyId) {
    const uiamSecret = secrets?.uiam?.secret;
    if (!uiamSecret) {
      // Recovery limitation: UIAM revocation requires the API key secret, which is unavailable when
      // the encrypted `secrets` payload could not be decrypted (e.g., after an encryption key change).
      logger.error(
        `UIAM API key "${apiKeys.uiamKeyId}" on execution credential "${id}" cannot be queued for invalidation because its encrypted secret could not be decrypted.`
      );
    } else if (isUiamCredential(uiamSecret)) {
      targets.push({ apiKeyId: apiKeys.uiamKeyId, uiamApiKey: uiamSecret });
    } else {
      logger.error(
        `UIAM API key "${apiKeys.uiamKeyId}" on execution credential "${id}" will not be invalidated because its stored value is not a UIAM credential.`
      );
    }
  }
  return targets;
};

/**
 * Manages `execution-credential` Encrypted Saved Objects using Task Manager's
 * existing API-key strategy, fake-request enricher, and invalidation pipeline.
 */
export class ExecutionCredentialStore implements ExecutionCredentialStoreContract {
  private esoClient?: EncryptedSavedObjectsClient;
  private isEncryptionError?: (error: Error) => boolean;
  private _credentialSoClient?: SavedObjectsClientContract;
  private _invalidationSoClient?: SavedObjectsClientContract;

  constructor(private readonly opts: ExecutionCredentialStoreOpts) {}

  public registerEncryptedSavedObjectsClient(
    client: EncryptedSavedObjectsClient,
    isEncryptionError?: (error: Error) => boolean
  ): void {
    this.esoClient = client;
    this.isEncryptionError = isEncryptionError;
  }

  private async readForMutation(id: string) {
    const esoClient = this.assertCanEncrypt();
    try {
      return await esoClient.getDecryptedAsInternalUser<ExecutionCredentialAttributes>(
        EXECUTION_CREDENTIAL_SO_NAME,
        id
      );
    } catch (error) {
      // Allow replacing or deleting a credential whose ciphertext can no longer be decrypted
      // (e.g., after an encryption key change); unencrypted metadata (`ownerType`, `params`,
      // `spaceId`, `apiKeys.esKeyId`) remains readable and verifiable.
      if (this.isEncryptionError?.(error as Error)) {
        return await this.credentialSoClient.get<ExecutionCredentialAttributes>(
          EXECUTION_CREDENTIAL_SO_NAME,
          id
        );
      }
      throw error;
    }
  }

  private get credentialSoClient(): SavedObjectsClientContract {
    if (!this._credentialSoClient) {
      this._credentialSoClient = this.opts.savedObjectsService.getUnsafeInternalClient({
        includedHiddenTypes: [EXECUTION_CREDENTIAL_SO_NAME],
        excludedExtensions: [SPACES_EXTENSION_ID],
      });
    }
    return this._credentialSoClient;
  }

  private get invalidationSoClient(): SavedObjectsClientContract {
    if (!this._invalidationSoClient) {
      this._invalidationSoClient = this.opts.savedObjectsService.getUnsafeInternalClient({
        includedHiddenTypes: [INVALIDATE_API_KEY_SO_NAME],
      });
    }
    return this._invalidationSoClient;
  }

  private assertOwnerRegistered(id: string, ownerType: string): void {
    if (!this.opts.registeredOwners.has(ownerType)) {
      throw new ExecutionCredentialError(
        id,
        `owner type "${ownerType}" is not registered for execution credentials`
      );
    }
  }

  private assertCanEncrypt(): EncryptedSavedObjectsClient {
    if (!this.esoClient || !this.opts.canEncryptSavedObjects()) {
      throw new Error(
        'Unable to access execution credentials because the Encrypted Saved Objects plugin has not been registered or is missing encryption key.'
      );
    }
    return this.esoClient;
  }

  private async rollbackCreatedKeys(
    id: string,
    createdTargets: InvalidationTarget[]
  ): Promise<void> {
    if (createdTargets.length === 0) {
      return;
    }

    try {
      await markApiKeysForInvalidationStrict(createdTargets, this.invalidationSoClient);
    } catch (rollbackError) {
      const keyIds = createdTargets.map((target) => target.apiKeyId).join(', ');
      this.opts.logger.error(
        `Failed to queue newly minted API keys [${keyIds}] for invalidation while rolling back execution credential "${id}": ${(rollbackError as Error).message}`
      );
    }
  }

  private async cleanupQueuedMarkers(id: string, markerIds: string[]): Promise<void> {
    if (markerIds.length === 0) {
      return;
    }

    await Promise.all(
      markerIds.map(async (markerId) => {
        try {
          await this.invalidationSoClient.delete(INVALIDATE_API_KEY_SO_NAME, markerId);
        } catch (cleanupError) {
          if (!SavedObjectsErrorHelpers.isNotFoundError(cleanupError)) {
            this.opts.logger.warn(
              `Failed to clean up pending invalidation marker "${markerId}" for execution credential "${id}": ${(cleanupError as Error).message}`
            );
          }
        }
      })
    );
  }

  private async grantKeys(
    id: string,
    ownerType: string,
    opts: ExecutionCredentialWriteOpts
  ): Promise<{ granted: ApiKeySOFields; createdTargets: InvalidationTarget[] }> {
    const createdTargets: InvalidationTarget[] = [];
    const syntheticTask: TaskInstance = {
      id,
      taskType: ownerType,
      params: {},
      state: {},
    };

    try {
      const grantedMap = await this.opts.apiKeyStrategy.grantApiKeys(
        [syntheticTask],
        opts.request,
        this.opts.security,
        {
          cloneApiKey: opts.cloneApiKey,
          onApiKeyCreated: (target) => {
            createdTargets.push(target);
          },
        }
      );
      const granted = grantedMap.get(id);
      if (!granted || (!granted.apiKey && !granted.uiamApiKey)) {
        throw new Error(`Could not grant API key for execution credential "${id}".`);
      }
      return { granted, createdTargets };
    } catch (error) {
      await this.rollbackCreatedKeys(id, createdTargets);
      throw error;
    }
  }

  public async create(
    id: string,
    input: ExecutionCredentialExpectation,
    opts: ExecutionCredentialWriteOpts
  ): Promise<void> {
    this.assertOwnerRegistered(id, input.ownerType);
    validateExpectedParams(id, input.params);
    this.assertCanEncrypt();

    const spaceId = opts.request.spaceId || DEFAULT_SPACE_ID;
    const { granted, createdTargets } = await this.grantKeys(id, input.ownerType, opts);
    const attributes = toStoredAttributes(input, spaceId, granted);

    try {
      await this.credentialSoClient.create(EXECUTION_CREDENTIAL_SO_NAME, attributes, {
        id,
        overwrite: false,
      });
    } catch (error) {
      await this.rollbackCreatedKeys(id, createdTargets);
      throw error;
    }
  }

  public async replace(
    id: string,
    expected: ExecutionCredentialExpectation,
    opts: ExecutionCredentialWriteOpts
  ): Promise<void> {
    this.assertOwnerRegistered(id, expected.ownerType);
    const expectedEntries = validateExpectedParams(id, expected.params);

    const current = await this.readForMutation(id);
    assertStoredMatchesExpected(id, current.attributes, expected.ownerType, expectedEntries);

    const requestSpaceId = opts.request.spaceId || DEFAULT_SPACE_ID;
    if (current.attributes.spaceId !== requestSpaceId) {
      throw new ExecutionCredentialError(
        id,
        `expected space "${current.attributes.spaceId}" but got "${requestSpaceId}"`
      );
    }

    const previousTargets = getInvalidationTargets(id, current.attributes, this.opts.logger);
    // Queue previous keys strictly BEFORE minting replacement keys so an unavailable invalidation
    // queue aborts without creating any untracked keys. While `current` remains live,
    // `invalidate_api_keys_task`'s in-use guard on `execution-credential` prevents premature
    // revocation (rollout keeps consumers disabled until mixed-version nodes have upgraded).
    const queuedMarkerIds = await markApiKeysForInvalidationStrict(
      previousTargets,
      this.invalidationSoClient
    );

    let granted: ApiKeySOFields;
    let createdTargets: InvalidationTarget[];
    try {
      ({ granted, createdTargets } = await this.grantKeys(id, expected.ownerType, opts));
    } catch (error) {
      // `update` was never attempted, so `current` is guaranteed unchanged; clean up the markers
      // we just created best-effort.
      await this.cleanupQueuedMarkers(id, queuedMarkerIds);
      throw error;
    }

    // Preserve the full stored binding during rotation; `expected.params` may be a verified subset.
    const nextAttributes = toStoredAttributes(
      {
        ownerType: current.attributes.ownerType,
        params: current.attributes.params,
      },
      current.attributes.spaceId,
      granted
    );

    try {
      await this.credentialSoClient.update(EXECUTION_CREDENTIAL_SO_NAME, id, nextAttributes, {
        version: current.version,
        mergeAttributes: false,
      });
    } catch (error) {
      await this.rollbackCreatedKeys(id, createdTargets);
      throw error;
    }
  }

  public async removeIfExists(
    id: string,
    expected: Pick<ExecutionCredentialExpectation, 'ownerType'>
  ): Promise<void> {
    this.assertOwnerRegistered(id, expected.ownerType);

    let current;
    try {
      current = await this.readForMutation(id);
    } catch (error) {
      if (SavedObjectsErrorHelpers.isNotFoundError(error)) {
        return;
      }
      throw error;
    }

    if (current.attributes.ownerType !== expected.ownerType) {
      throw new ExecutionCredentialError(
        id,
        `expected owner type "${expected.ownerType}" but found "${current.attributes.ownerType}"`
      );
    }

    const targets = getInvalidationTargets(id, current.attributes, this.opts.logger);
    // Queue strictly before deleting so a crash after `delete` cannot orphan keys; while the
    // credential still exists, `invalidate_api_keys_task`'s in-use guard protects live keys.
    await markApiKeysForInvalidationStrict(targets, this.invalidationSoClient);

    try {
      await this.credentialSoClient.delete(EXECUTION_CREDENTIAL_SO_NAME, id, {
        version: current.version,
      });
    } catch (error) {
      if (!SavedObjectsErrorHelpers.isNotFoundError(error)) {
        throw error;
      }
    }
  }

  public async getFakeRequest(
    id: string,
    expected: ExecutionCredentialExpectation
  ): Promise<KibanaRequest> {
    this.assertOwnerRegistered(id, expected.ownerType);
    const expectedEntries = validateExpectedParams(id, expected.params);
    const esoClient = this.assertCanEncrypt();

    const current = await esoClient.getDecryptedAsInternalUser<ExecutionCredentialAttributes>(
      EXECUTION_CREDENTIAL_SO_NAME,
      id
    );
    assertStoredMatchesExpected(id, current.attributes, expected.ownerType, expectedEntries);

    const taskView = toStrategyTaskView(id, current.attributes);
    const apiKey = this.opts.apiKeyStrategy.getApiKeyForFakeRequest(taskView, {
      recordTelemetry: false,
    });
    const { apiKeys, secrets, spaceId } = current.attributes;
    const isExternalUiamKey =
      secrets?.uiam?.external === true && apiKey !== undefined && apiKey === secrets.uiam.secret;
    const request = buildTaskFakeRequest({
      apiKey,
      spaceId,
      userProfileId: apiKeys?.userProfileId,
      userName: apiKeys?.userName,
      uiamApiKeyExternal: isExternalUiamKey || undefined,
      enrichFakeRequest: this.opts.enrichFakeRequest,
    });
    if (!request) {
      throw new ExecutionCredentialError(id, 'the credential has no API key');
    }
    return request;
  }
}
