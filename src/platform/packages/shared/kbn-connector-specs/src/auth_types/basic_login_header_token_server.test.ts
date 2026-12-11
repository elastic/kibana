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
import axios, { AxiosError } from 'axios';
import { getCustomAgents } from '@kbn/actions-utils';
import { loggerMock } from '@kbn/logging-mocks';
import type { AuthContext, SessionCache } from '../connector_spec';
import {
  BASIC_LOGIN_HEADER_TOKEN_LIFETIME_SEC,
  BasicLoginHeaderTokenAuth,
} from './basic_login_header_token_server';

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
const BASIC = `Basic ${Buffer.from(`${SECRET.username}:${SECRET.password}`).toString('base64')}`;

interface Reply {
  status: number;
  body?: string;
  headers?: Record<string, string>;
}

interface Received {
  method?: string;
  url?: string;
  authorization?: string;
  token?: string;
}

const tokenReply = (token: string = TOKEN): Reply => ({
  status: 204,
  headers: { [TOKEN_HEADER]: token },
});

describe('BasicLoginHeaderTokenAuth', () => {
  let server: http.Server;
  let received: Received[];
  let answer: (req: http.IncomingMessage) => Reply | Promise<Reply>;
  let baseUrl: string;
  const logger = loggerMock.create();

  const configure = async (
    secret: Record<string, unknown> = SECRET,
    sessionCache?: SessionCache
  ) => {
    if (!BasicLoginHeaderTokenAuth.configure) throw new Error('configure is not defined');
    const authContext: AuthContext = {
      getCustomHostSettings: () => undefined,
      getToken: async () => null,
      logger,
      sslSettings: {},
      sessionCache,
    };
    const client = axios.create({ adapter: 'http' });
    return BasicLoginHeaderTokenAuth.configure(authContext, client, {
      ...SECRET,
      ...secret,
    } as typeof SECRET);
  };

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      req.resume();
      req.on('end', async () => {
        received.push({
          method: req.method,
          url: req.url,
          authorization: req.headers.authorization,
          token: req.headers[TOKEN_HEADER.toLowerCase()] as string | undefined,
        });
        const { status, body = '', headers } = await answer(req);
        res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
        res.end(body);
      });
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
    answer = (req) => (req.url === LOGIN_PATH ? tokenReply() : { status: 200, body: '{}' });
  });

  it('signs in once with HTTP Basic and sends the header token on every request', async () => {
    const client = await configure();

    await client.get(`${baseUrl}/api/fmc_config/v1/domain/d/devices/devicerecords`);
    await client.put(`${baseUrl}/api/fmc_config/v1/domain/d/object/networkgroups/g`, { a: 1 });

    expect(received).toEqual([
      { method: 'POST', url: LOGIN_PATH, authorization: BASIC, token: undefined },
      expect.objectContaining({
        method: 'GET',
        url: '/api/fmc_config/v1/domain/d/devices/devicerecords',
        authorization: undefined,
        token: TOKEN,
      }),
      expect.objectContaining({
        method: 'PUT',
        url: '/api/fmc_config/v1/domain/d/object/networkgroups/g',
        authorization: undefined,
        token: TOKEN,
      }),
    ]);
  });

  it('reuses a cached token from sessionCache without signing in', async () => {
    const sessionCache: SessionCache = {
      get: jest.fn().mockResolvedValue('cached-token'),
      set: jest.fn(),
      delete: jest.fn(),
    };
    const client = await configure(SECRET, sessionCache);

    await client.get(`${baseUrl}/api/items`);

    expect(sessionCache.get).toHaveBeenCalledTimes(1);
    expect(sessionCache.set).not.toHaveBeenCalled();
    expect(received).toEqual([
      expect.objectContaining({ method: 'GET', url: '/api/items', token: 'cached-token' }),
    ]);
  });

  it('stores a newly signed-in token in sessionCache on cache miss', async () => {
    const sessionCache: SessionCache = {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue(undefined),
      delete: jest.fn(),
    };
    const client = await configure(SECRET, sessionCache);

    await client.get(`${baseUrl}/api/items`);

    expect(sessionCache.set).toHaveBeenCalledWith(TOKEN, {
      expiresInSec: BASIC_LOGIN_HEADER_TOKEN_LIFETIME_SEC,
    });
  });

  it('deletes only the rejected token from sessionCache on 401 and keeps it on 404', async () => {
    const sessionCache: SessionCache = {
      get: jest.fn().mockResolvedValue('cached-token'),
      set: jest.fn(),
      delete: jest.fn().mockResolvedValue(undefined),
    };
    const client = await configure(SECRET, sessionCache);

    answer = () => ({ status: 404 });
    await expect(client.get(`${baseUrl}/api/missing`)).rejects.toMatchObject({
      response: { status: 404 },
    });
    expect(sessionCache.delete).not.toHaveBeenCalled();

    answer = () => ({ status: 401 });
    await expect(client.get(`${baseUrl}/api/items`)).rejects.toMatchObject({
      response: { status: 401 },
    });
    expect(sessionCache.delete).toHaveBeenCalledWith('cached-token');
  });

  it.each([401, 403])(
    'fails with a credentials hint and scrubs auth when login is refused with %d',
    async (status) => {
      const client = await configure();
      answer = () => ({ status });

      const error = await client.get(`${baseUrl}/api/items`).catch((caught: AxiosError) => caught);

      expect(error).toBeInstanceOf(AxiosError);
      expect((error as AxiosError).message).toContain(
        `The login at ${baseUrl}${LOGIN_PATH} was refused (${status})`
      );
      expect(JSON.stringify(error)).not.toContain(SECRET.password);
    }
  );

  it('does not follow redirects on login', async () => {
    const client = await configure();
    answer = () => ({ status: 302, headers: { Location: 'https://other.example/login' } });

    await expect(client.get(`${baseUrl}/api/items`)).rejects.toMatchObject({
      message: expect.stringContaining('answered with a redirect (302)'),
    });
  });

  it('passes the CA certificate and verification mode to the TLS agents', async () => {
    const client = await configure({ caCert: 'PEM-CA', verificationMode: 'certificate' });

    await client.get(`${baseUrl}/api/items`);

    expect(getCustomAgents).toHaveBeenCalledWith(
      expect.objectContaining({
        url: `${baseUrl}${LOGIN_PATH}`,
        sslOverrides: {
          verificationMode: 'certificate',
          ca: Buffer.from('PEM-CA', 'utf8'),
        },
      })
    );
  });

  it.each([
    'api/login',
    '//evil.example/login',
    '/\\evil.example/login',
    '/api\\login',
    '/api/login?x=1',
    '/api/login#a',
  ])('rejects invalid login path %j', (loginPath) => {
    expect(BasicLoginHeaderTokenAuth.schema.safeParse({ ...SECRET, loginPath }).success).toBe(
      false
    );
  });
});
