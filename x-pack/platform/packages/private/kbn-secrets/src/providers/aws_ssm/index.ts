/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export { isSupportedAwsRegion } from './aws_region';
export {
  AWS_CREDENTIALS_AUTH_TYPE,
  AWS_SSM_AUTH_TYPES,
  AWS_SSM_ACCESS_KEY_ID_MAX_LENGTH,
  AWS_SSM_PROVIDER_TYPE,
  AWS_SSM_REGION_MAX_LENGTH,
  AWS_SSM_SECRET_ACCESS_KEY_MAX_LENGTH,
  isAwsSsmAuthType,
} from './types';
export type {
  AwsSsmAuthType,
  AwsSsmProviderAuth,
  AwsSsmProviderConfig,
  AwsSsmProviderCredentials,
} from './types';
