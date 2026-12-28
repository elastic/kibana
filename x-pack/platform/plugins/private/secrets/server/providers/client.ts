/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  generateSecretProviderId,
  SECRET_PROVIDERS_MAX_PER_SPACE,
  SecretProviderAlreadyExistsError,
  SecretProviderConflictError,
  SecretProviderNotFoundError,
  SecretValidationError,
} from '@kbn/secrets';
import type { SecretProvider } from '@kbn/secrets';
import type { Logger } from '@kbn/logging';
import type { SecretProvidersClient } from './client_types';
import type { CreateSecretProviderHttpClient } from './http_client';
import { SecretProviderRequestError } from './provider_definition';
import { parseSecretProviderConfigAndCredentials, testSecretProvider } from './provider_operations';
import type {
  SecretProvidersStorage,
  StoredSecretProvider,
  VersionedSecretProvider,
} from './storage';
import { validateSecretProviderId, validateSecretProviderLabels } from './validate_provider';

export interface CreateSecretProvidersClientParams {
  /** The secret providers of one space. */
  readonly storage: SecretProvidersStorage;
  /** Returns the client a test of a provider sends its requests with, a new one each time. */
  readonly createHttp: CreateSecretProviderHttpClient;
  readonly logger: Logger;
  /** User profile id recorded as the author of created and updated providers. `null` without one. */
  readonly profileId: string | null;
}

// A space holds at most this many providers, so no more writes than that can find an id taken.
const GENERATED_ID_MAX_ATTEMPTS = SECRET_PROVIDERS_MAX_PER_SPACE;

const withoutCredentials = ({ credentials, ...provider }: StoredSecretProvider): SecretProvider =>
  provider;

/** An empty description means no description. */
const toStoredDescription = (description: string | undefined): string | undefined =>
  description === '' ? undefined : description;

/** Creates the secret providers client of one space. */
export const createSecretProvidersClient = ({
  storage,
  createHttp,
  logger,
  profileId,
}: CreateSecretProvidersClientParams): SecretProvidersClient => {
  const getOrThrow = async (id: string): Promise<VersionedSecretProvider> => {
    const found = await storage.get({ id });
    if (!found) {
      throw new SecretProviderNotFoundError(id);
    }
    return found;
  };

  const getWithCredentialsOrThrow = async (
    id: string
  ): Promise<VersionedSecretProvider<StoredSecretProvider>> => {
    const found = await storage.getWithCredentials({ id });
    if (!found) {
      throw new SecretProviderNotFoundError(id);
    }
    return found;
  };

  // Replacing the credentials does not read the current ones, which may no longer decrypt.
  const readForUpdate = async ({
    id,
    credentials,
  }: {
    id: string;
    credentials: unknown;
  }): Promise<{ existing: SecretProvider; credentials: unknown; version: string }> => {
    if (credentials !== undefined) {
      const { provider, version } = await getOrThrow(id);
      return { existing: provider, credentials, version };
    }
    const { provider, version } = await getWithCredentialsOrThrow(id);
    return { existing: provider, credentials: provider.credentials, version };
  };

  /**
   * Stores a provider under the first free id derived from its name. The ids the space already
   * has are skipped without a write. The write is still what says whether an id is free, so two
   * requests at once cannot both take it, and an id the list left out is found taken.
   */
  const createWithGeneratedId = async ({
    name,
    withId,
  }: {
    name: string;
    withId: (id: string) => StoredSecretProvider;
  }): Promise<StoredSecretProvider> => {
    const takenIds = new Set((await storage.list()).map(({ id }) => id));
    for (let attempt = 0; attempt < GENERATED_ID_MAX_ATTEMPTS; attempt++) {
      const provider = withId(generateSecretProviderId({ name, takenIds }));
      try {
        await storage.create({ provider });
        return provider;
      } catch (error) {
        if (!(error instanceof SecretProviderAlreadyExistsError)) {
          throw error;
        }
        takenIds.add(provider.id);
      }
    }
    throw new SecretValidationError(
      'No free id could be derived from the name of the secret provider. Supply an id.'
    );
  };

  return {
    list: async () => storage.list(),

    create: async ({ id, name, description, type, authType, config, credentials }) => {
      if (id !== undefined) {
        validateSecretProviderId(id);
      }
      validateSecretProviderLabels({ name, description });
      const checked = parseSecretProviderConfigAndCredentials({
        type,
        authType,
        config,
        credentials,
      });

      if ((await storage.count()) >= SECRET_PROVIDERS_MAX_PER_SPACE) {
        throw new SecretValidationError(
          `A space holds at most ${SECRET_PROVIDERS_MAX_PER_SPACE} secret providers. Delete one to create another.`
        );
      }

      const timestamp = new Date().toISOString();
      const withId = (providerId: string): StoredSecretProvider => ({
        ...checked,
        id: providerId,
        name,
        description: toStoredDescription(description),
        createdBy: profileId,
        createdAt: timestamp,
        updatedBy: profileId,
        updatedAt: timestamp,
      });

      if (id === undefined) {
        return withoutCredentials(await createWithGeneratedId({ name, withId }));
      }
      const provider = withId(id);
      await storage.create({ provider });
      return withoutCredentials(provider);
    },

    update: async ({ id, name, description, config, credentials: newCredentials }) => {
      validateSecretProviderId(id);
      if (
        name === undefined &&
        description === undefined &&
        config === undefined &&
        newCredentials === undefined
      ) {
        throw new SecretValidationError(
          'Updating a secret provider needs a name, a description, a config or credentials'
        );
      }
      validateSecretProviderLabels({ name, description });

      const { existing, credentials, version } = await readForUpdate({
        id,
        credentials: newCredentials,
      });
      // An omitted part keeps the current one: changing one must not require sending the others
      // again. The type and the auth type never change, and what is kept is checked again with what
      // replaces the rest.
      const provider: StoredSecretProvider = {
        ...parseSecretProviderConfigAndCredentials({
          type: existing.type,
          authType: existing.authType,
          config: config ?? existing.config,
          credentials,
        }),
        id,
        name: name ?? existing.name,
        description:
          description === undefined ? existing.description : toStoredDescription(description),
        createdBy: existing.createdBy,
        createdAt: existing.createdAt,
        updatedBy: profileId,
        updatedAt: new Date().toISOString(),
      };
      try {
        await storage.replace({ provider, version });
      } catch (error) {
        // A provider deleted meanwhile is reported as missing, not as a conflict.
        if (error instanceof SecretProviderConflictError && !(await storage.get({ id }))) {
          throw new SecretProviderNotFoundError(id);
        }
        throw error;
      }
      return withoutCredentials(provider);
    },

    delete: async ({ id }) => {
      // A malformed id is reported as such, not as a missing provider.
      validateSecretProviderId(id);
      return storage.delete({ id });
    },

    test: async ({ id }) => {
      validateSecretProviderId(id);
      const { provider } = await getWithCredentialsOrThrow(id);
      try {
        await testSecretProvider({ provider, http: createHttp(), logger });
        return { ok: true };
      } catch (error) {
        if (error instanceof SecretProviderRequestError) {
          return { ok: false, message: error.message };
        }
        throw error;
      }
    },
  };
};
