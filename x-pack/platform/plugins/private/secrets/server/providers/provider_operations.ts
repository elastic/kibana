/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/logging';
import { SecretValidationError } from '@kbn/secrets';
import type { SecretProviderType } from '@kbn/secrets';
import { secretProviderDefinitions } from './definitions';
import { createSecretProviderHttpClient } from './http_client';
import type { SecretProviderNetworkSettings } from './network_settings';
import type {
  SecretProviderConfigAndCredentialsOfType,
  SecretProviderConfigOfType,
} from './provider_definition';

/** The type of a provider with the config of that type, checked. */
export type SecretProviderTypedConfig = {
  [T in SecretProviderType]: SecretProviderConfigOfType<T>;
}[SecretProviderType];

/** The type of a provider with the config and the credentials of that type, checked. */
export type SecretProviderTypedConfigAndCredentials = {
  [T in SecretProviderType]: SecretProviderConfigAndCredentialsOfType<T>;
}[SecretProviderType];

const isSecretProviderType = (type: string): type is SecretProviderType =>
  Object.hasOwn(secretProviderDefinitions, type);

const getSecretProviderType = (type: string): SecretProviderType => {
  if (!isSecretProviderType(type)) {
    throw new SecretValidationError(`Unknown secret provider type "${type}"`);
  }
  return type;
};

/**
 * Checks the config of a provider, as it is stored, with the rules of its type. Throws
 * `SecretValidationError` when the type is not one or the config is not that of the type.
 */
export const parseSecretProviderConfig = ({
  type,
  config,
}: {
  type: string;
  config: unknown;
}): SecretProviderTypedConfig =>
  secretProviderDefinitions[getSecretProviderType(type)].parseConfig(config);

/**
 * Checks the config and the credentials of a provider, as a request supplies them or as they are
 * stored, with the rules of its type. Throws `SecretValidationError`, with a message that
 * contains no credential, when the type is not one or the rest is not what the type takes.
 */
export const parseSecretProviderConfigAndCredentials = ({
  type,
  config,
  credentials,
}: {
  type: string;
  config: unknown;
  credentials: unknown;
}): SecretProviderTypedConfigAndCredentials =>
  secretProviderDefinitions[getSecretProviderType(type)].parseConfigAndCredentials({
    config,
    credentials,
  });

/**
 * Asks the secret manager of a provider whether it accepts the credentials of the provider.
 * Throws `SecretProviderRequestError` when it refuses them or cannot be reached.
 */
export const testSecretProvider = async <T extends SecretProviderType>({
  provider: { type, config, credentials },
  networkSettings,
  logger,
}: {
  provider: SecretProviderConfigAndCredentialsOfType<T>;
  networkSettings: SecretProviderNetworkSettings;
  logger: Logger;
}): Promise<void> => {
  // A client of its own, since the provider adds to it what signs the requests with its credentials.
  const http = createSecretProviderHttpClient({ networkSettings, logger });

  await secretProviderDefinitions[type].test({ config, credentials, http, logger });
};
