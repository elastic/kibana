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
import { BasicLoginTokenAuth } from './basic_login_token_server';

jest.mock('@kbn/actions-utils', () => ({
  ...jest.requireActual('@kbn/actions-utils'),
  getCustomAgents: jest.fn(jest.requireActual('@kbn/actions-utils').getCustomAgents),
}));

const TOKEN = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ3ZWJhcGkifQ.c2lnbmF0dXJl';
const NEW_TOKEN = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ3ZWJhcGkiLCJuIjoyfQ.bmV3c2lnbmF0dXJl';
const SECRET = { username: 'webapi', password: 'p@ss&word', loginPath: '/api/login' };

interface Reply {
  status: number;
  body: string;
  headers?: Record<string, string>;
}

interface Received {
  method?: string;
  url?: string;
  authorization?: string;
  contentType?: string;
  body: string;
}

describe('BasicLoginTokenAuth', () => {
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
    if (!BasicLoginTokenAuth.configure) throw new Error('configure is not defined');
    // The Node HTTP adapter, as in Kibana (the jsdom test environment would pick XHR).
    const client = axios.create({ adapter: 'http' });
    return BasicLoginTokenAuth.configure(authContext, client, {
      ...SECRET,
      ...secret,
    } as typeof SECRET);
  };

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', async () => {
        received.push({
          method: req.method,
          url: req.url,
          authorization: req.headers.authorization,
          contentType: req.headers['content-type'],
          body,
        });
        const { status, body: responseBody, headers } = await answer(req);
        // Forescout labels the raw token as JSON although it is not.
        res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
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
    answer = (req) =>
      req.url === '/api/login' ? { status: 200, body: `${TOKEN}\n` } : { status: 200, body: '{}' };
  });

  it('signs in once and sends the raw token without a prefix on every request', async () => {
    const client = await configure();

    await client.get(`${baseUrl}/api/hostfields`);
    await client.get(`${baseUrl}/api/policies`);

    expect(received).toEqual([
      {
        method: 'POST',
        url: '/api/login',
        authorization: undefined,
        contentType: 'application/x-www-form-urlencoded',
        body: 'username=webapi&password=p%40ss%26word',
      },
      expect.objectContaining({ method: 'GET', url: '/api/hostfields', authorization: TOKEN }),
      expect.objectContaining({ method: 'GET', url: '/api/policies', authorization: TOKEN }),
    ]);
    expect(client.defaults.auth).toBeUndefined();
  });

  it('signs in on the origin of the request at the configured login path', async () => {
    const client = await configure({ loginPath: '/auth/session' });
    answer = (req) =>
      req.url === '/auth/session' ? { status: 200, body: TOKEN } : { status: 200, body: '{}' };

    await client.get(`${baseUrl}/v1/items?page=2`);

    expect(received.map(({ url }) => url)).toEqual(['/auth/session', '/v1/items?page=2']);
  });

  it.each([401, 403])(
    'fails with the status, a credentials hint and a client address hint when the login is refused with %d',
    async (status) => {
      const client = await configure();
      answer = () => ({ status, body: '{"message":"Authentication failed for user"}' });

      await expect(client.get(`${baseUrl}/api/hostfields`)).rejects.toMatchObject({
        message:
          `The login at ${baseUrl}/api/login was refused (${status}): check the username and password, ` +
          'and that the server accepts logins from the address Kibana connects from.',
        response: { status },
      });
      expect(received).toHaveLength(1);
    }
  );

  it.each([400, 403, 404, 429, 500, 503])(
    'sends a request that fails with %d only once',
    async (status) => {
      const client = await configure();
      answer = (req) =>
        req.url === '/api/login' ? { status: 200, body: TOKEN } : { status, body: '' };

      await expect(client.get(`${baseUrl}/api/hostfields`)).rejects.toMatchObject({
        response: { status },
      });
      expect(received.map(({ url }) => url)).toEqual(['/api/login', '/api/hostfields']);
    }
  );

  it.each(['', '<html><body>Sign in</body></html>', 'two words', '{"status":"x"}'])(
    'fails without calling the API when the login body %j is not a token',
    async (body) => {
      const client = await configure();
      answer = () => ({ status: 200, body });

      await expect(client.get(`${baseUrl}/api/hostfields`)).rejects.toThrow(
        `The login at ${baseUrl}/api/login returned no token.`
      );
      expect(received.map(({ url }) => url)).toEqual(['/api/login']);
    }
  );

  it('fails without calling the API when the login token is longer than 4096 characters', async () => {
    const client = await configure();
    answer = () => ({ status: 200, body: `${'a'.repeat(4093)}.b.c` });

    await expect(client.get(`${baseUrl}/api/hostfields`)).rejects.toThrow('returned no token.');
    expect(received.map(({ url }) => url)).toEqual(['/api/login']);
  });

  it('signs in again and repeats a request once after a 401', async () => {
    const client = await configure();
    let rejected = false;
    answer = (req) => {
      if (req.url === '/api/login') return { status: 200, body: TOKEN };
      if (!rejected) {
        rejected = true;
        return { status: 401, body: '' };
      }
      return { status: 200, body: '{"ok":true}' };
    };

    await expect(client.get(`${baseUrl}/api/hostfields`)).resolves.toMatchObject({
      data: { ok: true },
    });
    expect(received.map(({ url }) => url)).toEqual([
      '/api/login',
      '/api/hostfields',
      '/api/login',
      '/api/hostfields',
    ]);
  });

  it('throws the second 401 without a third attempt', async () => {
    const client = await configure();
    answer = (req) =>
      req.url === '/api/login' ? { status: 200, body: TOKEN } : { status: 401, body: '' };

    await expect(client.get(`${baseUrl}/api/hostfields`)).rejects.toMatchObject({
      response: { status: 401 },
    });
    expect(received.filter(({ url }) => url === '/api/hostfields')).toHaveLength(2);
  });

  it('signs in once more for parallel requests rejected with the same token', async () => {
    const client = await configure();
    let logins = 0;
    answer = (req) => {
      if (req.url === '/api/login') {
        logins += 1;
        return { status: 200, body: logins === 1 ? TOKEN : NEW_TOKEN };
      }
      return req.headers.authorization === NEW_TOKEN
        ? { status: 200, body: '{"ok":true}' }
        : { status: 401, body: '' };
    };

    const responses = await Promise.all(
      Array.from({ length: 8 }, (_, index) => client.get(`${baseUrl}/api/hosts/id/${index}`))
    );

    expect(responses.map(({ data }) => data)).toEqual(Array(8).fill({ ok: true }));
    expect(logins).toBe(2);
    expect(received.filter(({ url }) => url?.startsWith('/api/hosts/'))).toHaveLength(16);
  });

  it('rejects parallel requests with the error of their shared failed login, then signs in again', async () => {
    const client = await configure();
    let logins = 0;
    let rejectedRequests = 0;
    let allRejected = () => {};
    const eightRejected = new Promise<void>((resolve) => (allRejected = resolve));
    answer = async (req) => {
      if (req.url === '/api/login') {
        logins += 1;
        if (logins !== 2) return { status: 200, body: logins === 1 ? TOKEN : NEW_TOKEN };
        // The second login fails only after every parallel request has had its 401.
        await eightRejected;
        await new Promise((resolve) => setTimeout(resolve, 50));
        return { status: 401, body: '{"message":"Authentication failed for user"}' };
      }
      if (req.headers.authorization === NEW_TOKEN) return { status: 200, body: '{"ok":true}' };
      rejectedRequests += 1;
      if (rejectedRequests === 8) allRejected();
      return { status: 401, body: '' };
    };

    const results = await Promise.allSettled(
      Array.from({ length: 8 }, (_, index) => client.get(`${baseUrl}/api/hosts/id/${index}`))
    );

    const errors = results.map((result) => (result.status === 'rejected' ? result.reason : result));
    expect(new Set(errors).size).toBe(1);
    expect(errors[0]).toMatchObject({
      message:
        `The login at ${baseUrl}/api/login was refused (401): check the username and password, ` +
        'and that the server accepts logins from the address Kibana connects from.',
    });
    expect(logins).toBe(2);

    await expect(client.get(`${baseUrl}/api/hostfields`)).resolves.toMatchObject({
      data: { ok: true },
    });
    expect(logins).toBe(3);
  });

  it.each([302, 307, 308])(
    'does not follow a %d answer to the login and keeps the credentials out of the error',
    async (status) => {
      const elsewhere: Array<string | undefined> = [];
      const other = http.createServer((req, res) => {
        elsewhere.push(req.url);
        res.end(TOKEN);
      });
      await new Promise<void>((resolve) => other.listen(0, '127.0.0.1', resolve));
      const otherUrl = `http://127.0.0.1:${(other.address() as AddressInfo).port}`;
      try {
        const secret = { username: 'canary-user-5e1d', password: 'canary-pass-9c2f' };
        const client = await configure(secret);
        answer = () => ({ status, body: '', headers: { Location: `${otherUrl}/api/login` } });

        const error = await client
          .get(`${baseUrl}/api/hostfields`)
          .catch((caught: AxiosError) => caught);

        expect(error).toMatchObject({
          message:
            `The login at ${baseUrl}/api/login failed: the server answered with a redirect (${status}), ` +
            'which is not followed. Use the address the server answers on as the URL.',
          response: { status },
        });
        expect(received.map(({ url }) => url)).toEqual(['/api/login']);
        expect(elsewhere).toEqual([]);
        const logged = JSON.stringify(
          Object.values(logger).flatMap((fn) => (jest.isMockFunction(fn) ? fn.mock.calls : []))
        );
        [secret.username, secret.password].forEach((credential) => {
          expect(JSON.stringify(error)).not.toContain(credential);
          expect(JSON.stringify((error as AxiosError).toJSON())).not.toContain(credential);
          expect((error as AxiosError).message).not.toContain(credential);
          expect(logged).not.toContain(credential);
        });
      } finally {
        other.closeAllConnections();
        await new Promise((resolve) => other.close(resolve));
      }
    }
  );

  it('passes the CA certificate and verification mode to the TLS agents of the login', async () => {
    const client = await configure({ caCert: 'PEM-CA', verificationMode: 'certificate' });

    await client.get(`${baseUrl}/api/hostfields`);

    expect(getCustomAgents).toHaveBeenCalledWith(
      expect.objectContaining({
        url: `${baseUrl}/api/login`,
        sslOverrides: { verificationMode: 'certificate', ca: Buffer.from('PEM-CA', 'utf8') },
      })
    );
  });

  it('keeps the password and the token out of the logger it passes to the TLS agents', async () => {
    const client = await configure();

    await client.get(`${baseUrl}/api/hostfields`);

    expect(getCustomAgents).toHaveBeenCalledWith(expect.objectContaining({ logger }));
    const logged = JSON.stringify(
      Object.values(logger).flatMap((fn) => (jest.isMockFunction(fn) ? fn.mock.calls : []))
    );
    expect(logged).not.toContain(SECRET.password);
    expect(logged).not.toContain(TOKEN);
  });

  it.each([
    ['a refused login', () => `${baseUrl}/api/hostfields`],
    ['a network error', () => 'http://127.0.0.1:1/api/hostfields'],
  ])('keeps the password out of the error of %s', async (_name, url) => {
    const client = await configure();
    answer = () => ({ status: 401, body: '{"message":"Authentication failed for user"}' });

    const error = await client.get(url()).catch((caught: AxiosError) => caught);

    expect(error).toBeInstanceOf(AxiosError);
    const logged = JSON.stringify(
      Object.values(logger).flatMap((fn) => (jest.isMockFunction(fn) ? fn.mock.calls : []))
    );
    [SECRET.password, encodeURIComponent(SECRET.password)].forEach((password) => {
      expect(JSON.stringify(error)).not.toContain(password);
      expect(JSON.stringify((error as AxiosError).toJSON())).not.toContain(password);
      expect(logged).not.toContain(password);
    });
  });

  it.each(['/\\evil.example/login', '/\\\\evil.example/login'])(
    'never posts the credentials to another host, even for the login path %j',
    async (loginPath) => {
      const client = await configure({ loginPath });

      await expect(client.get(`${baseUrl}/api/hostfields`)).rejects.toThrow(
        `The login path must stay on ${baseUrl}.`
      );
      expect(received).toEqual([]);
    }
  );

  it('fails with a clear message for a relative request URL', async () => {
    const client = await configure();

    await expect(client.get('/api/hostfields')).rejects.toThrow(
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
    expect(BasicLoginTokenAuth.schema.safeParse({ ...SECRET, loginPath }).success).toBe(false);
  });
});
