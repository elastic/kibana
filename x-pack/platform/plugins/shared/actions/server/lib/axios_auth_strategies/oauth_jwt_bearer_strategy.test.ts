/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

jest.mock('../request_oauth_jwt_token');

import { generateKeyPairSync } from 'crypto';
import type { AxiosInstance } from 'axios';
import jwt from 'jsonwebtoken';
import type { GetTokenOpts } from '@kbn/connector-specs';
import { loggerMock } from '@kbn/logging-mocks';
import { actionsConfigMock } from '../../actions_config.mock';
import { connectorTokenClientMock } from '../connector_token_client.mock';
import { requestOAuthJWTToken } from '../request_oauth_jwt_token';
import { OAuthJwtBearerStrategy } from './oauth_jwt_bearer_strategy';
import type { AuthStrategyDeps } from './types';

const mockRequestToken = jest.mocked(requestOAuthJWTToken);

const TOKEN_URL = 'https://example.service-now.com/oauth_token.do';
const PASSPHRASE = 'passphrase';

const generateKeys = (passphrase?: string) =>
  generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: {
      type: 'pkcs8',
      format: 'pem',
      ...(passphrase ? { cipher: 'aes-256-cbc', passphrase } : {}),
    },
  });

const createDeps = (): AuthStrategyDeps => {
  const connectorTokenClient = connectorTokenClientMock.create();
  connectorTokenClient.get.mockResolvedValue({ hasErrors: false, connectorToken: null });
  return {
    connectorId: 'connector-1',
    secrets: {},
    connectorTokenClient,
    logger: loggerMock.create(),
    configurationUtilities: actionsConfigMock.create(),
  };
};

describe('OAuthJwtBearerStrategy', () => {
  const strategy = new OAuthJwtBearerStrategy();

  beforeEach(() => {
    jest.clearAllMocks();
    mockRequestToken.mockResolvedValue({
      tokenType: 'Bearer',
      accessToken: 'access-token',
      expiresIn: 1800,
    });
  });

  it.each([
    ['without a passphrase', undefined],
    ['with a passphrase', PASSPHRASE],
  ])('exchanges a JWT signed by a private key %s', async (_, passphrase) => {
    const { privateKey, publicKey } = generateKeys(passphrase);
    const deps = createDeps();

    const token = await strategy.getToken(
      {
        authType: 'oauth_jwt_bearer',
        tokenUrl: TOKEN_URL,
        clientId: 'client-id',
        clientSecret: 'client-secret',
        keyId: 'key-id',
        subject: 'kibana@example.com',
        privateKey,
        passphrase,
      },
      deps
    );

    expect(token).toBe('Bearer access-token');
    const [tokenUrl, { assertion, ...params }] = mockRequestToken.mock.calls[0];
    expect(tokenUrl).toBe(TOKEN_URL);
    expect(params).toEqual({ clientId: 'client-id', clientSecret: 'client-secret' });
    expect(
      jwt.verify(assertion, publicKey, { algorithms: ['RS256'], complete: true })
    ).toMatchObject({
      header: { kid: 'key-id' },
      payload: { iss: 'client-id', aud: 'client-id', sub: 'kibana@example.com' },
    });
    expect(deps.connectorTokenClient?.updateOrReplace).toHaveBeenCalledWith(
      expect.objectContaining({ connectorId: 'connector-1', newToken: 'Bearer access-token' })
    );
  });

  it('rejects options of another auth type', async () => {
    const opts: GetTokenOpts = { authType: 'ears', provider: 'slack' };

    await expect(strategy.getToken(opts, createDeps())).rejects.toThrow('oauth_jwt_bearer');
  });

  it('installs the interceptor that deletes invalid tokens', () => {
    const use = jest.fn();
    const client = { interceptors: { response: { use } } } as unknown as AxiosInstance;

    strategy.installResponseInterceptor(client, createDeps());

    expect(use).toHaveBeenCalledTimes(1);
  });
});
