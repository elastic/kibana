/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import http from 'http';
import type { AddressInfo } from 'net';
import axios from 'axios';
import { getCustomAgents } from '@kbn/actions-utils';
import { loggerMock } from '@kbn/logging-mocks';
import type { AuthContext } from '../connector_spec';
import { BasicLoginHeaderTokenAuth } from './basic_login_header_token_server';

jest.mock('@kbn/actions-utils', () => ({
  ...jest.requireActual('@kbn/actions-utils'),
  getCustomAgents: jest.fn(jest.requireActual('@kbn/actions-utils').getCustomAgents),
}));

const TOKEN = '0b8c9a6e-1f2d-4e3c-9a8b-7c6d5e4f3a21';
const LOGIN_PATH = '/api/fmc_platform/v1/auth/generatetoken';
const TOKEN_HEADER = 'X-auth-access-token';
const SECRET = {
  username: 'api-user',
  password: 'p@ss&word',
  loginPath: LOGIN_PATH,
  tokenHeader: TOKEN_HEADER,
};

interface Received {
  method?: string;
  url?: string;
  authorization?: string;
  token?: string;
}

describe('BasicLoginHeaderTokenAuth', () => {
  let server: http.Server;
  let received: Received[];
  let status: number;
  let baseUrl: string;
  const logger = loggerMock.create();
  const getToken = jest.fn();
  const authContext: AuthContext = {
    getCustomHostSettings: () => undefined,
    getToken,
    logger,
    sslSettings: {},
  };

  /** One execution: the framework creates a new axios instance for each. */
  const configure = async (secret: Record<string, unknown> = SECRET) => {
    if (!BasicLoginHeaderTokenAuth.configure) throw new Error('configure is not defined');
    // The Node HTTP adapter, as in Kibana (the jsdom test environment would pick XHR).
    const client = axios.create({ adapter: 'http' });
    return BasicLoginHeaderTokenAuth.configure(authContext, client, {
      ...SECRET,
      ...secret,
    } as typeof SECRET);
  };

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      received.push({
        method: req.method,
        url: req.url,
        authorization: req.headers.authorization,
        token: req.headers[TOKEN_HEADER.toLowerCase()] as string | undefined,
      });
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(status === 200 ? '{"ok":true}' : '');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    jest.clearAllMocks();
    received = [];
    status = 200;
    getToken.mockResolvedValue(TOKEN);
  });

  it('gets the token from the framework once and sends it in the token header on every request', async () => {
    const client = await configure();

    await client.get(`${baseUrl}/api/fmc_config/v1/domain/d/devices/devicerecords`);
    await client.put(`${baseUrl}/api/fmc_config/v1/domain/d/object/networkgroups/g`, { a: 1 });

    expect(getToken).toHaveBeenCalledTimes(1);
    expect(getToken).toHaveBeenCalledWith({
      authType: 'basic_login_header_token',
      loginUrl: `${baseUrl}${LOGIN_PATH}`,
      username: SECRET.username,
      password: SECRET.password,
      tokenHeader: TOKEN_HEADER,
    });
    expect(received).toEqual([
      {
        method: 'GET',
        url: '/api/fmc_config/v1/domain/d/devices/devicerecords',
        authorization: undefined,
        token: TOKEN,
      },
      {
        method: 'PUT',
        url: '/api/fmc_config/v1/domain/d/object/networkgroups/g',
        authorization: undefined,
        token: TOKEN,
      },
    ]);
    expect(client.defaults.auth).toBeUndefined();
  });

  it('asks for the token on the origin of the request at the configured login path', async () => {
    const client = await configure({ loginPath: '/auth/session' });

    await client.get(`${baseUrl}/v1/items?page=2`);

    expect(getToken).toHaveBeenCalledWith(
      expect.objectContaining({ loginUrl: `${baseUrl}/auth/session` })
    );
  });

  it('passes the CA certificate and verification mode to the framework sign-in', async () => {
    const client = await configure({ caCert: 'PEM-CA', verificationMode: 'certificate' });

    await client.get(`${baseUrl}/api/items`);

    expect(getToken).toHaveBeenCalledWith(
      expect.objectContaining({
        sslOverrides: { verificationMode: 'certificate', ca: Buffer.from('PEM-CA', 'utf8') },
      })
    );
  });

  it('asks for the token once for parallel requests', async () => {
    const client = await configure();

    await Promise.all(
      Array.from({ length: 8 }, (_, index) => client.get(`${baseUrl}/api/items/${index}`))
    );

    expect(getToken).toHaveBeenCalledTimes(1);
    expect(received.map(({ token }) => token)).toEqual(Array(8).fill(TOKEN));
  });

  it('sends the token the framework shares to every execution', async () => {
    const first = await configure();
    const second = await configure();

    await Promise.all([first.get(`${baseUrl}/api/items/1`), second.get(`${baseUrl}/api/items/2`)]);

    expect(getToken).toHaveBeenCalledTimes(2);
    expect(received.map(({ token }) => token)).toEqual([TOKEN, TOKEN]);
  });

  it('throws a 401 as it is, without asking for another token', async () => {
    const client = await configure();
    status = 401;

    await expect(client.get(`${baseUrl}/api/items`)).rejects.toMatchObject({
      response: { status: 401 },
    });
    expect(getToken).toHaveBeenCalledTimes(1);
    expect(received).toHaveLength(1);
  });

  it('fails without calling the API when the framework returns no token', async () => {
    const client = await configure();
    getToken.mockResolvedValue(null);

    await expect(client.get(`${baseUrl}/api/items`)).rejects.toThrow(
      `The login at ${baseUrl}${LOGIN_PATH} returned no ${TOKEN_HEADER} header.`
    );
    expect(received).toEqual([]);
  });

  it('keeps a failed sign-in for the rest of the execution', async () => {
    const client = await configure();
    getToken.mockRejectedValue(new Error('The login was refused (401)'));

    await expect(client.get(`${baseUrl}/api/items`)).rejects.toThrow('The login was refused');
    await expect(client.get(`${baseUrl}/api/items`)).rejects.toThrow('The login was refused');
    expect(getToken).toHaveBeenCalledTimes(1);
    expect(received).toEqual([]);
  });

  it('passes the CA certificate and verification mode to the TLS agents of the API requests', async () => {
    const client = await configure({ caCert: 'PEM-CA', verificationMode: 'certificate' });

    await client.get(`${baseUrl}/api/items`);

    expect(getCustomAgents).toHaveBeenCalledWith(
      expect.objectContaining({
        url: `${baseUrl}/api/items`,
        sslOverrides: { verificationMode: 'certificate', ca: Buffer.from('PEM-CA', 'utf8') },
      })
    );
  });

  it('keeps the password and the token out of the logger', async () => {
    const client = await configure();

    await client.get(`${baseUrl}/api/items`);

    const logged = JSON.stringify(
      Object.values(logger).flatMap((fn) => (jest.isMockFunction(fn) ? fn.mock.calls : []))
    );
    expect(logged).not.toContain(SECRET.password);
    expect(logged).not.toContain(TOKEN);
  });

  it.each(['/\\evil.example/login', '/\\\\evil.example/login'])(
    'never asks for a token from another host, even for the login path %j',
    async (loginPath) => {
      const client = await configure({ loginPath });

      await expect(client.get(`${baseUrl}/api/items`)).rejects.toThrow(
        `The login path must stay on ${baseUrl}.`
      );
      expect(getToken).not.toHaveBeenCalled();
      expect(received).toEqual([]);
    }
  );

  it('fails with a clear message for a relative request URL', async () => {
    const client = await configure();

    await expect(client.get('/api/items')).rejects.toThrow(
      'The login needs an absolute request URL'
    );
    expect(getToken).not.toHaveBeenCalled();
  });

  it.each([
    'api/login',
    '//evil.example/login',
    '/\\evil.example/login',
    '/api\\login',
    '/api/login?x=1',
    '/api/login#a',
  ])('rejects the login path %j', (loginPath) => {
    expect(BasicLoginHeaderTokenAuth.schema.safeParse({ ...SECRET, loginPath }).success).toBe(
      false
    );
  });

  it.each(['', 'X auth', 'X-Token:', 'X-Token\r\nHost: evil'])(
    'rejects the token header %j',
    (tokenHeader) => {
      expect(BasicLoginHeaderTokenAuth.schema.safeParse({ ...SECRET, tokenHeader }).success).toBe(
        false
      );
    }
  );
});
