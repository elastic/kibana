/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers, SavedObjectsUtils, SPACES_EXTENSION_ID } from '@kbn/core/server';
import type { SavedObjectsClientContract, SavedObjectsServiceStart } from '@kbn/core/server';
import {
  EncryptionError,
  EncryptionErrorOperation,
} from '@kbn/encrypted-saved-objects-plugin/server';
import type {
  EncryptedSavedObjectsClient,
  EncryptedSavedObjectsPluginStart,
} from '@kbn/encrypted-saved-objects-plugin/server';
import type { Logger } from '@kbn/logging';
import {
  SECRET_PROVIDERS_MAX_PER_SPACE,
  SecretProviderAlreadyExistsError,
  SecretProviderConflictError,
  SecretProviderNotFoundError,
  SecretProviderUndecryptableError,
} from '@kbn/secrets';
import type { SecretProvider } from '@kbn/secrets';
import type { SecretProvidersStorage, StoredSecretProvider } from '../providers/storage';
import {
  parseSecretProviderConfig,
  parseSecretProviderConfigAndCredentials,
} from '../providers/provider_operations';
import {
  getSecretProviderSavedObjectId,
  SECRET_PROVIDER_SAVED_OBJECT_TYPE,
} from '../saved_objects/secret_provider_saved_object';
import type { SecretProviderAttributes } from '../saved_objects/secret_provider_saved_object';

export interface CreateSavedObjectsSecretProvidersStorageParams {
  readonly spaceId: string;
  /** Must include the hidden secret provider type and must not apply the spaces extension. */
  readonly savedObjectsClient: Pick<
    SavedObjectsClientContract,
    'create' | 'createPointInTimeFinder' | 'delete' | 'find' | 'get'
  >;
  readonly encryptedClient: Pick<EncryptedSavedObjectsClient, 'getDecryptedAsInternalUser'>;
  readonly logger: Logger;
}

const toMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Thrown for a provider that is not stored as its type requires. Not a mistake of the caller. */
const brokenProviderError = ({ id, error }: { id: string; error: unknown }): Error =>
  new Error(`Secret provider "${id}" is not stored as its type requires: ${toMessage(error)}`);

/** Reads one provider with its version, or `undefined` when no provider has this id. */
const readVersioned = async ({
  id,
  read,
}: {
  id: string;
  read: () => Promise<{ attributes: SecretProviderAttributes; version?: string }>;
}): Promise<{ attributes: SecretProviderAttributes; version: string } | undefined> => {
  try {
    const { attributes, version } = await read();
    if (version === undefined) {
      throw new Error(`Secret provider "${id}" has no version`);
    }
    return { attributes, version };
  } catch (error) {
    if (SavedObjectsErrorHelpers.isNotFoundError(error)) {
      return undefined;
    }
    throw error;
  }
};

