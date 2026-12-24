/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AxiosInstance } from 'axios';
import type { Logger } from '@kbn/logging';
import { SecretValidationError } from '@kbn/secrets';
import type { SecretProviderType } from '@kbn/secrets';
import { secretProviderDefinitions } from './definitions';
import type {
  SecretProviderConfigAndCredentialsOfType,
  SecretProviderConfigOfType,
} from './provider_definition';

/** The type of a provider with the auth type and the config of that type, checked. */
export type SecretProviderTypedConfig = {
  [T in SecretProviderType]: SecretProviderConfigOfType<T>;
}[SecretProviderType];

/** The type of a provider with the auth type, the config and the credentials of that type, checked. */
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
 * Checks the auth type and the config of a provider, as they are stored, with the rules of its
 * type. Throws `SecretValidationError` when the type is not one or the rest is not what the type
 * takes.
 */
export const parseSecretProviderConfig = ({
  type,
  authType,
  config,
}: {
  type: string;
  authType: string;
  config: unknown;
}): SecretProviderTypedConfig =>
  secretProviderDefinitions[getSecretProviderType(type)].parseConfig({ authType, config });

/**
 * Checks the auth type, the config and the credentials of a provider, as a request supplies them
 * or as they are stored, with the rules of its type. Throws `SecretValidationError`, with a
 * message that contains no credential, when the type is not one or the rest is not what the type
 * takes.
 */
export const parseSecretProviderConfigAndCredentials = ({
  type,
  authType,
  config,
  credentials,
}: {
  type: string;
  authType: string;
  config: unknown;
  credentials: unknown;
}): SecretProviderTypedConfigAndCredentials =>
  secretProviderDefinitions[getSecretProviderType(type)].parseConfigAndCredentials({
    authType,
    config,
    credentials,
  });

/**
 * Asks the secret manager of a provider whether it accepts the credentials of the provider.
 * Throws `SecretProviderRequestError` when it refuses them or cannot be reached.
 */
export const testSecretProvider = async <T extends SecretProviderType>({
  provider,
  http,
  logger,
}: {
  provider: SecretProviderConfigAndCredentialsOfType<T>;
  /** Used for this test only: the provider adds to it what signs its requests. */
  http: AxiosInstance;
  logger: Logger;
}): Promise<void> => {
  await secretProviderDefinitions[provider.type].test({ ...provider, http, logger });
};
