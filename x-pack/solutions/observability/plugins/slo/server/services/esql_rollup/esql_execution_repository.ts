/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FakeRawRequest } from '@kbn/core-http-server';
import { kibanaRequestFactory } from '@kbn/core-http-server-utils';
import type {
  CoreStart,
  KibanaRequest,
  Logger,
  SavedObjectsClientContract,
} from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type {
  EncryptedSavedObjectsClient,
  EncryptedSavedObjectsPluginStart,
} from '@kbn/encrypted-saved-objects-plugin/server';
import { IllegalArgumentError } from '../../errors';
import {
  ESQL_EXECUTION_LAST_ERROR_MAX_LENGTH,
  SO_SLO_ESQL_EXECUTION_TYPE,
  getEsqlExecutionId,
} from '../../saved_objects/slo_esql_execution';

export interface EsqlApiKey {
  id: string;
  apiKey: string;
}

/** Stored attributes of the execution document of one ES|QL SLO revision. */
export interface EsqlExecutionAttributes {
  sloId: string;
  revision: number;
  spaceId: string;
  apiKeyId: string;
  apiKey: string;
  checkpoint?: string;
  lastAttemptAt?: string;
  lastSuccessAt?: string;
  lastError?: string | null;
}

/** The execution document as read without decryption: the API key is stripped. */
export type EsqlExecution = Omit<EsqlExecutionAttributes, 'apiKey'>;

// encrypted and AAD attributes: a partial update changing them makes the document undecryptable
type EsqlExecutionAttributesNotPartiallyUpdatable = 'sloId' | 'revision' | 'apiKeyId' | 'apiKey';

/** Progress attributes written by the rollup task; `lastError: null` clears a previous error. */
export type EsqlExecutionProgress = Partial<
  Omit<EsqlExecutionAttributes, EsqlExecutionAttributesNotPartiallyUpdatable | 'spaceId'>
>;

export interface EsqlExecutionKey {
  sloId: string;
  revision: number;
}

interface Dependencies {
  apiKeys: CoreStart['security']['authc']['apiKeys'];
  /** internal client with the encryption extension, including the hidden execution type */
  soClient: SavedObjectsClientContract;
  encryptedSoClient: EncryptedSavedObjectsClient;
  canEncrypt: boolean;
  logger: Logger;
  /** the caller's request, required to grant a key */
  request?: KibanaRequest;
}

/** Builds a fake request authenticated with the API key, to run queries with the key owner's privileges. */
export const getFakeRequestForApiKey = ({ id, apiKey }: EsqlApiKey): KibanaRequest => {
  const fakeRawRequest: FakeRawRequest = {
    headers: {
      authorization: `ApiKey ${Buffer.from(`${id}:${apiKey}`).toString('base64')}`,
    },
    path: '/',
  };
  return kibanaRequestFactory(fakeRawRequest);
};

const pickProgress = ({
  checkpoint,
  lastAttemptAt,
  lastSuccessAt,
  lastError,
}: EsqlExecutionProgress): EsqlExecutionProgress => ({
  ...(checkpoint !== undefined && { checkpoint }),
  ...(lastAttemptAt !== undefined && { lastAttemptAt }),
  ...(lastSuccessAt !== undefined && { lastSuccessAt }),
  // an error longer than the schema limit would fail the write and hide the failure
  ...(lastError !== undefined && {
    lastError: lastError === null ? null : lastError.slice(0, ESQL_EXECUTION_LAST_ERROR_MAX_LENGTH),
  }),
});

/**
 * Stores the execution document of each ES|QL SLO revision: the API key its rollup queries run
 * with (encrypted) and the rollup progress. Documents are created and deleted by the SLO
 * lifecycle only; the rollup task reads them and updates the progress.
 */
export class EsqlExecutionRepository {
  constructor(private deps: Dependencies) {}

  /** Grants a key with the caller's privileges; it is only stored by `create`. */
  async grantApiKey(sloId: string): Promise<EsqlApiKey> {
    const { apiKeys, canEncrypt, request } = this.deps;
    if (!canEncrypt) {
      throw new IllegalArgumentError(
        'ES|QL SLOs require xpack.encryptedSavedObjects.encryptionKey to be set to store their API key'
      );
    }
    if (!request) {
      throw new Error('Cannot grant an API key without a request');
    }
    const result = await apiKeys.grantAsInternalUser(request, {
      name: `slo-esql-rollup-${sloId}`,
      role_descriptors: {},
      metadata: { managed: true, sloId },
    });
    if (!result) {
      throw new IllegalArgumentError('ES|QL SLOs require API keys to be enabled in Elasticsearch');
    }
    return { id: result.id, apiKey: result.api_key };
  }

