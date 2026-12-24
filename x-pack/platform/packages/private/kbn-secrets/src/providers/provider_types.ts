/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AWS_SSM_PROVIDER_TYPE, AwsSsmProviderAuth, AwsSsmProviderConfig } from './aws_ssm';

/**
 * The config of each type of secret provider, by type. This and `SecretProviderAuthByType` are
 * the only places that list the provider types: a new type is a new folder and one line in each.
 */
export interface SecretProviderConfigByType {
  readonly [AWS_SSM_PROVIDER_TYPE]: AwsSsmProviderConfig;
}

/** How each type of secret provider authenticates, by type: its auth types with their credentials. */
export interface SecretProviderAuthByType {
  readonly [AWS_SSM_PROVIDER_TYPE]: AwsSsmProviderAuth;
}

/** Which kind of external secret manager a secret provider is. */
export type SecretProviderType = keyof SecretProviderConfigByType;
