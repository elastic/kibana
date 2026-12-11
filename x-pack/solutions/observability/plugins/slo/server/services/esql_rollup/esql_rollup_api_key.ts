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
import type {
  EncryptedSavedObjectsClient,
  EncryptedSavedObjectsPluginStart,
} from '@kbn/encrypted-saved-objects-plugin/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { IllegalArgumentError } from '../../errors';
import { SO_SLO_ESQL_ROLLUP_API_KEY_TYPE } from '../../saved_objects/slo_esql_rollup_api_key';

export interface EsqlRollupApiKey {
  id: string;
  apiKey: string;
}

interface StoredEsqlRollupApiKey {
  sloId: string;
  apiKeyId: string;
  apiKey: string;
}

interface Dependencies {
  apiKeys: CoreStart['security']['authc']['apiKeys'];
  /** internal client including the hidden API key type */
  soClient: SavedObjectsClientContract;
  encryptedSoClient: EncryptedSavedObjectsClient;
  canEncrypt: boolean;
  logger: Logger;
  /** the caller's request, required to grant a key */
  request?: KibanaRequest;
}

/** Builds a fake request authenticated with the API key, to run queries with the key owner's privileges. */
export const getFakeRequestForApiKey = ({ id, apiKey }: EsqlRollupApiKey): KibanaRequest => {
  const fakeRawRequest: FakeRawRequest = {
    headers: {
      authorization: `ApiKey ${Buffer.from(`${id}:${apiKey}`).toString('base64')}`,
    },
    path: '/',
  };
  return kibanaRequestFactory(fakeRawRequest);
};

/** Grants, stores (encrypted), reads and invalidates the API key an ES|QL SLO's rollup queries run with. */
export class EsqlRollupApiKeyService {
  constructor(private deps: Dependencies) {}

  /** Grants a key with the caller's privileges; it is only stored by `store`. */
  async grant(sloId: string): Promise<EsqlRollupApiKey> {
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

  /** Stores the key of the SLO, then invalidates the key it replaces. */
  async store(sloId: string, key: EsqlRollupApiKey): Promise<void> {
    const previousId = await this.getStoredApiKeyId(sloId);
    await this.deps.soClient.create<StoredEsqlRollupApiKey>(
      SO_SLO_ESQL_ROLLUP_API_KEY_TYPE,
      { sloId, apiKeyId: key.id, apiKey: key.apiKey },
      { id: sloId, overwrite: true }
    );
    if (previousId && previousId !== key.id) {
      await this.invalidate(previousId);
    }
  }

  async getDecrypted(sloId: string): Promise<EsqlRollupApiKey | undefined> {
    try {
      const { attributes } =
        await this.deps.encryptedSoClient.getDecryptedAsInternalUser<StoredEsqlRollupApiKey>(
          SO_SLO_ESQL_ROLLUP_API_KEY_TYPE,
          sloId
        );
      return { id: attributes.apiKeyId, apiKey: attributes.apiKey };
    } catch (err) {
      if (SavedObjectsErrorHelpers.isNotFoundError(err)) {
        return undefined;
      }
      throw err;
    }
  }

  async invalidate(apiKeyId: string): Promise<void> {
    try {
      await this.deps.apiKeys.invalidateAsInternalUser({ ids: [apiKeyId] });
    } catch (err) {
      // a key left valid is not worth failing the SLO operation
      this.deps.logger.warn(`Failed to invalidate the ES|QL rollup API key [${apiKeyId}]: ${err}`);
    }
  }

  async invalidateAndDelete(sloId: string): Promise<void> {
    const apiKeyId = await this.getStoredApiKeyId(sloId);
    if (!apiKeyId) {
      return;
    }
    await this.invalidate(apiKeyId);
    try {
      await this.deps.soClient.delete(SO_SLO_ESQL_ROLLUP_API_KEY_TYPE, sloId);
    } catch (err) {
      if (!SavedObjectsErrorHelpers.isNotFoundError(err)) {
        throw err;
      }
    }
  }

  private async getStoredApiKeyId(sloId: string): Promise<string | undefined> {
    try {
      const { attributes } = await this.deps.soClient.get<StoredEsqlRollupApiKey>(
        SO_SLO_ESQL_ROLLUP_API_KEY_TYPE,
        sloId
      );
      return attributes.apiKeyId;
    } catch (err) {
      if (SavedObjectsErrorHelpers.isNotFoundError(err)) {
        return undefined;
      }
      throw err;
    }
  }
}

export const createEsqlRollupApiKeyService = ({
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
}): EsqlRollupApiKeyService =>
  new EsqlRollupApiKeyService({
    apiKeys: coreStart.security.authc.apiKeys,
    // unlike createInternalRepository, this client includes the encryption extension
    soClient: coreStart.savedObjects.getUnsafeInternalClient({
      includedHiddenTypes: [SO_SLO_ESQL_ROLLUP_API_KEY_TYPE],
    }),
    encryptedSoClient: encryptedSavedObjects.getClient({
      includedHiddenTypes: [SO_SLO_ESQL_ROLLUP_API_KEY_TYPE],
    }),
    canEncrypt,
    logger,
    request,
  });