  /** Creates the execution document of an SLO revision, without progress. */
  async create(
    { sloId, revision, spaceId }: EsqlExecutionKey & { spaceId: string },
    apiKey: EsqlApiKey
  ): Promise<void> {
    await this.deps.soClient.create<EsqlExecutionAttributes>(
      SO_SLO_ESQL_EXECUTION_TYPE,
      { sloId, revision, spaceId, apiKeyId: apiKey.id, apiKey: apiKey.apiKey },
      { id: getEsqlExecutionId(sloId, revision), overwrite: true }
    );
  }

  /** Returns the found documents keyed by `${sloId}-${revision}`, without the API key. */
  async bulkGet(keys: EsqlExecutionKey[]): Promise<Map<string, EsqlExecution>> {
    const executions = new Map<string, EsqlExecution>();
    if (keys.length === 0) {
      return executions;
    }

    // the encryption extension strips the API key from a plain read
    const { saved_objects: savedObjects } = await this.deps.soClient.bulkGet<EsqlExecution>(
      keys.map(({ sloId, revision }) => ({
        type: SO_SLO_ESQL_EXECUTION_TYPE,
        id: getEsqlExecutionId(sloId, revision),
      }))
    );

    for (const savedObject of savedObjects) {
      if ('error' in savedObject && savedObject.error) {
        continue;
      }
      if ('attributes' in savedObject) {
        executions.set(savedObject.id, savedObject.attributes);
      }
    }

    return executions;
  }

  async getDecryptedApiKey(sloId: string, revision: number): Promise<EsqlApiKey | undefined> {
    try {
      const { attributes } =
        await this.deps.encryptedSoClient.getDecryptedAsInternalUser<EsqlExecutionAttributes>(
          SO_SLO_ESQL_EXECUTION_TYPE,
          getEsqlExecutionId(sloId, revision)
        );
      return { id: attributes.apiKeyId, apiKey: attributes.apiKey };
    } catch (err) {
      if (SavedObjectsErrorHelpers.isNotFoundError(err)) {
        return undefined;
      }
      throw err;
    }
  }

  /**
   * Partially updates the progress attributes only; a document deleted meanwhile (revision reset
   * or SLO deleted) is not recreated.
   */
  async updateProgress(
    sloId: string,
    revision: number,
    progress: EsqlExecutionProgress
  ): Promise<void> {
    try {
      await this.deps.soClient.update<EsqlExecutionProgress>(
        SO_SLO_ESQL_EXECUTION_TYPE,
        getEsqlExecutionId(sloId, revision),
        pickProgress(progress)
      );
    } catch (err) {
      if (SavedObjectsErrorHelpers.isNotFoundError(err)) {
        this.deps.logger.debug(
          `ES|QL execution of SLO [${sloId}] revision [${revision}] no longer exists, progress not saved`
        );
        return;
      }
      throw err;
    }
  }

  async invalidateApiKey(apiKeyId: string): Promise<void> {
    try {
      await this.deps.apiKeys.invalidateAsInternalUser({ ids: [apiKeyId] });
    } catch (err) {
      // a key left valid is not worth failing the SLO operation
      this.deps.logger.warn(`Failed to invalidate the ES|QL rollup API key [${apiKeyId}]: ${err}`);
    }
  }

  /** Invalidates the API key of an SLO revision and deletes its execution document. */
  async invalidateAndDelete(sloId: string, revision: number): Promise<void> {
    const id = getEsqlExecutionId(sloId, revision);
    try {
      const { attributes } = await this.deps.soClient.get<EsqlExecutionAttributes>(
        SO_SLO_ESQL_EXECUTION_TYPE,
        id
      );
      await this.invalidateApiKey(attributes.apiKeyId);
      await this.deps.soClient.delete(SO_SLO_ESQL_EXECUTION_TYPE, id);
    } catch (err) {
      if (!SavedObjectsErrorHelpers.isNotFoundError(err)) {
        throw err;
      }
    }
  }
}

export const createEsqlExecutionRepository = ({
  coreStart,
  encryptedSavedObjects,
  canEncrypt,
  logger,
  request,
}: {
  coreStart: CoreStart;
  encryptedSavedObjects: EncryptedSavedObjectsPluginStart;
  canEncrypt: boolean;
  logger: Logger;
  request?: KibanaRequest;
}): EsqlExecutionRepository =>
  new EsqlExecutionRepository({
    apiKeys: coreStart.security.authc.apiKeys,
    // unlike createInternalRepository, this client includes the encryption extension
    soClient: coreStart.savedObjects.getUnsafeInternalClient({
      includedHiddenTypes: [SO_SLO_ESQL_EXECUTION_TYPE],
    }),
    encryptedSoClient: encryptedSavedObjects.getClient({
      includedHiddenTypes: [SO_SLO_ESQL_EXECUTION_TYPE],
    }),
    canEncrypt,
    logger,
    request,
  });
