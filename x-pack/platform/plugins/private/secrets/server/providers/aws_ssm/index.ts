/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AWS_SSM_PROVIDER_TYPE } from '@kbn/secrets';
import type { SecretProviderDefinition } from '../provider_definition';
import { signAwsRequests, toAwsRequestError } from './aws_request';
import { parseAwsSsmConfig, parseAwsSsmCredentials } from './schemas';

// STS identifies the owner of an access key whatever its permissions are, so the answer says
// whether AWS accepts the key and nothing about what the key may read.
const STS_GET_CALLER_IDENTITY_PARAMS = { Action: 'GetCallerIdentity', Version: '2011-06-15' };

const getStsEndpoint = (region: string): string => `https://sts.${region}.amazonaws.com/`;

export const awsSsmProviderDefinition: SecretProviderDefinition<typeof AWS_SSM_PROVIDER_TYPE> = {
  type: AWS_SSM_PROVIDER_TYPE,

  parseConfig: (config) => ({ type: AWS_SSM_PROVIDER_TYPE, config: parseAwsSsmConfig(config) }),

  parseConfigAndCredentials: ({ config, credentials }) => ({
    type: AWS_SSM_PROVIDER_TYPE,
    config: parseAwsSsmConfig(config),
    credentials: parseAwsSsmCredentials(credentials),
  }),

  test: async ({ config: { region }, credentials, http, logger }) => {
    await signAwsRequests({ http, credentials, logger });

    try {
      await http.get(getStsEndpoint(region), {
        params: STS_GET_CALLER_IDENTITY_PARAMS,
        headers: { Accept: 'application/json' },
      });
    } catch (error) {
      throw toAwsRequestError({ error, operation: 'check the access key' });
    }
  },
};
