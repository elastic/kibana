/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AxiosInstance } from 'axios';
import type { Logger } from '@kbn/logging';
import type { SecretProviderOfType, SecretProviderType } from '@kbn/secrets';
import type { StoredSecretProviderOfType } from './storage';

/** The config of a provider of one type, checked, with the type it is the config of. */
export type SecretProviderConfigOfType<T extends SecretProviderType> = Pick<
  SecretProviderOfType<T>,
  'type' | 'config'
>;

/** The config and the credentials of a provider of one type, checked, with the type they belong to. */
export type SecretProviderConfigAndCredentialsOfType<T extends SecretProviderType> = Pick<
  StoredSecretProviderOfType<T>,
  'type' | 'config' | 'credentials'
>;

/** What a request to the secret manager of a provider needs. */
export interface SecretProviderAccess<T extends SecretProviderType> extends Pick<
  StoredSecretProviderOfType<T>,
  'config' | 'credentials'
> {
  /**
   * Sends the requests of the provider through the proxy and TLS settings of secret providers. A
   * provider never creates a client of its own. The client is created for one operation of one
   * provider, so the provider may add to it the interceptors that sign its requests.
   */
  readonly http: AxiosInstance;
  readonly logger: Logger;
}

/**
 * Thrown when a secret manager refuses or fails a request. The message names the operation and
 * the reason the secret manager gave, and never contains a credential or a value.
 */
export class SecretProviderRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SecretProviderRequestError';
  }
}

/** What one type of secret provider can do. Each provider type implements it in its own folder. */
export interface SecretProviderDefinition<T extends SecretProviderType> {
  readonly type: T;
  /**
   * Checks the config of a provider of this type. Throws `SecretValidationError`, with a message
   * that says what is wrong, when it is not that of the type.
   */
  parseConfig(config: unknown): SecretProviderConfigOfType<T>;
  /**
   * Checks the config and the credentials of a provider of this type. Throws
   * `SecretValidationError`, with a message that contains no credential, when they are not those
   * of the type.
   */
  parseConfigAndCredentials(params: {
    readonly config: unknown;
    readonly credentials: unknown;
  }): SecretProviderConfigAndCredentialsOfType<T>;
  /**
   * Asks the secret manager whether it accepts the credentials. Throws
   * `SecretProviderRequestError` when it refuses them or cannot be reached.
   */
  test(params: SecretProviderAccess<T>): Promise<void>;
}
