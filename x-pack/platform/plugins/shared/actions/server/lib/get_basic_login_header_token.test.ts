/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import http from 'http';
import type { AddressInfo } from 'net';
import axios, { AxiosError } from 'axios';
import { loggerMock } from '@kbn/logging-mocks';
import type { BasicLoginHeaderTokenGetTokenOpts } from '@kbn/connector-specs';
import { actionsConfigMock } from '../actions_config.mock';
import { connectorTokenClientMock } from './connector_token_client.mock';
import {
  BASIC_LOGIN_HEADER_TOKEN_LIFETIME_SEC,
  getBasicLoginHeaderToken,
} from './get_basic_login_header_token';
import * as axiosUtils from './axios_utils';

const TOKEN = '0b8c9a6e-1f2d-4e3c-9a8b-7c6d5e4f3a21';
const LOGIN_PATH = '/api/fmc_platform/v1/auth/generatetoken';
const TOKEN_HEADER = 'X-auth-access-token';
const USERNAME = 'canary-user-5e1d';
const PASSWORD = 'canary-pass-9c2f';
const BASIC = `Basic ${Buffer.from(`${USERNAME}:${PASSWORD}`).toString('base64')}`;

interface Reply {
  status: number;
  headers?: Record<string, string>;
}

describe('getBasicLoginHeaderToken', () => {
  let server: http.Server;
  let baseUrl: string;
  let received: Array<{ method?: string; url?: string; authorization?: string }>;
  let answer: () => Reply;
  const logger = loggerMock.create();
  const configurationUtilities = actionsConfigMock.create();
  const connectorTokenClient = connectorTokenClientMock.create();

  const opts = (extra: Partial<BasicLoginHeaderTokenGetTokenOpts> = {}) => ({
    authType: 'basic_login_header_token' as const,
    loginUrl: `${baseUrl}${LOGIN_PATH}`,
    username: USERNAME,
    password: PASSWORD,
    tokenHeader: TOKEN_HEADER,
    ...extra,
  });

  const getToken = (extra: Partial<BasicLoginHeaderTokenGetTokenOpts> = {}, withStore = true) =>
    getBasicLoginHeaderToken({
      opts: opts(extra),
      connectorId: 'connector-1',
      connectorTokenClient: withStore ? connectorTokenClient : undefined,
      logger,
      configurationUtilities,
    });

  const logged = () =>
    JSON.stringify(
      Object.values(logger).flatMap((fn) => (jest.isMockFunction(fn) ? fn.mock.calls : []))
    );

  const defaultAdapter = axios.defaults.adapter;

  beforeAll(async () => {
    // The Node HTTP adapter, as in Kibana (the jsdom test environment would pick XHR).
    axios.defaults.adapter = 'http';
    server = http.createServer((req, res) => {
      received.push({ method: req.method, url: req.url, authorization: req.headers.authorization });
      const { status, headers } = answer();
      res.writeHead(status, headers);
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    axios.defaults.adapter = defaultAdapter;
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    jest.clearAllMocks();
    received = [];
    answer = () => ({ status: 204, headers: { [TOKEN_HEADER]: TOKEN } });
    connectorTokenClient.get.mockResolvedValue({ hasErrors: false, connectorToken: null });
  });

  it('signs in with HTTP Basic, returns the header token and stores it for the next executions', async () => {
    await expect(getToken()).resolves.toBe(TOKEN);

    expect(received).toEqual([{ method: 'POST', url: LOGIN_PATH, authorization: BASIC }]);
    expect(connectorTokenClient.get).toHaveBeenCalledWith({ connectorId: 'connector-1' });
    expect(connectorTokenClient.updateOrReplace).toHaveBeenCalledWith({
      connectorId: 'connector-1',
      token: null,
      newToken: TOKEN,
      tokenRequestDate: expect.any(Number),
      expiresInSec: BASIC_LOGIN_HEADER_TOKEN_LIFETIME_SEC,
      deleteExisting: false,
    });
  });

  it('reuses a stored token that has not expired without signing in', async () => {
    connectorTokenClient.get.mockResolvedValue({
      hasErrors: false,
      connectorToken: {
        id: 'token-1',
        connectorId: 'connector-1',
        tokenType: 'access_token',
        token: 'stored-token',
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      },
    });

    await expect(getToken()).resolves.toBe('stored-token');

    expect(received).toEqual([]);
    expect(connectorTokenClient.updateOrReplace).not.toHaveBeenCalled();
  });

  it('signs in again and replaces a stored token that has expired', async () => {
    const expired = {
      id: 'token-1',
      connectorId: 'connector-1',
      tokenType: 'access_token',
      token: 'expired-token',
      createdAt: new Date(Date.now() - 3_600_000).toISOString(),
      expiresAt: new Date(Date.now() - 1_000).toISOString(),
    };
    connectorTokenClient.get.mockResolvedValue({ hasErrors: true, connectorToken: expired });

    await expect(getToken()).resolves.toBe(TOKEN);

    expect(received).toHaveLength(1);
    expect(connectorTokenClient.updateOrReplace).toHaveBeenCalledWith(
      expect.objectContaining({ token: expired, newToken: TOKEN, deleteExisting: true })
    );
  });

  it('signs in without storing when there is no token store', async () => {
    await expect(getToken({}, false)).resolves.toBe(TOKEN);

    expect(received).toHaveLength(1);
    expect(connectorTokenClient.get).not.toHaveBeenCalled();
    expect(connectorTokenClient.updateOrReplace).not.toHaveBeenCalled();
  });

  it('returns the token when it cannot be stored, and logs a warning', async () => {
    connectorTokenClient.updateOrReplace.mockRejectedValueOnce(new Error('conflict'));

    await expect(getToken()).resolves.toBe(TOKEN);

    expect(logger.warn).toHaveBeenCalledWith(
      'Not able to update connector token for connectorId: connector-1 due to error: conflict'
    );
  });

  it('reads the token header in any letter case', async () => {
    await expect(getToken({ tokenHeader: 'x-AUTH-access-TOKEN' })).resolves.toBe(TOKEN);
  });

  it.each([
    ['no token header', {}],
    ['an empty token header', { [TOKEN_HEADER]: '' }],
    ['a token with a space', { [TOKEN_HEADER]: 'two words' }],
    ['a token longer than 4096 characters', { [TOKEN_HEADER]: 'a'.repeat(4097) }],
  ])('fails and stores nothing when the login returns %s', async (_name, headers) => {
    answer = () => ({ status: 204, headers });

    await expect(getToken()).rejects.toThrow(
      `The login at ${baseUrl}${LOGIN_PATH} returned no ${TOKEN_HEADER} header.`
    );
    expect(connectorTokenClient.updateOrReplace).not.toHaveBeenCalled();
  });

  it.each([401, 403])(
    'fails with a credentials hint and keeps the password out of the error when the login is refused with %d',
    async (status) => {
      answer = () => ({ status });

      const error = await getToken().catch((caught: AxiosError) => caught);

      expect(error).toBeInstanceOf(AxiosError);
      expect(error).toMatchObject({
        message:
          `The login at ${baseUrl}${LOGIN_PATH} was refused (${status}): check the username and password, ` +
          'and that the user may use the REST API.',
        response: { status },
      });
      [PASSWORD, BASIC].forEach((secretText) => {
        expect(JSON.stringify(error)).not.toContain(secretText);
        expect(JSON.stringify((error as AxiosError).toJSON())).not.toContain(secretText);
        expect(logged()).not.toContain(secretText);
      });
      expect(connectorTokenClient.updateOrReplace).not.toHaveBeenCalled();
    }
  );

  it.each([302, 307, 308])(
    'does not follow a %d answer to the login, so the credentials stay on the server',
    async (status) => {
      answer = () => ({ status, headers: { Location: 'http://127.0.0.1:1/elsewhere' } });

      await expect(getToken()).rejects.toMatchObject({
        message:
          `The login at ${baseUrl}${LOGIN_PATH} failed: the server answered with a redirect (${status}), ` +
          'which is not followed. Use the address the server answers on as the URL.',
      });
      expect(received).toHaveLength(1);
    }
  );

  it('sends the sign-in through the request helper with the CA certificate and verification mode', async () => {
    const requestSpy = jest.spyOn(axiosUtils, 'request');

    await getToken({
      sslOverrides: { verificationMode: 'certificate', ca: Buffer.from('PEM-CA', 'utf8') },
    });

    expect(configurationUtilities.ensureUriAllowed).toHaveBeenCalledWith(`${baseUrl}${LOGIN_PATH}`);
    expect(requestSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        url: `${baseUrl}${LOGIN_PATH}`,
        method: 'post',
        maxRedirects: 0,
        sslOverrides: { verificationMode: 'certificate', ca: Buffer.from('PEM-CA', 'utf8') },
      })
    );
    requestSpy.mockRestore();
  });
});
