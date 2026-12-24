/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  SecretProviderAuthByType,
  SecretProviderConfigByType,
  SecretProviderType,
} from './provider_types';

/** What every secret provider has, whatever its type. */
interface SecretProviderBase {
  /**
   * Unique per space: lowercase letters, digits and hyphens. Immutable, because it is how a
   * provider is referred to.
   */
  readonly id: string;
  /** What people call the provider, such as "AWS Production". Need not be unique. */
  readonly name: string;
  readonly description?: string;
  /**
   * User profile id of the author. `null` when the request had no profile: with an API key, a
   * service account, or security off.
   */
  readonly createdBy: string | null;
  readonly createdAt: string;
  /** User profile id of the last author. `null` when the request had no profile. */
  readonly updatedBy: string | null;
  readonly updatedAt: string;
}

/** A secret provider of one type, with the auth type and the config of that type. */
export interface SecretProviderOfType<T extends SecretProviderType> extends SecretProviderBase {
  readonly type: T;
  /**
   * How the provider authenticates, which says what its credentials are. Stored with every
   * provider, so that a type can gain another way to authenticate without guessing which one an
   * existing provider uses. Immutable, as the type is.
   */
  readonly authType: SecretProviderAuthByType[T]['authType'];
  readonly config: SecretProviderConfigByType[T];
}

/**
 * An external secret manager that a space is set up to reach. A space can have several providers
 * of one type, such as one for production and one for staging. The credentials a provider logs in
 * with are stored encrypted and are never part of it.
 */
export type SecretProvider = {
  [T in SecretProviderType]: SecretProviderOfType<T>;
}[SecretProviderType];

export type DeleteSecretProviderParams = Pick<SecretProvider, 'id'>;

export type TestSecretProviderParams = Pick<SecretProvider, 'id'>;

/** Whether the secret manager of a provider accepted its credentials, and what it said if not. */
export type SecretProviderTestResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly message: string };

/** What a list route returns: the secret providers of the space, without their credentials. */
export interface SecretProvidersListResponse {
  readonly providers: readonly SecretProvider[];
}
