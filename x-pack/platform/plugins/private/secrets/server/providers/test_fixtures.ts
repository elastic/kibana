/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import axios, { AxiosError } from 'axios';
import type { AxiosAdapter, InternalAxiosRequestConfig } from 'axios';
import { AWS_CREDENTIALS_AUTH_TYPE, AWS_SSM_PROVIDER_TYPE } from '@kbn/secrets';
import type { CreateSecretProviderRequest } from './client_types';
import type { CreateSecretProviderHttpClient } from './http_client';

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
  authType: AWS_CREDENTIALS_AUTH_TYPE,
  config: AWS_SSM_CONFIG,
  credentials: AWS_SSM_CREDENTIALS,
  ...overrides,
});

/** How AWS STS answers `GetCallerIdentity` for an access key it accepts. */
export const AWS_CALLER_IDENTITY_RESPONSE = {
  GetCallerIdentityResponse: {
    GetCallerIdentityResult: {
      Account: '123456789012',
      Arn: 'arn:aws:iam::123456789012:user/kibana',
      UserId: 'AIDACKCEVSQ6C2EXAMPLE',
    },
  },
};

/** Answers every request with a status and a body, as a secret manager would: 400 and above fail the request. */
export const respondWith =
  ({ status = 200, data }: { status?: number; data: unknown }): AxiosAdapter =>
  async (config) => {
    const response = { status, statusText: '', headers: {}, config, data };
    if (status >= 400) {
      throw new AxiosError(
        `Request failed with status code ${status}`,
        AxiosError.ERR_BAD_REQUEST,
        config,
        undefined,
        response
      );
    }
    return response;
  };

/** Clients that send nothing: the adapter answers their requests, which are kept to look at. */
export const createCannedHttp = (
  adapter: AxiosAdapter
): { createHttp: CreateSecretProviderHttpClient; requests: InternalAxiosRequestConfig[] } => {
  const requests: InternalAxiosRequestConfig[] = [];
  return {
    requests,
    createHttp: () =>
      axios.create({
        adapter: async (request) => {
          requests.push(request);
          return adapter(request);
        },
      }),
  };
};
