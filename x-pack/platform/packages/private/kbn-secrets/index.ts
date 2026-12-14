/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export {
  SECRET_DESCRIPTION_MAX_LENGTH,
  SECRET_NAME_MAX_LENGTH,
  SECRET_VALUE_MAX_LENGTH,
  SECRET_VALUE_MIN_LENGTH,
  SECRETS_MAX_PER_RESOLVE,
  SECRETS_MAX_PER_SPACE,
} from './src/constants';
export {
  SecretAlreadyExistsError,
  SecretConflictError,
  SecretNotFoundError,
  SecretsUnavailableError,
  SecretUndecryptableError,
  SecretValidationError,
} from './src/errors';
export { isValidSecretName } from './src/secret_name';
export type {
  CreateSecretParams,
  DeleteSecretParams,
  SecretAuthor,
  SecretMetadata,
  SecretsListResponse,
  UpdateSecretParams,
} from './src/types';
