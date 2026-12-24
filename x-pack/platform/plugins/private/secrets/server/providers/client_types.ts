/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  DeleteSecretProviderParams,
  SecretProvider,
  SecretProviderTestResult,
  SecretProviderType,
  TestSecretProviderParams,
} from '@kbn/secrets';

/**
 * What a caller supplies to create a secret provider: its name, its type, and the auth type, the
 * config and the credentials of that type. The last three are not trusted to be those of the
 * type: the client checks them with the rules of the type.
 */
export interface CreateSecretProviderRequest extends Pick<SecretProvider, 'name' | 'description'> {
  /** Without an id, one is derived from the name. */
  readonly id?: string;
  readonly type: SecretProviderType;
  readonly authType: string;
  readonly config: unknown;
  readonly credentials: unknown;
}

/**
 * What a caller supplies to update the secret provider with this id. An id, a type and an auth
 * type cannot be changed. An omitted name, description, `config` or `credentials` keeps the
 * current one, and an empty description clears it. `config` and `credentials` are each replaced
 * as a whole, and are not trusted to be those of the type of the provider: the client checks
 * them.
 */
export interface UpdateSecretProviderRequest
  extends Pick<SecretProvider, 'id'>, Partial<Pick<SecretProvider, 'name' | 'description'>> {
  readonly config?: unknown;
  readonly credentials?: unknown;
}

/**
 * The secret providers of one space. No operation returns the credentials of a provider.
 */
export interface SecretProvidersClient {
  /**
   * Lists the providers of the space, at most `SECRET_PROVIDERS_MAX_PER_SPACE`. A provider that
   * is stored with a type this Kibana does not have is left out.
   */
  list(): Promise<SecretProvider[]>;
  /**
   * Throws `SecretValidationError` when the provider breaks a rule or the space already holds
   * `SECRET_PROVIDERS_MAX_PER_SPACE` providers, and `SecretProviderAlreadyExistsError` when the
   * space already has a provider with the id the caller supplied.
   */
  create(params: CreateSecretProviderRequest): Promise<SecretProvider>;
  /**
   * Throws `SecretValidationError` when the change breaks a rule or changes nothing,
   * `SecretProviderNotFoundError` when the space has no provider with this id,
   * `SecretProviderUndecryptableError` when the credentials are not replaced and the stored ones
   * no longer decrypt, and `SecretProviderConflictError` when another request changed the
   * provider during the update.
   */
  update(params: UpdateSecretProviderRequest): Promise<SecretProvider>;
  /**
   * Throws `SecretValidationError` when the id breaks a rule, and `SecretProviderNotFoundError`
   * when the space has no provider with this id.
   */
  delete(params: DeleteSecretProviderParams): Promise<void>;
  /**
   * Asks the secret manager of the provider whether it accepts the stored credentials. A refusal,
   * and a secret manager that cannot be reached, are results and not errors. Throws
   * `SecretValidationError` when the id breaks a rule, `SecretProviderNotFoundError` when the
   * space has no provider with this id, and `SecretProviderUndecryptableError` when the stored
   * credentials no longer decrypt.
   */
  test(params: TestSecretProviderParams): Promise<SecretProviderTestResult>;
}