/** Creates the storage that keeps the secret providers of one space as encrypted saved objects. */
export const createSavedObjectsSecretProvidersStorage = ({
  spaceId,
  savedObjectsClient,
  encryptedClient,
  logger,
}: CreateSavedObjectsSecretProvidersStorageParams): SecretProvidersStorage => {
  const namespace = SavedObjectsUtils.namespaceStringToId(spaceId);
  const savedObjectIdOf = (id: string): string => getSecretProviderSavedObjectId({ spaceId, id });

  // A read does not verify the type, the auth type and the config of what is stored, so they are
  // checked here.
  const toProvider = ({
    type,
    authType,
    config,
    credentials,
    ...common
  }: SecretProviderAttributes): SecretProvider => ({
    ...common,
    ...parseSecretProviderConfig({ type, authType, config }),
  });

  const toProviderWithCredentials = ({
    type,
    authType,
    config,
    credentials,
    ...common
  }: SecretProviderAttributes): StoredSecretProvider => ({
    ...common,
    ...parseSecretProviderConfigAndCredentials({ type, authType, config, credentials }),
  });

  const decrypt = async (id: string) => {
    try {
      return await encryptedClient.getDecryptedAsInternalUser<SecretProviderAttributes>(
        SECRET_PROVIDER_SAVED_OBJECT_TYPE,
        savedObjectIdOf(id),
        { namespace }
      );
    } catch (error) {
      if (
        error instanceof EncryptionError &&
        error.operation === EncryptionErrorOperation.Decryption
      ) {
        throw new SecretProviderUndecryptableError(id);
      }
      throw error;
    }
  };

  return {
    list: async () => {
      const finder = savedObjectsClient.createPointInTimeFinder<SecretProviderAttributes>({
        type: SECRET_PROVIDER_SAVED_OBJECT_TYPE,
        namespaces: [spaceId],
        perPage: SECRET_PROVIDERS_MAX_PER_SPACE,
      });
      const providers: SecretProvider[] = [];
      try {
        for await (const { saved_objects: page } of finder.find()) {
          for (const { attributes } of page) {
            // One provider that cannot be used, such as one of a type this Kibana does not have,
            // must not hide the others.
            try {
              providers.push(toProvider(attributes));
            } catch (error) {
              logger.warn(
                `Secret provider "${attributes.id}" of space "${spaceId}" is left out of the list: ${toMessage(error)}`
              );
            }
          }
          // Creation stops at the limit, but two creates at once can pass it.
          if (providers.length >= SECRET_PROVIDERS_MAX_PER_SPACE) {
            break;
          }
        }
      } finally {
        await finder.close();
      }
      return providers.slice(0, SECRET_PROVIDERS_MAX_PER_SPACE);
    },

    count: async () => {
      const { total } = await savedObjectsClient.find({
        type: SECRET_PROVIDER_SAVED_OBJECT_TYPE,
        namespaces: [spaceId],
        perPage: 0,
      });
      return total;
    },

    get: async ({ id }) => {
      // A read that does not decrypt never returns the encrypted `credentials`.
      const found = await readVersioned({
        id,
        read: () =>
          savedObjectsClient.get<SecretProviderAttributes>(
            SECRET_PROVIDER_SAVED_OBJECT_TYPE,
            savedObjectIdOf(id),
            { namespace }
          ),
      });
      if (!found) {
        return undefined;
      }
      try {
        return { provider: toProvider(found.attributes), version: found.version };
      } catch (error) {
        throw brokenProviderError({ id, error });
      }
    },

    getWithCredentials: async ({ id }) => {
      const found = await readVersioned({ id, read: () => decrypt(id) });
      if (!found) {
        return undefined;
      }
      try {
        return { provider: toProviderWithCredentials(found.attributes), version: found.version };
      } catch (error) {
        throw brokenProviderError({ id, error });
      }
    },

    create: async ({ provider }) => {
      try {
        await savedObjectsClient.create<StoredSecretProvider>(
          SECRET_PROVIDER_SAVED_OBJECT_TYPE,
          provider,
          { id: savedObjectIdOf(provider.id), namespace, overwrite: false }
        );
      } catch (error) {
        if (SavedObjectsErrorHelpers.isConflictError(error)) {
          throw new SecretProviderAlreadyExistsError(provider.id);
        }
        throw error;
      }
    },

    // A full overwrite encrypts the credentials again: a partial update would corrupt them. The
    // version makes Elasticsearch refuse the write when the provider changed or was deleted since
    // it was read.
    replace: async ({ provider, version }) => {
      try {
        await savedObjectsClient.create<StoredSecretProvider>(
          SECRET_PROVIDER_SAVED_OBJECT_TYPE,
          provider,
          { id: savedObjectIdOf(provider.id), namespace, overwrite: true, version }
        );
      } catch (error) {
        if (SavedObjectsErrorHelpers.isConflictError(error)) {
          throw new SecretProviderConflictError(provider.id);
        }
        throw error;
      }
    },

    delete: async ({ id }) => {
      try {
        await savedObjectsClient.delete(SECRET_PROVIDER_SAVED_OBJECT_TYPE, savedObjectIdOf(id), {
          namespace,
        });
      } catch (error) {
        if (SavedObjectsErrorHelpers.isNotFoundError(error)) {
          throw new SecretProviderNotFoundError(id);
        }
        throw error;
      }
    },
  };
};

export interface CreateSecretProvidersStorageFactoryParams {
  readonly savedObjects: Pick<SavedObjectsServiceStart, 'getUnsafeInternalClient'>;
  readonly encryptedSavedObjects: Pick<EncryptedSavedObjectsPluginStart, 'getClient'>;
  readonly logger: Logger;
}

/** Builds the clients the storage needs once, and returns the storage of a space. */
export const createSecretProvidersStorageFactory = ({
  savedObjects,
  encryptedSavedObjects,
  logger,
}: CreateSecretProvidersStorageFactoryParams): ((params: {
  spaceId: string;
}) => SecretProvidersStorage) => {
  const includedHiddenTypes = [SECRET_PROVIDER_SAVED_OBJECT_TYPE];
  // The storage passes the space of the request on every call. The spaces extension refuses a
  // namespace from the caller, so it is excluded.
  const savedObjectsClient = savedObjects.getUnsafeInternalClient({
    includedHiddenTypes,
    excludedExtensions: [SPACES_EXTENSION_ID],
  });
  const encryptedClient = encryptedSavedObjects.getClient({ includedHiddenTypes });
  return ({ spaceId }) =>
    createSavedObjectsSecretProvidersStorage({
      spaceId,
      savedObjectsClient,
      encryptedClient,
      logger,
    });
};
