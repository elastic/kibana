/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UserProfileUserInfo } from '@kbn/core-user-profile-common';
import type { UserProfileAvatarData } from '@kbn/core-user-settings-types';

/** A secret without its value: what list and write operations return. */
export interface SecretMetadata {
  /** Unique per space and lowercase. Immutable, because consumers reference it. */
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

/** What a caller supplies to create a secret. */
export interface CreateSecretParams extends Pick<SecretMetadata, 'name' | 'description'> {
  readonly value: string;
}

/**
 * What a caller supplies to update the value of a secret, its description, or both.
 * An omitted value keeps the current one. An omitted description keeps the current one and
 * an empty one clears it.
 */
export interface UpdateSecretParams extends Pick<SecretMetadata, 'description'> {
  /** The secret to update. A name cannot be changed. */
  readonly name: string;
  readonly value?: string;
}

export type DeleteSecretParams = Pick<SecretMetadata, 'name'>;

/** Who changed a secret, as far as showing it takes: no contact details. */
export interface SecretAuthor {
  /** The user profile id that `createdBy` and `updatedBy` refer to. */
  readonly uid: string;
  readonly user: Pick<UserProfileUserInfo, 'username' | 'full_name'>;
  readonly data: { readonly avatar?: UserProfileAvatarData };
}

/** What a list route returns: the secrets, with their authors resolved once each. */
export interface SecretsListResponse {
  readonly secrets: readonly SecretMetadata[];
  /**
   * Empty unless the caller may manage secrets. An author whose profile could not be resolved
   * is missing.
   */
  readonly authors: readonly SecretAuthor[];
}
