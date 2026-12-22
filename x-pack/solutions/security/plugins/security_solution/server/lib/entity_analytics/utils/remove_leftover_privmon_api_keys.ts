/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */


import type { ISavedObjectsRepository, Logger } from '@kbn/core/server';
import type { InvalidateAPIKeyResult } from '@kbn/core-security-server';
import { SO_PRIVILEGE_MONITORING_API_KEY_TYPE } from '../privilege_monitoring/auth/saved_object';

const PAGE_SIZE = 1000;

interface LegacyApiKeyAttributes {
  id?: string;
}

interface LegacyApiKeyDocument {
  savedObjectId: string;
  namespace: string | undefined;
  apiKeyId: string | undefined;
}

export interface RemoveLeftoverPrivmonApiKeysParams {
  repository: Pick<
    ISavedObjectsRepository,
    'createPointInTimeFinder' | 'delete'
  >;
  invalidateApiKeys: (params: { ids: string[] }) => Promise<InvalidateAPIKeyResult | null>;
  logger: Logger;
  /** API key ids that something else uses, for example Watchlist entity sources. Never invalidated. */
  protectedKeyIds: ReadonlySet<string>;
}

const findLegacyApiKeyDocuments = async (
  repository: RemoveLeftoverPrivmonApiKeysParams['repository']
): Promise<LegacyApiKeyDocument[]> => {
  const documents: LegacyApiKeyDocument[] = [];
  const finder = repository.createPointInTimeFinder<LegacyApiKeyAttributes>({
    type: SO_PRIVILEGE_MONITORING_API_KEY_TYPE,
    namespaces: ['*'],
    perPage: PAGE_SIZE,
    fields: ['id'],
  });

  try {
    for await (const { saved_objects: page } of finder.find()) {
      page.forEach(({ id, namespaces, attributes }) => {
        documents.push({
          savedObjectId: id,
          namespace: namespaces?.[0],
          apiKeyId: attributes.id,
        });
      });
    }
  } finally {
    await finder.close();
  }

  return documents;
};

/**
 * Invalidates the API key that the retired privilege monitoring engine stored in each space, then
 * deletes the saved object that held it, so the type can be removed in a later release. A
 * document is kept when its key could not be invalidated, so the next start retries it. Resolves
 * with the number of keys invalidated and never rejects.
 */
export const removeLeftoverPrivmonApiKeys = async ({
  repository,
  invalidateApiKeys,
  logger,
  protectedKeyIds,
}: RemoveLeftoverPrivmonApiKeysParams): Promise<number> => {
  try {
    const documents = await findLegacyApiKeyDocuments(repository);
    if (documents.length === 0) {
      return 0;
    }

    const idsToInvalidate = [
      ...new Set(
        documents
          .map(({ apiKeyId }) => apiKeyId)
          .filter((apiKeyId): apiKeyId is string => !!apiKeyId && !protectedKeyIds.has(apiKeyId))
      ),
    ];

    let invalidatedIds: string[] = [];
    let keysAreGone = true;
    if (idsToInvalidate.length > 0) {
      const result = await invalidateApiKeys({ ids: idsToInvalidate });
      invalidatedIds = result?.invalidated_api_keys ?? [];
      const alreadyInvalid = result?.previously_invalidated_api_keys ?? [];
      keysAreGone = idsToInvalidate.every(
        (id) => invalidatedIds.includes(id) || alreadyInvalid.includes(id)
      );
    }

    if (!keysAreGone) {
      logger.warn(
        'Some leftover privilege monitoring API keys could not be invalidated; will retry on the next start'
      );
      return invalidatedIds.length;
    }

    await Promise.all(
      documents.map(({ savedObjectId, namespace }) =>
        repository
          .delete(SO_PRIVILEGE_MONITORING_API_KEY_TYPE, savedObjectId, { namespace })
          .catch((error: Error) =>
            logger.warn(
              `Could not delete leftover privilege monitoring API key document ${savedObjectId}: ${error.message}`
            )
          )
      )
    );

    if (invalidatedIds.length > 0) {
      logger.info(
        `Invalidated ${invalidatedIds.length} leftover privilege monitoring API key(s): ${invalidatedIds.join(', ')}`
      );
    }
    return invalidatedIds.length;
  } catch (error) {
    logger.warn(`Could not remove leftover privilege monitoring API keys: ${error.message}`);
    return 0;
  }
};
