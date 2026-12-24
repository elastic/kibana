/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export {
  SECRET_DESCRIPTION_MAX_LENGTH,
  SECRET_NAME_MAX_LENGTH,
  SECRET_PROVIDER_NAME_MAX_LENGTH,
  SECRET_PROVIDERS_MAX_PER_SPACE,
  SECRET_VALUE_MAX_LENGTH,
  SECRET_VALUE_MIN_LENGTH,
  SECRETS_MAX_PER_RESOLVE,
  SECRETS_MAX_PER_SPACE,
} from './src/constants';
export {
  SecretAlreadyExistsError,
  SecretConflictError,
  SecretNotFoundError,
  SecretProviderAlreadyExistsError,
  SecretProviderConflictError,
  SecretProviderNotFoundError,
  SecretProviderUndecryptableError,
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
export {
  AWS_CREDENTIALS_AUTH_TYPE,
  AWS_SSM_ACCESS_KEY_ID_MAX_LENGTH,
  AWS_SSM_AUTH_TYPES,
  AWS_SSM_PROVIDER_TYPE,
  AWS_SSM_REGION_MAX_LENGTH,
  AWS_SSM_SECRET_ACCESS_KEY_MAX_LENGTH,
  isAwsSsmAuthType,
  isSupportedAwsRegion,
} from './src/providers/aws_ssm';
export type {
  AwsSsmAuthType,
  AwsSsmProviderAuth,
  AwsSsmProviderConfig,
  AwsSsmProviderCredentials,
} from './src/providers/aws_ssm';
export type {
  SecretProviderAuthByType,
  SecretProviderConfigByType,
  SecretProviderType,
} from './src/providers/provider_types';
export type {
  DeleteSecretProviderParams,
  SecretProvider,
  SecretProviderOfType,
  SecretProvidersListResponse,
  SecretProviderTestResult,
  TestSecretProviderParams,
} from './src/providers/types';
export {
  generateSecretProviderId,
  isValidSecretProviderId,
  SECRET_PROVIDER_ID_MAX_LENGTH,
  SECRET_PROVIDER_ID_MIN_LENGTH,
} from './src/providers/secret_provider_id';
