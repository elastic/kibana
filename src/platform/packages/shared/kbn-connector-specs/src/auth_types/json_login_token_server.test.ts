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
import { JsonLoginTokenAuth } from './json_login_token_server';

jest.mock('@kbn/actions-utils', () => ({
  ...jest.requireActual('@kbn/actions-utils'),
  getCustomAgents: jest.fn(jest.requireActual('@kbn/actions-utils').getCustomAgents),
}));

const TOKEN = 'L2ZUTWJOP7GPA2LAUWEDDQ5MQN';
const LOGIN_PATH = '/mgmt/shared/authn/login';
const TOKEN_HEADER = 'X-F5-Auth-Token';
const SECRET = {
  username: 'api-user',
  password: 'p@ss&word',
  loginPath: LOGIN_PATH,
  tokenHeader: TOKEN_HEADER,
  loginProviderName: 'tmos',
};
const DEFAULTS = { loginPath: LOGIN_PATH, tokenHeader: TOKEN_HEADER, loginProviderName: 'tmos' };

/** The secrets schema of a spec that uses json_login_token with these auth `defaults`. */
const normalize = (defaults: Record<string, unknown>) => {
  if (!JsonLoginTokenAuth.normalizeSchema) throw new Error('normalizeSchema is not defined');
  return JsonLoginTokenAuth.normalizeSchema(defaults);
};

interface Received {
  method?: string;
  url?: string;
  token?: string;
}

describe('JsonLoginTokenAuth', () => {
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
    if (!JsonLoginTokenAuth.configure) throw new Error('configure is not defined');
    // The Node HTTP adapter, as in Kibana (the jsdom test environment would pick XHR).
    const client = axios.create({ adapter: 'http' });
    return JsonLoginTokenAuth.configure(authContext, client, {
      ...SECRET,
      ...secret,
    } as typeof SECRET);
  };

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      received.push({
        method: req.method,
        url: req.url,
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

    await client.get(`${baseUrl}/mgmt/tm/cm/device`);
    await client.patch(`${baseUrl}/mgmt/tm/ltm/pool/~Common~p/members/~Common~n:80`, { a: 1 });

    expect(getToken).toHaveBeenCalledTimes(1);
    expect(getToken).toHaveBeenCalledWith({
      authType: 'json_login_token',
      loginUrl: `${baseUrl}${LOGIN_PATH}`,
      username: SECRET.username,
      password: SECRET.password,
      loginProviderName: 'tmos',
    });
    expect(received).toEqual([
      { method: 'GET', url: '/mgmt/tm/cm/device', token: TOKEN },
      { method: 'PATCH', url: '/mgmt/tm/ltm/pool/~Common~p/members/~Common~n:80', token: TOKEN },
    ]);
  });

  it('asks for no login provider when the spec sets none', async () => {
    const client = await configure({ loginProviderName: undefined });

    await client.get(`${baseUrl}/api/items`);

    expect(getToken.mock.calls[0][0]).not.toHaveProperty('loginProviderName');
  });

  it('passes the CA certificate and verification mode to the framework sign-in and the API requests', async () => {
    const client = await configure({ caCert: 'PEM-CA', verificationMode: 'certificate' });

    await client.get(`${baseUrl}/api/items`);

    const sslOverrides = { verificationMode: 'certificate', ca: Buffer.from('PEM-CA', 'utf8') };
    expect(getToken).toHaveBeenCalledWith(expect.objectContaining({ sslOverrides }));
    expect(getCustomAgents).toHaveBeenCalledWith(
      expect.objectContaining({ url: `${baseUrl}/api/items`, sslOverrides })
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
      `The login at ${baseUrl}${LOGIN_PATH} returned no token.`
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

  it('never asks for a token from another host', async () => {
    const client = await configure({ loginPath: '/\\evil.example/login' });

    await expect(client.get(`${baseUrl}/api/items`)).rejects.toThrow(
      `The login path must stay on ${baseUrl}.`
    );
    expect(getToken).not.toHaveBeenCalled();
  });

  describe('schema', () => {
    it.each([
      ['login path', { loginPath: '//evil.example/login' }],
      ['login path', { loginPath: '/api/login?x=1' }],
      ['token header', { tokenHeader: 'X-Token\r\nHost: evil' }],
      ['login provider', { loginProviderName: 'tmos"}' }],
    ])('rejects a bad %s', (_name, value) => {
      expect(JsonLoginTokenAuth.schema.safeParse({ ...SECRET, ...value }).success).toBe(false);
    });

    it("fills in the spec's login path, token header and login provider", () => {
      const schema = normalize(DEFAULTS);

      expect(schema.parse({ username: 'u', password: 'p' })).toEqual({
        username: 'u',
        password: 'p',
        ...DEFAULTS,
      });
    });

    it.each([
      ['login path', { loginPath: '/mgmt/other/login' }],
      ['token header', { tokenHeader: 'Cookie' }],
      ['login provider', { loginProviderName: 'local' }],
    ])("accepts no %s other than the spec's, so the API can't change it", (_name, value) => {
      const schema = normalize(DEFAULTS);

      expect(schema.safeParse({ username: 'u', password: 'p', ...value }).success).toBe(false);
    });

    it('keeps the fields hidden in the form', () => {
      const schema = normalize(DEFAULTS);

      for (const key of Object.keys(DEFAULTS)) {
        expect(schema.shape[key].meta()).toMatchObject({ hidden: true });
      }
    });

    it('has no login provider when the spec sets none', () => {
      const schema = normalize({
        loginPath: LOGIN_PATH,
        tokenHeader: TOKEN_HEADER,
      });

      expect(schema.shape).not.toHaveProperty('loginProviderName');
      expect(
        schema.parse({ username: 'u', password: 'p', loginProviderName: 'tmos' })
      ).not.toHaveProperty('loginProviderName');
    });
  });
});
