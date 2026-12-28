/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import axios, { AxiosError } from 'axios';
import type { AxiosAdapter, InternalAxiosRequestConfig } from 'axios';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { AWS_SSM_PROVIDER_TYPE, SecretValidationError } from '@kbn/secrets';
import { awsSsmProviderDefinition } from '.';
import { SecretProviderRequestError } from '../provider_definition';
import {
  AWS_ACCESS_KEY_ID as ACCESS_KEY_ID,
  AWS_SECRET_ACCESS_KEY as SECRET_ACCESS_KEY,
  AWS_SSM_CONFIG as CONFIG,
  AWS_SSM_CREDENTIALS as CREDENTIALS,
} from '../test_fixtures';

const { parseConfig, parseConfigAndCredentials, test: testProvider } = awsSsmProviderDefinition;

/** The message of the error a function throws. */
const messageOf = (run: () => unknown): string => {
  try {
    run();
  } catch (error) {
    return String(error);
  }
  throw new Error('The function did not throw');
};

describe('awsSsmProviderDefinition', () => {
  describe('parseConfig', () => {
    it('returns the auth type and the config with their type', () => {
      expect(parseConfig({ authType: 'aws_credentials', config: CONFIG })).toEqual({
        type: AWS_SSM_PROVIDER_TYPE,
        authType: 'aws_credentials',
        config: CONFIG,
      });
    });

    it('refuses an auth type the type does not have', () => {
      const parse = () => parseConfig({ authType: 'aws_iam_role', config: CONFIG });

      expect(parse).toThrow(SecretValidationError);
      expect(parse).toThrow(/AWS SSM provider auth type/);
    });

    it.each([
      ['no Region', {}],
      ['a Region that is not a string', { region: 1 }],
      ['a Region of China', { region: 'cn-north-1' }],
      ['a Region that is a host', { region: 'eu-west-1.evil.example' }],
      ['a field the type does not have', { region: 'eu-west-1', endpoint: 'https://evil.example' }],
      ['something that is not an object', 'eu-west-1'],
    ])('refuses %s', (_, config) => {
      const parse = () => parseConfig({ authType: 'aws_credentials', config });

      expect(parse).toThrow(SecretValidationError);
      expect(parse).toThrow(/AWS SSM provider config/);
    });
  });

  describe('parseConfigAndCredentials', () => {
    it('returns the auth type, the config and the credentials with their type', () => {
      expect(
        parseConfigAndCredentials({
          authType: 'aws_credentials',
          config: CONFIG,
          credentials: CREDENTIALS,
        })
      ).toEqual({
        type: AWS_SSM_PROVIDER_TYPE,
        authType: 'aws_credentials',
        config: CONFIG,
        credentials: CREDENTIALS,
      });
    });

    it.each([
      ['no credentials', undefined],
      ['no secret access key', { accessKeyId: ACCESS_KEY_ID }],
      ['an empty access key id', { accessKeyId: '', secretAccessKey: SECRET_ACCESS_KEY }],
      [
        'a secret access key that is not a string',
        { accessKeyId: ACCESS_KEY_ID, secretAccessKey: 1 },
      ],
      [
        'a secret access key that is too long',
        { accessKeyId: ACCESS_KEY_ID, secretAccessKey: SECRET_ACCESS_KEY.repeat(10) },
      ],
      ['a field the type does not have', { ...CREDENTIALS, sessionToken: 'token' }],
    ])('refuses %s, without a credential in the message', (_, credentials) => {
      const parse = () =>
        parseConfigAndCredentials({ authType: 'aws_credentials', config: CONFIG, credentials });

      expect(parse).toThrow(SecretValidationError);
      expect(parse).toThrow(/AWS SSM provider credentials/);
      expect(messageOf(parse)).not.toContain(SECRET_ACCESS_KEY);
    });

    it('refuses a config that is not that of the type', () => {
      expect(() =>
        parseConfigAndCredentials({
          authType: 'aws_credentials',
          config: {},
          credentials: CREDENTIALS,
        })
      ).toThrow(/AWS SSM provider config/);
    });
  });

  describe('test', () => {
    const setup = (adapter: AxiosAdapter) => {
      const requests: InternalAxiosRequestConfig[] = [];
      const http = axios.create({
        adapter: async (request) => {
          requests.push(request);
          return adapter(request);
        },
      });
      return {
        requests,
        run: () =>
          testProvider({
            authType: 'aws_credentials',
            config: CONFIG,
            credentials: CREDENTIALS,
            http,
            logger: loggingSystemMock.createLogger(),
          }),
      };
    };

    const acceptedWith =
      (data: unknown): AxiosAdapter =>
      async (config) => ({
        data,
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      });

    const accepted = acceptedWith({
      GetCallerIdentityResponse: {
        GetCallerIdentityResult: {
          Account: '123456789012',
          Arn: 'arn:aws:iam::123456789012:user/kibana',
          UserId: 'AIDAEXAMPLE',
        },
      },
    });

    const refusedWith =
      ({ status, data }: { status: number; data: unknown }): AxiosAdapter =>
      async (config) => {
        throw new AxiosError('Request failed', AxiosError.ERR_BAD_REQUEST, config, undefined, {
          data,
          status,
          statusText: 'Refused',
          headers: {},
          config,
        });
      };

    it('asks STS of the Region who the access key belongs to, with a signed request', async () => {
      const { run, requests } = setup(accepted);

      await expect(run()).resolves.toBeUndefined();

      expect(requests).toHaveLength(1);
      const [{ url, method, headers }] = requests;
      expect(method).toBe('get');
      expect(url).toContain('https://sts.eu-west-1.amazonaws.com/');
      expect(url).toContain('Action=GetCallerIdentity');
      expect(headers.get('Authorization')).toEqual(
        expect.stringContaining(`AWS4-HMAC-SHA256 Credential=${ACCESS_KEY_ID}/`)
      );
      expect(headers.get('Authorization')).toEqual(
        expect.stringContaining('/eu-west-1/sts/aws4_request')
      );
      expect(JSON.stringify(headers)).not.toContain(SECRET_ACCESS_KEY);
    });

    it('fails when an HTTP 200 answer is not a GetCallerIdentity response', async () => {
      const unexpectedBodies: readonly unknown[] = [
        '<html>Login required</html>',
        {},
        { GetCallerIdentityResponse: {} },
        {
          GetCallerIdentityResponse: {
            GetCallerIdentityResult: { Account: '', Arn: 'arn', UserId: 'id' },
          },
        },
      ];

      for (const data of unexpectedBodies) {
        const { run } = setup(acceptedWith(data));
        await expect(run()).rejects.toThrow(
          new SecretProviderRequestError(
            'AWS returned an unexpected response when asked to check the access key'
          )
        );
      }
    });

    it('fails with the reason AWS gives when it refuses the access key', async () => {
      const { run } = setup(
        refusedWith({
          status: 403,
          data: {
            Error: {
              Code: 'InvalidClientTokenId',
              Message: 'The security token included in the request is invalid.',
              Type: 'Sender',
            },
          },
        })
      );

      const failure = run();

      await expect(failure).rejects.toThrow(SecretProviderRequestError);
      await expect(failure).rejects.toThrow(
        'AWS refused to check the access key with status 403 (InvalidClientTokenId: The security token included in the request is invalid.)'
      );
    });

    it('fails with the status alone when the answer is not one of AWS', async () => {
      const { run } = setup(refusedWith({ status: 407, data: '<html>Proxy says no</html>' }));

      await expect(run()).rejects.toThrow(
        new SecretProviderRequestError('AWS refused to check the access key with status 407')
      );
    });

    it('cuts a long reason short', async () => {
      const { run } = setup(
        refusedWith({ status: 400, data: { Error: { Code: 'Long', Message: 'm'.repeat(5000) } } })
      );

      await expect(run()).rejects.toThrow(
        new SecretProviderRequestError(
          `AWS refused to check the access key with status 400 (Long: ${'m'.repeat(294)})`
        )
      );
    });

    it('fails with the cause when AWS cannot be reached', async () => {
      const { run } = setup(async (config) => {
        throw new AxiosError('connect ECONNREFUSED 127.0.0.1:9', 'ECONNREFUSED', config);
      });

      const failure = run();

      await expect(failure).rejects.toThrow(SecretProviderRequestError);
      await expect(failure).rejects.toThrow(
        'AWS could not be reached to check the access key: ECONNREFUSED'
      );
    });

    it('throws a failure that does not come from the request as it is', async () => {
      const bug = new TypeError('a bug');
      const { run } = setup(async () => {
        throw bug;
      });

      await expect(run()).rejects.toBe(bug);
    });
  });
});
