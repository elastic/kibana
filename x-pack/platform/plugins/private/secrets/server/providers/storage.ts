/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  SecretProvider,
  SecretProviderCredentialsByType,
  SecretProviderOfType,
  SecretProviderType,
} from '@kbn/secrets';

/** A provider of one type with the credentials it logs in with, which are those of its type. */
export type StoredSecretProviderOfType<T extends SecretProviderType> = SecretProviderOfType<T> & {
  readonly credentials: SecretProviderCredentialsByType[T];
};

/** A provider with its credentials. Never leaves the server. */
export type StoredSecretProvider = {
  [T in SecretProviderType]: StoredSecretProviderOfType<T>;
}[SecretProviderType];

/** A provider as read from storage, with the version to pass back when replacing it. */
export interface VersionedSecretProvider<T extends SecretProvider = SecretProvider> {
  readonly provider: T;
  /** Opaque. Changes on every write. */
  readonly version: string;
}

/**
 * Persistence for the secret providers of one space. A read checks what is stored with the rules
 * of the provider type.
 */
export interface SecretProvidersStorage {
  /**
   * Lists the providers without their credentials, at most `SECRET_PROVIDERS_MAX_PER_SPACE`. A
   * provider stored with a type this Kibana does not have, or with a config that is not that
   * of its type, is left out.
   */
  list(): Promise<SecretProvider[]>;
  /** Counts the providers of the space, including those `list` leaves out. */
  count(): Promise<number>;
  /**
   * Returns the provider without decrypting its credentials, or `undefined` when no provider has
   * this id. Throws when the provider is not stored as its type requires.
   */
  get(params: { id: string }): Promise<VersionedSecretProvider | undefined>;
  /**
   * Returns the provider with its credentials, or `undefined` when no provider has this id.
   * Throws `SecretProviderUndecryptableError` when the credentials no longer decrypt, and when
   * the provider is not stored as its type requires.
   */
  getWithCredentials(params: {
    id: string;
  }): Promise<VersionedSecretProvider<StoredSecretProvider> | undefined>;
  /** Throws `SecretProviderAlreadyExistsError` when the id is taken. */
  create(params: { provider: StoredSecretProvider }): Promise<void>;
  /**
   * Overwrites the whole provider that has the same id. Throws `SecretProviderConflictError`
   * when the provider was written or deleted after `version` was read.
   */
  replace(params: { provider: StoredSecretProvider; version: string }): Promise<void>;
  /** Throws `SecretProviderNotFoundError` when no provider has this id. */
  delete(params: { id: string }): Promise<void>;
}
