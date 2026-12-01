/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IHttpFetchError, ResponseErrorBody } from '@kbn/core-http-browser';
import type {
  CreateSecretParams,
  DeleteSecretParams,
  SecretMetadata,
  SecretsListResponse,
  UpdateSecretParams,
} from '@kbn/secrets';

export type SecretsHttpError = IHttpFetchError<ResponseErrorBody>;

/**
 * Calls the secrets routes of a feature. Each feature implements it for the routes it registers.
 * No call returns the value of a secret.
 */
export interface SecretsApi {
  readonly listSecrets: () => Promise<SecretsListResponse>;
  readonly createSecret: (params: CreateSecretParams) => Promise<SecretMetadata>;
  /** Updates the value of a secret, its description, or both. Its name cannot change. */
  readonly updateSecret: (params: UpdateSecretParams) => Promise<SecretMetadata>;
  readonly deleteSecret: (params: DeleteSecretParams) => Promise<void>;
}

/** The server explains what is wrong with a request, such as a taken name, in its body. */
export const getSecretsErrorMessage = (error: SecretsHttpError): string =>
  error.body?.message ?? error.message;
