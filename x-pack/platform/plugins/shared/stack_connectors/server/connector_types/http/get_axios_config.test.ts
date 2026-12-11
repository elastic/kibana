/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Services } from '@kbn/actions-plugin/server/types';
import { actionsConfigMock } from '@kbn/actions-plugin/server/actions_config.mock';
import type { Logger } from '@kbn/core/server';
import { loggerMock } from '@kbn/logging-mocks';
import { getAxiosConfig } from './get_axios_config';
import type { GetAxiosConfigParams, GetAxiosConfigResponse } from './get_axios_config';
import type { AxiosRequestConfig, AxiosResponse } from 'axios';
import { getOAuthClientCredentialsAccessToken } from '@kbn/actions-plugin/server/lib/get_oauth_client_credentials_access_token';
import { getOAuthPasswordAccessToken } from '@kbn/actions-plugin/server/lib/get_oauth_password_access_token';
import { elasticsearchServiceMock, savedObjectsClientMock } from '@kbn/core/server/mocks';
import { AuthType } from '@kbn/connector-schemas/common/auth';

jest.mock('@kbn/actions-plugin/server/lib/get_oauth_client_credentials_access_token', () => ({
  getOAuthClientCredentialsAccessToken: jest.fn(),
}));

jest.mock('@kbn/actions-plugin/server/lib/get_oauth_password_access_token', () => ({
  getOAuthPasswordAccessToken: jest.fn(),
}));

const createServicesMock = () => {
  const mock: jest.Mocked<
    Services & {
      savedObjectsClient: ReturnType<typeof savedObjectsClientMock.create>;
    }
  > = {
    savedObjectsClient: savedObjectsClientMock.create(),
    scopedClusterClient: elasticsearchServiceMock.createScopedClusterClient().asCurrentUser,
    connectorTokenClient: {
      deleteConnectorTokens: jest.fn(),
    } as unknown as jest.Mocked<Services['connectorTokenClient']>,
  };
  return mock;
};

const createMockAdapter =
  (status: number, data: unknown = {}) =>
  (config: AxiosRequestConfig): Promise<AxiosResponse> =>
    Promise.resolve({
      data,
      status,
      statusText: status === 401 ? 'Unauthorized' : 'OK',
      headers: { 'content-type': 'application/json' },
      config: config as AxiosResponse['config'],
    });

describe('getAxiosConfig', () => {
  const mockedLogger: jest.Mocked<Logger> = loggerMock.create();
  const services: Services = createServicesMock();

  const params: GetAxiosConfigParams = {
    connectorId: 'test-action-id',
    config: {
      authType: AuthType.OAuth2ClientCredentials,
      accessTokenUrl: 'https://example.com/oauth/token',
      clientId: 'test-client-id',
      scope: 'test-scope',
      additionalFields: '{}',
      headers: { 'Content-Type': 'application/json' },
      url: 'https://http.example.com',
      hasAuth: true,
      hasProxyAuth: false,
      proxyUrl: null,
    },
    secrets: {
      clientSecret: 'test-client-secret',
      key: null,
      user: null,
      password: null,
      crt: null,
      pfx: null,
      secretHeaders: null,
      secretQueryParams: null,
      proxyUsername: null,
      proxyPassword: null,
    },
    services,
    configurationUtilities: actionsConfigMock.create(),
    logger: mockedLogger,
  };

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should delete the token when the status is 401 but succeeds', async () => {
    (getOAuthClientCredentialsAccessToken as jest.Mock).mockResolvedValueOnce('fakeToken');

    const config = await getAxiosConfig(params);
    const { axiosInstance } = config[0] as GetAxiosConfigResponse;

    await axiosInstance.get('https://example.com/oauth/token', {
      adapter: createMockAdapter(401),
      validateStatus: () => true,
    });

    expect(services.connectorTokenClient.deleteConnectorTokens).toHaveBeenCalledWith({
      connectorId: 'test-action-id',
      tokenType: 'access_token',
    });
  });

  it('should delete the token when the request fails', async () => {
    (getOAuthClientCredentialsAccessToken as jest.Mock).mockResolvedValueOnce('fakeToken');

    const config = await getAxiosConfig(params);
    const { axiosInstance } = config[0] as GetAxiosConfigResponse;

    await axiosInstance
      .get('https://example.com/oauth/token', {
        adapter: createMockAdapter(401, { error: 'fake_error' }),
      })
      .catch(() => {});

    expect(services.connectorTokenClient.deleteConnectorTokens).toHaveBeenCalledWith({
      connectorId: 'test-action-id',
      tokenType: 'access_token',
    });
  });

  it('does not pass a tokenType when none is configured', async () => {
    (getOAuthClientCredentialsAccessToken as jest.Mock).mockResolvedValueOnce('bearer fakeToken');

    await getAxiosConfig(params);

    expect(getOAuthClientCredentialsAccessToken).toHaveBeenCalledWith(
      expect.objectContaining({ tokenType: undefined })
    );
  });

  it('passes the configured tokenType to the token request', async () => {
    (getOAuthClientCredentialsAccessToken as jest.Mock).mockResolvedValueOnce('Bearer fakeToken');

    const [, error] = await getAxiosConfig({
      ...params,
      config: { ...params.config, tokenType: 'Bearer' },
    });

    expect(error).toBeNull();
    expect(getOAuthClientCredentialsAccessToken).toHaveBeenCalledWith(
      expect.objectContaining({ tokenType: 'Bearer' })
    );
  });

  it('should return error when access token retrieval fails', async () => {
    (getOAuthClientCredentialsAccessToken as jest.Mock).mockRejectedValueOnce(
      new Error('Failed to retrieve access token')
    );

    expect(((await getAxiosConfig(params))[1] as Error).message).toBe(
      'Unable to retrieve/refresh the access token: Failed to retrieve access token'
    );
  });
});

