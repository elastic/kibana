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
import type { EncryptedSavedObjectsClient } from '@kbn/encrypted-saved-objects-shared';
import { nodeBuilder } from '@kbn/es-query';
import type {
  ApiKeyFakeRequestSource,
  ApiKeySOFields,
  ApiKeyStrategy,
  InvalidationTarget,
} from '../api_key_strategy';
import {
  MarkApiKeysForInvalidationError,
  markApiKeysForInvalidationStrict,
} from '../api_key_strategy';
import { getUiamApiKeySecret } from '../lib/api_key_utils';
import { EXECUTION_CREDENTIAL_SO_NAME, INVALIDATE_API_KEY_SO_NAME } from '../saved_objects';
import type {
  ExecutionCredentialAttributes,
  ExecutionCredentialSecrets,
} from '../saved_objects/schemas/execution_credential';
import type { TaskInstance } from '../task';
import { buildTaskFakeRequest } from '../task_running/fake_request_factory';
import { ExecutionCredentialDecryptionError } from './decryption_error';
import { ExecutionCredentialError } from './errors';
import type {
  ExecutionCredentialClientContract,
  ExecutionCredentialExpectation,
  ExecutionCredentialMetadata,
  ExecutionCredentialScanOptions,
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

/**
 * Derives an unambiguous, owner-scoped saved-object ID for an `execution-credential`.
 * Percent-encoding `ownerType` guarantees the prefix never contains `:`, preventing
 * collisions across owner types even when both `ownerType` and `id` contain colons.
 */
export const toExecutionCredentialStoredId = (ownerType: string, id: string): string =>
  `${encodeURIComponent(ownerType)}:${id}`;

const validateCredentialId = (id: string): void => {
  if (!id || !id.trim()) {
    throw new ExecutionCredentialError(id, 'credential id must be a non-empty string');
  }
};

const isDefinitiveWriteRejection = (error: unknown): boolean =>
  SavedObjectsErrorHelpers.isConflictError(error as Error) ||
  SavedObjectsErrorHelpers.isNotFoundError(error as Error) ||
  SavedObjectsErrorHelpers.isBadRequestError(error as Error) ||
  SavedObjectsErrorHelpers.isInvalidVersionError(error as Error) ||
  SavedObjectsErrorHelpers.isNotAuthorizedError(error as Error) ||
  SavedObjectsErrorHelpers.isForbiddenError(error as Error) ||
  SavedObjectsErrorHelpers.isRequestEntityTooLargeError(error as Error) ||
  SavedObjectsErrorHelpers.isTooManyRequestsError(error as Error) ||
  SavedObjectsErrorHelpers.isEsCannotExecuteScriptError(error as Error);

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
  ownerType: string,
  params: Readonly<Record<string, unknown>>,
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
    ownerType,
    spaceId,
    params: { ...params },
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

const toFakeRequestSource = (
  attributes: ExecutionCredentialAttributes
): ApiKeyFakeRequestSource => {
  const { apiKeys, secrets } = attributes;
  const esEncoded = secrets?.es?.encoded;
  const uiamSecret = secrets?.uiam?.secret;
  return {
    ...(esEncoded ? { apiKey: esEncoded } : {}),
    ...(uiamSecret ? { uiamApiKey: uiamSecret } : {}),
    ...(apiKeys ? { userScope: { apiKeyCreatedByUser: apiKeys.createdByUser } } : {}),
  };
};

// Kept separate from `apiKeyStrategy.getApiKeyIdsForInvalidation`: tasks overload
// `userScope.apiKeyId` for ES and UIAM-only credentials, whereas `execution-credential`
// stores unencrypted `esKeyId` and `uiamKeyId` independently. Reading them directly preserves
// ES key revocation on undecryptable credentials (where `secrets.es.encoded` is unavailable),
// avoids emitting an ES target for UIAM-only credentials after a strategy rollback, and logs
// an explicit error when a UIAM secret cannot be decrypted.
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
/** Creates an owner-scoped credential client backed by a lazily initialized store. */
export const createExecutionCredentialClient = (
  ownerType: string,
  getStore: () => ExecutionCredentialStore
): ExecutionCredentialClientContract => ({
  scanMetadata: (options) => getStore().scanMetadata(ownerType, options),
  create: async (id, input, opts) => await getStore().create(ownerType, id, input, opts),
  replace: async (id, expected, opts) => await getStore().replace(ownerType, id, expected, opts),
  removeIfExists: async (id) => await getStore().removeIfExists(ownerType, id),
  withRequest: async (id, expected, callback) =>
    await getStore().withRequest(ownerType, id, expected, callback),
});

export class ExecutionCredentialStore {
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

  private async readForMutation(storedId: string) {
    const esoClient = this.assertCanEncrypt();
    try {
      return await esoClient.getDecryptedAsInternalUser<ExecutionCredentialAttributes>(
        EXECUTION_CREDENTIAL_SO_NAME,
        storedId
      );
    } catch (error) {
      // Allow replacing or deleting a credential whose ciphertext can no longer be decrypted
      // (e.g., after an encryption key change); unencrypted metadata (`ownerType`, `params`,
      // `spaceId`, `apiKeys.esKeyId`) remains readable and verifiable.
      if (this.isEncryptionError?.(error as Error)) {
        const undecrypted = await this.credentialSoClient.get<ExecutionCredentialAttributes>(
          EXECUTION_CREDENTIAL_SO_NAME,
          storedId
        );
        // Re-attempt a decrypted read once before falling back to stripped attributes: a
        // concurrent repair between the failed decrypted read and `credentialSoClient.get`
        // could have replaced the undecryptable document with a healthy one whose UIAM secret
        // would otherwise be missing from `undecrypted` and orphaned by the conditional write.
        try {
          return await esoClient.getDecryptedAsInternalUser<ExecutionCredentialAttributes>(
            EXECUTION_CREDENTIAL_SO_NAME,
            storedId
          );
        } catch (retryError) {
          if (this.isEncryptionError?.(retryError as Error)) {
            return undecrypted;
          }
          throw retryError;
        }
      }
      throw error;
    }
  }

  // Both internal clients use `getUnsafeInternalClient` (mirroring `TaskStore`): these are
  // hidden internal Saved Object types accessed outside incoming user requests (e.g.
  // `removeIfExists`, `withRequest`, rollback), and unlike `createInternalRepository` this
  // client runs `SavedObjectsEncryptionExtension` so writes encrypt `secrets` and `uiamApiKey`.
  // Each client only adds the single hidden type it manages; decrypted reads go through
  // `esoClient.getDecryptedAsInternalUser`.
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

  /**
   * Cleans up pre-queued invalidation markers after a rejected conditional write only after
   * verifying that the stored credential is still at `expectedVersion`. A 409 can arise when
   * the Elasticsearch client retries a write whose initial attempt already committed (e.g. after
   * a 502); if the read fails or the version changed, preserving the markers prevents orphaning
   * the replaced API keys.
   */
  private async cleanupQueuedMarkersIfVersionUnchanged(
    id: string,
    storedId: string,
    expectedVersion: string | undefined,
    queuedMarkerIds: string[],
    error: unknown
  ): Promise<void> {
    if (queuedMarkerIds.length === 0 || !expectedVersion || !isDefinitiveWriteRejection(error)) {
      return;
    }

    let currentVersion: string | undefined;
    try {
      const latest = await this.credentialSoClient.get<ExecutionCredentialAttributes>(
        EXECUTION_CREDENTIAL_SO_NAME,
        storedId
      );
      currentVersion = latest.version;
    } catch (readError) {
      this.opts.logger.warn(
        `Could not verify execution credential "${id}" version after rejected mutation; keeping queued invalidation markers: ${(readError as Error).message}`
      );
      return;
    }

    if (currentVersion === expectedVersion) {
      await this.cleanupQueuedMarkers(id, queuedMarkerIds);
    }
  }

  private async queueInvalidationForMutation(
    id: string,
    targets: InvalidationTarget[]
  ): Promise<string[]> {
    try {
      return await markApiKeysForInvalidationStrict(targets, this.invalidationSoClient);
    } catch (error) {
      if (error instanceof MarkApiKeysForInvalidationError && error.createdMarkerIds.length > 0) {
        await this.cleanupQueuedMarkers(id, error.createdMarkerIds);
      }
      throw error;
    }
  }

  private async grantKeys(
    id: string,
    storedId: string,
    ownerType: string,
    opts: ExecutionCredentialWriteOpts
  ): Promise<{ granted: ApiKeySOFields; createdTargets: InvalidationTarget[] }> {
    const createdTargets: InvalidationTarget[] = [];
    const syntheticTask: TaskInstance = {
      id: storedId,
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
      const granted = grantedMap.get(storedId);
      if (!granted || (!granted.apiKey && !granted.uiamApiKey)) {
        throw new Error(`Could not grant API key for execution credential "${id}".`);
      }
      return { granted, createdTargets };
    } catch (error) {
      await this.rollbackCreatedKeys(id, createdTargets);
      throw error;
    }
  }

  public async *scanMetadata(
    ownerType: string,
    { pageSize, maxPages }: ExecutionCredentialScanOptions
  ): AsyncGenerator<readonly ExecutionCredentialMetadata[]> {
    this.assertOwnerRegistered('scan', ownerType);
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
      throw new RangeError('pageSize must be an integer from 1 to 100');
    }
    if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > 100) {
      throw new RangeError('maxPages must be an integer from 1 to 100');
    }
    const prefix = toExecutionCredentialStoredId(ownerType, '');
    const finder = this.credentialSoClient.createPointInTimeFinder<
      Pick<ExecutionCredentialAttributes, 'ownerType' | 'spaceId' | 'params'>
    >({
      type: EXECUTION_CREDENTIAL_SO_NAME,
      filter: nodeBuilder.is(`${EXECUTION_CREDENTIAL_SO_NAME}.attributes.ownerType`, ownerType),
      fields: ['ownerType', 'spaceId', 'params'],
      perPage: pageSize,
      sort: [
        { field: 'updated_at', order: 'asc' },
        { field: '_shard_doc', order: 'asc' },
      ],
    });
    let pages = 0;
    try {
      for await (const { saved_objects: bindings } of finder.find()) {
        if (!bindings.length) break;
        yield bindings.map(({ id, attributes, updated_at: updatedAt }) => {
          if (attributes.ownerType !== ownerType || !id.startsWith(prefix)) {
            throw new ExecutionCredentialError('scan', 'credential does not belong to this owner');
          }
          const localId = id.slice(prefix.length);
          validateCredentialId(localId);
          return { id: localId, spaceId: attributes.spaceId, params: attributes.params, updatedAt };
        });
        if (++pages === maxPages) break;
      }
    } finally {
      await finder.close();
    }
  }

  public async create(
    ownerType: string,
    id: string,
    input: ExecutionCredentialExpectation,
    opts: ExecutionCredentialWriteOpts
  ): Promise<void> {
    this.assertOwnerRegistered(id, ownerType);
    validateCredentialId(id);
    validateExpectedParams(id, input.params);
    this.assertCanEncrypt();

    const storedId = toExecutionCredentialStoredId(ownerType, id);
    const spaceId = opts.request.spaceId || DEFAULT_SPACE_ID;
    const { granted, createdTargets } = await this.grantKeys(id, storedId, ownerType, opts);
    const attributes = toStoredAttributes(ownerType, input.params, spaceId, granted);

    try {
      await this.credentialSoClient.create(EXECUTION_CREDENTIAL_SO_NAME, attributes, {
        id: storedId,
        overwrite: false,
      });
    } catch (error) {
      await this.rollbackCreatedKeys(id, createdTargets);
      throw error;
    }
  }

  public async replace(
    ownerType: string,
    id: string,
    expected: ExecutionCredentialExpectation,
    opts: ExecutionCredentialWriteOpts
  ): Promise<void> {
    this.assertOwnerRegistered(id, ownerType);
    validateCredentialId(id);
    const expectedEntries = validateExpectedParams(id, expected.params);

    const storedId = toExecutionCredentialStoredId(ownerType, id);
    const current = await this.readForMutation(storedId);
    assertStoredMatchesExpected(id, current.attributes, ownerType, expectedEntries);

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
    const queuedMarkerIds = await this.queueInvalidationForMutation(id, previousTargets);

    let granted: ApiKeySOFields;
    let createdTargets: InvalidationTarget[];
    try {
      ({ granted, createdTargets } = await this.grantKeys(id, storedId, ownerType, opts));
    } catch (error) {
      // `update` was never attempted, so `current` is guaranteed unchanged; clean up the markers
      // we just created best-effort.
      await this.cleanupQueuedMarkers(id, queuedMarkerIds);
      throw error;
    }

    // Preserve the full stored binding during rotation; `expected.params` may be a verified subset.
    const nextAttributes = toStoredAttributes(
      current.attributes.ownerType,
      current.attributes.params,
      current.attributes.spaceId,
      granted
    );

    try {
      await this.credentialSoClient.update(EXECUTION_CREDENTIAL_SO_NAME, storedId, nextAttributes, {
        version: current.version,
        mergeAttributes: false,
      });
    } catch (error) {
      await this.rollbackCreatedKeys(id, createdTargets);
      await this.cleanupQueuedMarkersIfVersionUnchanged(
        id,
        storedId,
        current.version,
        queuedMarkerIds,
        error
      );
      throw error;
    }
  }

  public async removeIfExists(ownerType: string, id: string): Promise<void> {
    this.assertOwnerRegistered(id, ownerType);
    validateCredentialId(id);

    const storedId = toExecutionCredentialStoredId(ownerType, id);
    let current;
    try {
      current = await this.readForMutation(storedId);
    } catch (error) {
      if (SavedObjectsErrorHelpers.isNotFoundError(error)) {
        return;
      }
      throw error;
    }

    if (current.attributes.ownerType !== ownerType) {
      throw new ExecutionCredentialError(
        id,
        `expected owner type "${ownerType}" but found "${current.attributes.ownerType}"`
      );
    }

    const targets = getInvalidationTargets(id, current.attributes, this.opts.logger);
    // Queue strictly before deleting so a crash after `delete` cannot orphan keys; while the
    // credential still exists, `invalidate_api_keys_task`'s in-use guard protects live keys.
    const queuedMarkerIds = await this.queueInvalidationForMutation(id, targets);

    try {
      await this.credentialSoClient.delete(EXECUTION_CREDENTIAL_SO_NAME, storedId, {
        version: current.version,
      });
    } catch (error) {
      if (SavedObjectsErrorHelpers.isNotFoundError(error)) {
        return;
      }
      await this.cleanupQueuedMarkersIfVersionUnchanged(
        id,
        storedId,
        current.version,
        queuedMarkerIds,
        error
      );
      throw error;
    }
  }

  public async withRequest<T>(
    ownerType: string,
    id: string,
    expected: ExecutionCredentialExpectation,
    callback: (request: KibanaRequest) => Promise<T>
  ): Promise<T> {
    this.assertOwnerRegistered(id, ownerType);
    validateCredentialId(id);
    const expectedEntries = validateExpectedParams(id, expected.params);
    const esoClient = this.assertCanEncrypt();

    const storedId = toExecutionCredentialStoredId(ownerType, id);
    let current;
    try {
      current = await esoClient.getDecryptedAsInternalUser<ExecutionCredentialAttributes>(
        EXECUTION_CREDENTIAL_SO_NAME,
        storedId
      );
    } catch (error) {
      if (this.isEncryptionError?.(error as Error)) {
        // Verify unencrypted metadata before reporting a repairable decryption error so binding
        // mismatches and storage outages are never misclassified as decryption failures.
        const raw = await this.credentialSoClient.get<ExecutionCredentialAttributes>(
          EXECUTION_CREDENTIAL_SO_NAME,
          storedId
        );
        assertStoredMatchesExpected(id, raw.attributes, ownerType, expectedEntries);
        throw new ExecutionCredentialDecryptionError(id, (error as Error).message);
      }
      throw error;
    }
    assertStoredMatchesExpected(id, current.attributes, ownerType, expectedEntries);

    const apiKey = this.opts.apiKeyStrategy.getApiKeyForFakeRequest(
      toFakeRequestSource(current.attributes),
      {
        recordTelemetry: false,
      }
    );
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
    return await callback(request);
  }
}
