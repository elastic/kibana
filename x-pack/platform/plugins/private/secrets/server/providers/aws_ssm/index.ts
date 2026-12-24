/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import { AWS_SSM_PROVIDER_TYPE } from '@kbn/secrets';
import { SecretProviderRequestError } from '../provider_definition';
import type { SecretProviderDefinition } from '../provider_definition';
import { signAwsRequests, toAwsRequestError } from './aws_request';
import { parseAwsSsmAuthType, parseAwsSsmConfig, parseAwsSsmCredentials } from './schemas';

// STS identifies the owner of an access key whatever its permissions are, so the answer says
// whether AWS accepts the key and nothing about what the key may read.
const STS_GET_CALLER_IDENTITY_PARAMS = { Action: 'GetCallerIdentity', Version: '2011-06-15' };

// How AWS STS answers `GetCallerIdentity` when asked for JSON. Checking the shape stops a proxy
// or captive portal returning HTTP 200 from passing the test.
const getCallerIdentityResponseSchema = schema.object(
  {
    GetCallerIdentityResponse: schema.object(
      {
        GetCallerIdentityResult: schema.object(
          {
            Account: schema.string({ minLength: 1 }),
            Arn: schema.string({ minLength: 1 }),
            UserId: schema.string({ minLength: 1 }),
          },
          { unknowns: 'ignore' }
        ),
      },
      { unknowns: 'ignore' }
    ),
  },
  { unknowns: 'ignore' }
);

const isGetCallerIdentityResponse = (data: unknown): boolean => {
  try {
    getCallerIdentityResponseSchema.validate(data);
    return true;
  } catch {
    return false;
  }
};

const getStsEndpoint = (region: string): string =>
  `https://sts.${encodeURIComponent(region)}.amazonaws.com/`;

export const awsSsmProviderDefinition: SecretProviderDefinition<typeof AWS_SSM_PROVIDER_TYPE> = {
  type: AWS_SSM_PROVIDER_TYPE,

  parseConfig: ({ authType, config }) => ({
    type: AWS_SSM_PROVIDER_TYPE,
    authType: parseAwsSsmAuthType(authType),
    config: parseAwsSsmConfig(config),
  }),

  parseConfigAndCredentials: ({ authType, config, credentials }) => ({
    type: AWS_SSM_PROVIDER_TYPE,
    config: parseAwsSsmConfig(config),
    ...parseAwsSsmCredentials({ authType: parseAwsSsmAuthType(authType), credentials }),
  }),

  test: async ({ config: { region }, credentials, http, logger }) => {
    await signAwsRequests({ http, credentials, logger });

    let data: unknown;
    try {
      ({ data } = await http.get<unknown>(getStsEndpoint(region), {
        params: STS_GET_CALLER_IDENTITY_PARAMS,
        headers: { Accept: 'application/json' },
      }));
    } catch (error) {
      throw toAwsRequestError({ error, operation: 'check the access key' });
    }

    if (!isGetCallerIdentityResponse(data)) {
      throw new SecretProviderRequestError(
        'AWS returned an unexpected response when asked to check the access key'
      );
    }
  },
};
