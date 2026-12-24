/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AxiosInstance } from 'axios';
import type { Logger } from '@kbn/logging';
import type {
  SecretProviderAuthByType,
  SecretProviderOfType,
  SecretProviderType,
} from '@kbn/secrets';

/** The auth type and the config of a provider of one type, checked, with the type they belong to. */
export type SecretProviderConfigOfType<T extends SecretProviderType> = Pick<
  SecretProviderOfType<T>,
  'type' | 'authType' | 'config'
>;

/**
 * The auth type, the config and the credentials of a provider of one type, checked, with the type
 * they belong to.
 */
export type SecretProviderConfigAndCredentialsOfType<T extends SecretProviderType> = Pick<
  SecretProviderOfType<T>,
  'type' | 'config'
> &
  SecretProviderAuthByType[T];

/** What a request to the secret manager of a provider needs. */
export type SecretProviderAccess<T extends SecretProviderType> = Pick<
  SecretProviderOfType<T>,
  'config'
> &
  SecretProviderAuthByType[T] & {
    /**
     * Sends the requests of the provider through the proxy and TLS settings of secret providers. A
     * provider never creates a client of its own. The client is created for one operation of one
     * provider, so the provider may add to it the interceptors that sign its requests.
     */
    readonly http: AxiosInstance;
    readonly logger: Logger;
  };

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
   * Checks the auth type and the config of a provider of this type. Throws
   * `SecretValidationError`, with a message that says what is wrong, when they are not those of
   * the type.
   */
  parseConfig(params: {
    readonly authType: string;
    readonly config: unknown;
  }): SecretProviderConfigOfType<T>;
  /**
   * Checks the auth type, the config and the credentials of a provider of this type: the auth
   * type says which credentials it takes. Throws `SecretValidationError`, with a message that
   * contains no credential, when they are not those of the type.
   */
  parseConfigAndCredentials(params: {
    readonly authType: string;
    readonly config: unknown;
    readonly credentials: unknown;
  }): SecretProviderConfigAndCredentialsOfType<T>;
  /**
   * Asks the secret manager whether it accepts the credentials. Throws
   * `SecretProviderRequestError` when it refuses them or cannot be reached.
   */
  test(params: SecretProviderAccess<T>): Promise<void>;
}
