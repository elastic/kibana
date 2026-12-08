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
import type { AuthContext } from '../connector_spec';
import { BasicLoginHeaderTokenAuth } from './basic_login_header_token_server';

jest.mock('@kbn/actions-utils', () => ({
  ...jest.requireActual('@kbn/actions-utils'),
  getCustomAgents: jest.fn(jest.requireActual('@kbn/actions-utils').getCustomAgents),
}));

const TOKEN = '0b8c9a6e-1f2d-4e3c-9a8b-7c6d5e4f3a21';
const NEW_TOKEN = '5d4c3b2a-9e8f-4a7b-8c6d-1e2f3a4b5c6d';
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
  body: string;
}

const tokenReply = (token: string = TOKEN): Reply => ({
  status: 204,
  headers: { [TOKEN_HEADER]: token, 'X-auth-refresh-token': 'refresh' },
});

describe('BasicLoginHeaderTokenAuth', () => {
  let server: http.Server;
  let received: Received[];
  let answer: (req: http.IncomingMessage) => Reply | Promise<Reply>;
  let baseUrl: string;
  const logger = loggerMock.create();
  const authContext: AuthContext = {
    getCustomHostSettings: () => undefined,
    getToken: async () => null,
    logger,
    sslSettings: {},
  };

  const configure = async (secret: Record<string, unknown> = SECRET) => {
    if (!BasicLoginHeaderTokenAuth.configure) throw new Error('configure is not defined');
    // The Node HTTP adapter, as in Kibana (the jsdom test environment would pick XHR).
    const client = axios.create({ adapter: 'http' });
    return BasicLoginHeaderTokenAuth.configure(authContext, client, {
      ...SECRET,
      ...secret,
    } as typeof SECRET);
  };

  const logged = () =>
    JSON.stringify(
      Object.values(logger).flatMap((fn) => (jest.isMockFunction(fn) ? fn.mock.calls : []))
    );

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', async () => {
        received.push({
          method: req.method,
          url: req.url,
          authorization: req.headers.authorization,
          token: req.headers[TOKEN_HEADER.toLowerCase()] as string | undefined,
          body,
        });
        const { status, body: responseBody = '', headers } = await answer(req);
        res.writeHead(status, {
          'Content-Type': 'application/json',
          ...headers,
        });
        res.end(responseBody);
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
    received = [];
    jest.clearAllMocks();
    answer = (req) => (req.url === LOGIN_PATH ? tokenReply() : { status: 200, body: '{}' });
  });

  it('signs in once with HTTP Basic and sends the header token on every request', async () => {
    const client = await configure();

    await client.get(`${baseUrl}/api/fmc_config/v1/domain/d/devices/devicerecords`);
    await client.put(`${baseUrl}/api/fmc_config/v1/domain/d/object/networkgroups/g`, { a: 1 });

    expect(received).toEqual([
      {
        method: 'POST',
        url: LOGIN_PATH,
        authorization: BASIC,
        token: undefined,
        body: '',
      },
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
    expect(client.defaults.auth).toBeUndefined();
  });

  it('reads the token header in any letter case', async () => {
    const client = await configure({ tokenHeader: 'x-AUTH-access-TOKEN' });

    await client.get(`${baseUrl}/api/items`);

    expect(received[1]).toMatchObject({ url: '/api/items', token: TOKEN });
  });

  it('signs in on the origin of the request at the configured login path', async () => {
    const client = await configure({ loginPath: '/auth/session' });
    answer = (req) => (req.url === '/auth/session' ? tokenReply() : { status: 200, body: '{}' });

    await client.get(`${baseUrl}/v1/items?page=2`);

    expect(received.map(({ url }) => url)).toEqual(['/auth/session', '/v1/items?page=2']);
  });

  it.each([401, 403])(
    'fails with the status and a credentials hint when the login is refused with %d',
    async (status) => {
      const client = await configure();
      answer = () => ({
        status,
        body: '{"error":{"messages":[{"description":"failed"}]}}',
      });

      await expect(client.get(`${baseUrl}/api/items`)).rejects.toMatchObject({
        message:
          `The login at ${baseUrl}${LOGIN_PATH} was refused (${status}): check the username and password, ` +
          'and that the user may use the REST API.',
        response: { status },
      });
      expect(received).toHaveLength(1);
    }
  );

  it.each([400, 403, 404, 422, 429, 500, 503])(
    'sends a request that fails with %d only once',
    async (status) => {
      const client = await configure();
      answer = (req) => (req.url === LOGIN_PATH ? tokenReply() : { status });

      await expect(client.post(`${baseUrl}/api/items`, {})).rejects.toMatchObject({
        response: { status },
      });
      expect(received.map(({ url }) => url)).toEqual([LOGIN_PATH, '/api/items']);
    }
  );

  it.each([
    ['no token header', {}],
    ['an empty token header', { [TOKEN_HEADER]: '' }],
    ['a token with a space', { [TOKEN_HEADER]: 'two words' }],
    ['a token longer than 4096 characters', { [TOKEN_HEADER]: 'a'.repeat(4097) }],
  ])('fails without calling the API when the login returns %s', async (_name, headers) => {
    const client = await configure();
    answer = () => ({ status: 204, headers });

    await expect(client.get(`${baseUrl}/api/items`)).rejects.toThrow(
      `The login at ${baseUrl}${LOGIN_PATH} returned no ${TOKEN_HEADER} header.`
    );
    expect(received.map(({ url }) => url)).toEqual([LOGIN_PATH]);
  });

  it.each(['GET', 'PUT'])(
    'signs in again and repeats a %s once after a 401, because the session ended',
    async (method) => {
      const client = await configure();
      let logins = 0;
      answer = (req) => {
        if (req.url === LOGIN_PATH) {
          logins += 1;
          return tokenReply(logins === 1 ? TOKEN : NEW_TOKEN);
        }
        return req.headers[TOKEN_HEADER.toLowerCase()] === NEW_TOKEN
          ? { status: 200, body: '{"ok":true}' }
          : { status: 401 };
      };

      await expect(
        client.request({ method, url: `${baseUrl}/api/items`, data: { a: 1 } })
      ).resolves.toMatchObject({ data: { ok: true } });
      expect(received.map(({ url, token }) => [url, token])).toEqual([
        [LOGIN_PATH, undefined],
        ['/api/items', TOKEN],
        [LOGIN_PATH, undefined],
        ['/api/items', NEW_TOKEN],
      ]);
    }
  );

  it('throws the second 401 without a third attempt', async () => {
    const client = await configure();
    answer = (req) => (req.url === LOGIN_PATH ? tokenReply() : { status: 401 });

    await expect(client.get(`${baseUrl}/api/items`)).rejects.toMatchObject({
      response: { status: 401 },
    });
    expect(received.filter(({ url }) => url === '/api/items')).toHaveLength(2);
  });

  it('signs in once more for parallel requests rejected with the same token', async () => {
    const client = await configure();
    let logins = 0;
    answer = (req) => {
      if (req.url === LOGIN_PATH) {
        logins += 1;
        return tokenReply(logins === 1 ? TOKEN : NEW_TOKEN);
      }
      return req.headers[TOKEN_HEADER.toLowerCase()] === NEW_TOKEN
        ? { status: 200, body: '{"ok":true}' }
        : { status: 401 };
    };

    const responses = await Promise.all(
      Array.from({ length: 8 }, (_, index) => client.get(`${baseUrl}/api/items/${index}`))
    );

    expect(responses.map(({ data }) => data)).toEqual(Array(8).fill({ ok: true }));
    expect(logins).toBe(2);
    expect(received.filter(({ url }) => url?.startsWith('/api/items/'))).toHaveLength(16);
  });

  it('signs in again on the next request after a failed login', async () => {
    const client = await configure();
    let logins = 0;
    answer = (req) => {
      if (req.url !== LOGIN_PATH) return { status: 200, body: '{"ok":true}' };
      logins += 1;
      return logins === 1 ? { status: 500 } : tokenReply();
    };

    await expect(client.get(`${baseUrl}/api/items`)).rejects.toMatchObject({
      response: { status: 500 },
    });
    await expect(client.get(`${baseUrl}/api/items`)).resolves.toMatchObject({
      data: { ok: true },
    });
    expect(logins).toBe(2);
  });

  it.each([302, 307, 308])(
    'does not follow a %d answer to the login and keeps the credentials out of the error',
    async (status) => {
      const elsewhere: Array<string | undefined> = [];
      const other = http.createServer((req, res) => {
        elsewhere.push(req.url);
        res.writeHead(204, { [TOKEN_HEADER]: TOKEN });
        res.end();
      });
      await new Promise<void>((resolve) => other.listen(0, '127.0.0.1', resolve));
      const otherUrl = `http://127.0.0.1:${(other.address() as AddressInfo).port}`;
      try {
        const secret = {
          username: 'canary-user-5e1d',
          password: 'canary-pass-9c2f',
        };
        const client = await configure(secret);
        answer = () => ({
          status,
          headers: { Location: `${otherUrl}${LOGIN_PATH}` },
        });

        const error = await client
          .get(`${baseUrl}/api/items`)
          .catch((caught: AxiosError) => caught);

        expect(error).toMatchObject({
          message:
            `The login at ${baseUrl}${LOGIN_PATH} failed: the server answered with a redirect (${status}), ` +
            'which is not followed. Use the address the server answers on as the URL.',
          response: { status },
        });
        expect(received.map(({ url }) => url)).toEqual([LOGIN_PATH]);
        expect(elsewhere).toEqual([]);
        [secret.username, secret.password].forEach((credential) => {
          expect(JSON.stringify(error)).not.toContain(credential);
          expect(JSON.stringify((error as AxiosError).toJSON())).not.toContain(credential);
          expect((error as AxiosError).message).not.toContain(credential);
          expect(logged()).not.toContain(credential);
        });
      } finally {
        other.closeAllConnections();
        await new Promise((resolve) => other.close(resolve));
      }
    }
  );

  it.each([
    ['a refused login', () => `${baseUrl}/api/items`],
    ['a network error', () => 'http://127.0.0.1:1/api/items'],
  ])('keeps the password out of the error of %s', async (_name, url) => {
    const client = await configure();
    answer = () => ({ status: 401 });

    const error = await client.get(url()).catch((caught: AxiosError) => caught);

    expect(error).toBeInstanceOf(AxiosError);
    [
      SECRET.password,
      Buffer.from(`${SECRET.username}:${SECRET.password}`).toString('base64'),
    ].forEach((secretText) => {
      expect(JSON.stringify(error)).not.toContain(secretText);
      expect(JSON.stringify((error as AxiosError).toJSON())).not.toContain(secretText);
      expect(logged()).not.toContain(secretText);
    });
  });

  it('passes the CA certificate and verification mode to the TLS agents of the login', async () => {
    const client = await configure({
      caCert: 'PEM-CA',
      verificationMode: 'certificate',
    });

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

  it('keeps the password and the token out of the logger', async () => {
    const client = await configure();

    await client.get(`${baseUrl}/api/items`);

    expect(logged()).not.toContain(SECRET.password);
    expect(logged()).not.toContain(TOKEN);
  });

  it.each(['/\\evil.example/login', '/\\\\evil.example/login'])(
    'never sends the credentials to another host, even for the login path %j',
    async (loginPath) => {
      const client = await configure({ loginPath });

      await expect(client.get(`${baseUrl}/api/items`)).rejects.toThrow(
        `The login path must stay on ${baseUrl}.`
      );
      expect(received).toEqual([]);
    }
  );

  it('fails with a clear message for a relative request URL', async () => {
    const client = await configure();

    await expect(client.get('/api/items')).rejects.toThrow(
      'The login needs an absolute request URL'
    );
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
