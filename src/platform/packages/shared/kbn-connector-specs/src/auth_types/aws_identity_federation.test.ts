/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { AxiosHeaders } from 'axios';
import type { AxiosInstance, InternalAxiosRequestConfig } from 'axios';
import type { AuthContext } from '../connector_spec';
import { AwsIdentityFederationAuth, parseAwsTemporaryCredentials } from './aws_identity_federation';

// The jest environment has no Web Crypto; fake the hash/signature primitives.
jest.mock('./aws_crypto_helpers', () => ({
  sha256Hash: jest.fn(async () => 'aa'.repeat(32)),
  calculateAWSA4Signature: jest.fn(async () => 'bb'.repeat(32)),
}));

const SECRET = {
  roleArn: 'arn:aws:iam::123456789012:role/kibana-lambda',
};

const CREDENTIALS = {
  accessKeyId: 'ASIAEXAMPLE',
  secretAccessKey: 'secret',
  sessionToken: 'session-token',
  expiration: '2030-01-01T00:00:00.000Z',
};

type RequestInterceptor = (
  config: InternalAxiosRequestConfig
) => Promise<InternalAxiosRequestConfig>;

async function getInterceptor(ctx: AuthContext): Promise<RequestInterceptor> {
  let interceptor: RequestInterceptor | undefined;
  const axiosInstance = {
    interceptors: {
      request: {
        use: (fn: RequestInterceptor) => {
          interceptor = fn;
        },
      },
    },
  } as unknown as AxiosInstance;
  await AwsIdentityFederationAuth.configure(ctx, axiosInstance, SECRET);
  if (!interceptor) {
    throw new Error('AwsIdentityFederationAuth did not register a request interceptor');
  }
  return interceptor;
}

const lambdaRequest = () =>
  ({
    url: 'https://lambda.us-east-1.amazonaws.com/2015-03-31/functions/',
    method: 'get',
    headers: new AxiosHeaders(),
  }) as unknown as InternalAxiosRequestConfig;

describe('AwsIdentityFederationAuth', () => {
  it('declares a role ARN and no AWS secret', () => {
    expect(AwsIdentityFederationAuth.id).toBe('aws_identity_federation');
    expect(AwsIdentityFederationAuth.schema.safeParse(SECRET).success).toBe(true);
    expect(AwsIdentityFederationAuth.schema.safeParse({ roleArn: 'not-an-arn' }).success).toBe(
      false
    );
    expect(Object.keys(AwsIdentityFederationAuth.schema.shape)).toEqual(['roleArn', 'externalId']);
  });

  it('asks the framework for role credentials and signs with the session token', async () => {
    const getToken = jest.fn(async () => JSON.stringify(CREDENTIALS));
    const interceptor = await getInterceptor({ getToken } as unknown as AuthContext);

    const signed = await interceptor(lambdaRequest());

    expect(getToken).toHaveBeenCalledWith({
      authType: 'aws_identity_federation',
      roleArn: SECRET.roleArn,
      externalId: undefined,
    });
    expect(signed.headers.get('x-amz-security-token')).toBe(CREDENTIALS.sessionToken);
    const authorization = signed.headers.get('Authorization') as string;
    expect(authorization).toContain(`Credential=${CREDENTIALS.accessKeyId}/`);
    expect(authorization).toContain('x-amz-security-token');
  });

  it('resolves credentials on every signed request so refreshed ones are picked up', async () => {
    const getToken = jest.fn(async () => JSON.stringify(CREDENTIALS));
    const interceptor = await getInterceptor({ getToken } as unknown as AuthContext);

    await interceptor(lambdaRequest());
    await interceptor(lambdaRequest());

    expect(getToken).toHaveBeenCalledTimes(2);
  });

  it('leaves non-AWS hosts untouched without asking for credentials', async () => {
    const getToken = jest.fn();
    const interceptor = await getInterceptor({ getToken } as unknown as AuthContext);

    const config = await interceptor({
      url: 'https://example.com/hook',
      method: 'post',
      headers: new AxiosHeaders(),
    } as unknown as InternalAxiosRequestConfig);

    expect(getToken).not.toHaveBeenCalled();
    expect(config.headers.get('Authorization')).toBeUndefined();
  });

  it('fails clearly when the framework returns no credentials', async () => {
    const interceptor = await getInterceptor({
      getToken: async () => null,
    } as unknown as AuthContext);

    await expect(interceptor(lambdaRequest())).rejects.toThrow('no credentials were returned');
  });

  describe('parseAwsTemporaryCredentials', () => {
    it('rejects malformed and incomplete payloads', () => {
      expect(() => parseAwsTemporaryCredentials('nope')).toThrow('not valid JSON');
      expect(() => parseAwsTemporaryCredentials(JSON.stringify({ accessKeyId: 'x' }))).toThrow(
        'incomplete credential set'
      );
    });
  });
});
