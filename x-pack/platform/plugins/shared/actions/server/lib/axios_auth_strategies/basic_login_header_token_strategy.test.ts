/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

jest.mock('../get_basic_login_header_token');

import { AxiosError, AxiosHeaders } from 'axios';
import type { AxiosInstance, InternalAxiosRequestConfig } from 'axios';
import type { BasicLoginHeaderTokenGetTokenOpts } from '@kbn/connector-specs';
import { loggerMock } from '@kbn/logging-mocks';
import { actionsConfigMock } from '../../actions_config.mock';
import { connectorTokenClientMock } from '../connector_token_client.mock';
import { getBasicLoginHeaderToken } from '../get_basic_login_header_token';
import { BasicLoginHeaderTokenStrategy } from './basic_login_header_token_strategy';
import type { AuthStrategyDeps } from './types';

const mockGetBasicLoginHeaderToken = getBasicLoginHeaderToken as jest.MockedFunction<
  typeof getBasicLoginHeaderToken
>;

const TOKEN_HEADER = 'X-auth-access-token';
const logger = loggerMock.create();
const configurationUtilities = actionsConfigMock.create();
const connectorTokenClient = connectorTokenClientMock.create();

const deps: AuthStrategyDeps = {
  connectorId: 'connector-1',
  secrets: {
    authType: 'basic_login_header_token',
    username: 'api-user',
    password: 'secret',
    loginPath: '/api/fmc_platform/v1/auth/generatetoken',
    tokenHeader: TOKEN_HEADER,
  },
  connectorTokenClient,
  logger,
  configurationUtilities,
};

const opts: BasicLoginHeaderTokenGetTokenOpts = {
  authType: 'basic_login_header_token',
  loginUrl: 'https://fmc.example.com/api/fmc_platform/v1/auth/generatetoken',
  username: 'api-user',
  password: 'secret',
  tokenHeader: TOKEN_HEADER,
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
const installOnRejected = (strategyDeps: AuthStrategyDeps = deps) => {
  const use = jest.fn();
  new BasicLoginHeaderTokenStrategy().installResponseInterceptor(
    { interceptors: { response: { use } } } as unknown as AxiosInstance,
    strategyDeps
  );
  expect(use).toHaveBeenCalledTimes(1);
  const [onFulfilled, onRejected] = use.mock.calls[0];
  expect(onFulfilled).toBeUndefined();
  return onRejected as (error: AxiosError) => Promise<never>;
};

const errorWith = (status: number, sentToken?: string) =>
  new AxiosError(
    `Request failed with status code ${status}`,
    undefined,
    {
      headers: new AxiosHeaders(sentToken ? { [TOKEN_HEADER]: sentToken } : {}),
    } as InternalAxiosRequestConfig,
    undefined,
    { status, statusText: '', headers: {}, config: {} as InternalAxiosRequestConfig, data: {} }
  );

describe('BasicLoginHeaderTokenStrategy', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('getToken', () => {
    it('returns the stored or new token from getBasicLoginHeaderToken', async () => {
      mockGetBasicLoginHeaderToken.mockResolvedValue('the-token');

      await expect(new BasicLoginHeaderTokenStrategy().getToken(opts, deps)).resolves.toBe(
        'the-token'
      );
      expect(mockGetBasicLoginHeaderToken).toHaveBeenCalledWith({
        opts,
        connectorId: 'connector-1',
        connectorTokenClient,
        logger,
        configurationUtilities,
      });
    });

    it('throws for token options of another auth type', async () => {
      await expect(
        new BasicLoginHeaderTokenStrategy().getToken({ authType: 'ears', provider: 'google' }, deps)
      ).rejects.toThrow('BasicLoginHeaderTokenStrategy received non-basic_login_header_token opts');
      expect(mockGetBasicLoginHeaderToken).not.toHaveBeenCalled();
    });
  });

  describe('installResponseInterceptor', () => {
    it('throws without a connector token client', () => {
      expect(() =>
        new BasicLoginHeaderTokenStrategy().installResponseInterceptor(
          { interceptors: { response: { use: jest.fn() } } } as unknown as AxiosInstance,
          { ...deps, connectorTokenClient: undefined }
        )
      ).toThrow('Failed to delete invalid tokens: missing required ConnectorTokenClient.');
    });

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
      const error = errorWith(401, 'token-a');

      await expect(installOnRejected()(error)).rejects.toBe(error);

      expect(connectorTokenClient.deleteConnectorTokens).not.toHaveBeenCalled();
    });

    it('deletes nothing on a 401 when no token is stored', async () => {
      connectorTokenClient.get.mockResolvedValue({ hasErrors: false, connectorToken: null });

      await expect(installOnRejected()(errorWith(401, 'token-a'))).rejects.toBeInstanceOf(
        AxiosError
      );

      expect(connectorTokenClient.deleteConnectorTokens).not.toHaveBeenCalled();
    });

    it.each([400, 403, 404, 409, 429, 500])(
      'keeps the stored token on a %d, which does not mean the session ended',
      async (status) => {
        const error = errorWith(status, 'token-a');

        await expect(installOnRejected()(error)).rejects.toBe(error);

        expect(connectorTokenClient.get).not.toHaveBeenCalled();
        expect(connectorTokenClient.deleteConnectorTokens).not.toHaveBeenCalled();
      }
    );

    it('throws the 401 and logs a warning when the token cannot be deleted', async () => {
      connectorTokenClient.get.mockResolvedValue(storedToken('token-a'));
      connectorTokenClient.deleteConnectorTokens.mockRejectedValueOnce(new Error('unavailable'));
      const error = errorWith(401, 'token-a');

      await expect(installOnRejected()(error)).rejects.toBe(error);

      expect(logger.warn).toHaveBeenCalledWith(
        'Not able to delete the connector token for connectorId: connector-1 due to error: unavailable'
      );
    });
  });
});