describe('getAxiosConfig with OAuth2 password grant', () => {
  const mockedLogger: jest.Mocked<Logger> = loggerMock.create();
  const services: Services = createServicesMock();

  const params: GetAxiosConfigParams = {
    connectorId: 'test-action-id',
    config: {
      authType: AuthType.OAuth2Password,
      accessTokenUrl: 'https://example.com/oauth/token',
      clientId: undefined,
      scope: undefined,
      additionalFields: null,
      headers: { 'Content-Type': 'application/json' },
      url: 'https://http.example.com',
      hasAuth: true,
      hasProxyAuth: false,
      proxyUrl: null,
    },
    secrets: {
      clientSecret: null,
      key: null,
      user: 'test-user',
      password: 'test-password',
      crt: null,
      pfx: null,
      secretHeaders: null,
      secretQueryParams: null,
      proxyUsername: null,
      proxyPassword: null,
    },
    services,
    configurationUtilities: actionsConfigMock.create(),
    logger: mockedLogger,
  };

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should request the access token using the username and password secrets', async () => {
    (getOAuthPasswordAccessToken as jest.Mock).mockResolvedValueOnce('Bearer fakeToken');

    const [config, error] = await getAxiosConfig(params);

    expect(error).toBeNull();
    expect(getOAuthPasswordAccessToken).toHaveBeenCalledWith(
      expect.objectContaining({
        connectorId: 'test-action-id',
        username: 'test-user',
        password: 'test-password',
        tokenUrl: 'https://example.com/oauth/token',
      })
    );
    expect((config as GetAxiosConfigResponse).headers?.Authorization).toBe('Bearer fakeToken');
  });

  it('passes the configured tokenType to the password token request', async () => {
    (getOAuthPasswordAccessToken as jest.Mock).mockResolvedValueOnce('Bearer fakeToken');

    const [, error] = await getAxiosConfig({
      ...params,
      config: { ...params.config, tokenType: 'Bearer' },
    });

    expect(error).toBeNull();
    expect(getOAuthPasswordAccessToken).toHaveBeenCalledWith(
      expect.objectContaining({ tokenType: 'Bearer' })
    );
  });

  it('should return an error when access token retrieval fails', async () => {
    (getOAuthPasswordAccessToken as jest.Mock).mockRejectedValueOnce(
      new Error('Failed to retrieve access token')
    );

    expect(((await getAxiosConfig(params))[1] as Error).message).toBe(
      'Unable to retrieve/refresh the access token: Failed to retrieve access token'
    );
  });

  it('should return an error when no access token is returned', async () => {
    (getOAuthPasswordAccessToken as jest.Mock).mockResolvedValueOnce(null);

    expect(((await getAxiosConfig(params))[1] as Error).message).toBe(
      'Unable to retrieve new access token'
    );
  });
});
