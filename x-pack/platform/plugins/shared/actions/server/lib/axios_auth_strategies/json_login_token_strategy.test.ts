/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

jest.mock('../get_json_login_token');

import { AxiosError, AxiosHeaders } from 'axios';
import type { AxiosInstance, InternalAxiosRequestConfig } from 'axios';
import type { JsonLoginTokenGetTokenOpts } from '@kbn/connector-specs';
import { loggerMock } from '@kbn/logging-mocks';
import { actionsConfigMock } from '../../actions_config.mock';
import { connectorTokenClientMock } from '../connector_token_client.mock';
import { getJsonLoginToken } from '../get_json_login_token';
import { JsonLoginTokenStrategy } from './json_login_token_strategy';
import type { AuthStrategyDeps } from './types';

const mockGetJsonLoginToken = getJsonLoginToken as jest.MockedFunction<typeof getJsonLoginToken>;

const TOKEN_HEADER = 'X-F5-Auth-Token';
const logger = loggerMock.create();
const configurationUtilities = actionsConfigMock.create();
const connectorTokenClient = connectorTokenClientMock.create();

const deps: AuthStrategyDeps = {
  connectorId: 'connector-1',
  secrets: {
    authType: 'json_login_token',
    username: 'api-user',
    password: 'secret',
    loginPath: '/mgmt/shared/authn/login',
    tokenHeader: TOKEN_HEADER,
    loginProviderName: 'tmos',
  },
  connectorTokenClient,
  logger,
  configurationUtilities,
};

const opts: JsonLoginTokenGetTokenOpts = {
  authType: 'json_login_token',
  loginUrl: 'https://bigip.example.com/mgmt/shared/authn/login',
  username: 'api-user',
  password: 'secret',
  loginProviderName: 'tmos',
};

const storedToken = (token: string) => ({
  hasErrors: false,
  connectorToken: {
    id: 'token-1',
    connectorId: 'connector-1',
    tokenType: 'access_token',
    token,
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  },
});

/** The response interceptor's rejection handler, as installed on a mock axios instance. */
const installOnRejected = () => {
  const use = jest.fn();
  new JsonLoginTokenStrategy().installResponseInterceptor(
    { interceptors: { response: { use } } } as unknown as AxiosInstance,
    deps
  );
  return use.mock.calls[0][1] as (error: AxiosError) => Promise<never>;
};

const errorWith = (status: number, sentToken: string) =>
  new AxiosError(
    `Request failed with status code ${status}`,
    undefined,
    { headers: new AxiosHeaders({ [TOKEN_HEADER]: sentToken }) } as InternalAxiosRequestConfig,
    undefined,
    { status, statusText: '', headers: {}, config: {} as InternalAxiosRequestConfig, data: {} }
  );

describe('JsonLoginTokenStrategy', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('getToken', () => {
    it('returns the stored or new token from getJsonLoginToken', async () => {
      mockGetJsonLoginToken.mockResolvedValue('the-token');

      await expect(new JsonLoginTokenStrategy().getToken(opts, deps)).resolves.toBe('the-token');
      expect(mockGetJsonLoginToken).toHaveBeenCalledWith({
        opts,
        connectorId: 'connector-1',
        connectorTokenClient,
        logger,
        configurationUtilities,
      });
    });

    it('throws for token options of another auth type', async () => {
      await expect(
        new JsonLoginTokenStrategy().getToken(
          { ...opts, authType: 'basic_login_header_token', tokenHeader: TOKEN_HEADER },
          deps
        )
      ).rejects.toThrow('JsonLoginTokenStrategy received non-json_login_token opts');
      expect(mockGetJsonLoginToken).not.toHaveBeenCalled();
    });
  });

  describe('installResponseInterceptor', () => {
    it('drops the stored token when the server rejects it with a 401, and throws the 401', async () => {
      connectorTokenClient.get.mockResolvedValue(storedToken('token-a'));
      const error = errorWith(401, 'token-a');

      await expect(installOnRejected()(error)).rejects.toBe(error);

      expect(connectorTokenClient.deleteConnectorTokens).toHaveBeenCalledWith({
        connectorId: 'connector-1',
      });
    });

    it('keeps a stored token that another execution has already replaced', async () => {
      connectorTokenClient.get.mockResolvedValue(storedToken('token-b'));

      await expect(installOnRejected()(errorWith(401, 'token-a'))).rejects.toBeInstanceOf(
        AxiosError
      );

      expect(connectorTokenClient.deleteConnectorTokens).not.toHaveBeenCalled();
    });

    it.each([400, 403, 404, 409, 500])('keeps the stored token on a %d', async (status) => {
      await expect(installOnRejected()(errorWith(status, 'token-a'))).rejects.toBeInstanceOf(
        AxiosError
      );

      expect(connectorTokenClient.deleteConnectorTokens).not.toHaveBeenCalled();
    });
  });
});
