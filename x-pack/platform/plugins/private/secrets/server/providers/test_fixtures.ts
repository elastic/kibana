/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AWS_SSM_PROVIDER_TYPE } from '@kbn/secrets';
import type { CreateSecretProviderRequest } from './client_types';

// The example access key of the AWS documentation, which AWS never accepts.
export const AWS_ACCESS_KEY_ID = 'AKIAIOSFODNN7EXAMPLE';
export const AWS_SECRET_ACCESS_KEY = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';

export const AWS_SSM_CONFIG = { region: 'eu-west-1' };
export const AWS_SSM_CREDENTIALS = {
  accessKeyId: AWS_ACCESS_KEY_ID,
  secretAccessKey: AWS_SECRET_ACCESS_KEY,
};

/** A valid request to create an AWS SSM provider named "AWS Production". */
export const createAwsSsmProviderRequest = (
  overrides: Partial<CreateSecretProviderRequest> = {}
): CreateSecretProviderRequest => ({
  name: 'AWS Production',
  type: AWS_SSM_PROVIDER_TYPE,
  config: AWS_SSM_CONFIG,
  credentials: AWS_SSM_CREDENTIALS,
  ...overrides,
});
