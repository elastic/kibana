/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AWS_SSM_PROVIDER_TYPE } from '@kbn/secrets';
import type { SecretProviderType } from '@kbn/secrets';
import { awsSsmProviderDefinition } from './aws_ssm';
import type { SecretProviderDefinition } from './provider_definition';

/** Every type of secret provider with what it can do. A new type is added here and in `@kbn/secrets`. */
export const secretProviderDefinitions: {
  readonly [T in SecretProviderType]: SecretProviderDefinition<T>;
} = {
  [AWS_SSM_PROVIDER_TYPE]: awsSsmProviderDefinition,
};
