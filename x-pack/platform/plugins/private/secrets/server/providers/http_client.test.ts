/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'fs';
import { createServer } from 'http';
import type { Server } from 'http';
import { createServer as createHttpsServer } from 'https';
import { CA_CERT_PATH, KBN_CERT_PATH, KBN_KEY_PATH } from '@kbn/dev-utils';
import { NEVER, Subject } from 'rxjs';
import type { KibanaRequest } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { ProxySettings } from '@kbn/actions-utils';
import { createSecretProviderHttpClient } from './http_client';
import { DEFAULT_SECRET_PROVIDER_NETWORK_SETTINGS } from './network_settings';
import { SecretProviderRequestError } from './provider_definition';
import type { SecretProviderNetworkSettings } from './network_settings';

const clientOf = (
  networkSettings: Partial<SecretProviderNetworkSettings> = {},
  kibanaRequest?: Pick<KibanaRequest, 'events'>
) =>
  createSecretProviderHttpClient({
    networkSettings: { ...DEFAULT_SECRET_PROVIDER_NETWORK_SETTINGS, ...networkSettings },
    logger: loggingSystemMock.createLogger(),
    kibanaRequest,
  });

const proxyTo = (proxyUrl: string, overrides: Partial<ProxySettings> = {}): ProxySettings => ({
  proxyUrl,
  proxyBypassHosts: undefined,
  proxyOnlyHosts: undefined,
  proxySSLSettings: { verificationMode: 'full' },
  ...overrides,
});

const listen = (server: Server): Promise<number> =>
  new Promise((resolve, reject) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address === null || typeof address === 'string') {
        reject(new Error('The server does not listen on a port'));
        return;
      }
      resolve(address.port);
    });
  });

const close = (server: Server): Promise<void> =>
  new Promise((resolve) => {
    server.closeAllConnections();
    server.close(() => resolve());
  });

describe('createSecretProviderHttpClient', () => {
  let target: Server;
  let targetUrl: string;
  let proxy: Server;
  let proxyUrl: string;
  /** The `CONNECT` requests the proxy received, each with a header the settings add. */
  let tunnels: Array<{ target?: string; team?: string | string[] }>;
  const environment = { ...process.env };

  beforeAll(async () => {
    target = createServer((request, response) => {
      if (request.url === '/redirect') {
        response.writeHead(302, { location: '/' }).end();
        return;
      }
      if (request.url === '/slow') {
        return;
      }
      response.end('x'.repeat(100));
    });
    targetUrl = `http://localhost:${await listen(target)}`;

    proxy = createServer();
    proxy.on('connect', ({ url, headers }, socket) => {
      tunnels.push({ target: url, team: headers['x-team'] });
      socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    });
    proxyUrl = `http://127.0.0.1:${await listen(proxy)}`;
  });

  beforeEach(() => {
    tunnels = [];
  });

  afterEach(() => {
    process.env = { ...environment };
  });

  afterAll(async () => {
    await close(target);
    await close(proxy);
  });

  it('connects directly when no proxy is set', async () => {
    await expect(clientOf().get(targetUrl)).resolves.toMatchObject({ status: 200 });
    expect(tunnels).toEqual([]);
  });

  it('sends an https request through the proxy, with the proxy headers', async () => {
    const http = clientOf({
      proxySettings: proxyTo(proxyUrl, { proxyHeaders: { 'x-team': 'security' } }),
    });

    await expect(http.get('https://sts.eu-west-1.amazonaws.com/')).rejects.toThrow();

    expect(tunnels).toEqual([{ target: 'sts.eu-west-1.amazonaws.com:443', team: 'security' }]);
  });

  it('reaches a bypass host directly', async () => {
    const http = clientOf({
      proxySettings: proxyTo(proxyUrl, { proxyBypassHosts: new Set(['localhost']) }),
    });

    await expect(http.get(targetUrl)).resolves.toMatchObject({ status: 200 });
    expect(tunnels).toEqual([]);
  });

  it('reaches directly a host that is not one of the only hosts of the proxy', async () => {
    const http = clientOf({
      proxySettings: proxyTo(proxyUrl, {
        proxyOnlyHosts: new Set(['sts.eu-west-1.amazonaws.com']),
      }),
    });

    await expect(http.get(targetUrl)).resolves.toMatchObject({ status: 200 });
    await expect(http.get('https://sts.eu-west-1.amazonaws.com/')).rejects.toThrow();
    expect(tunnels).toEqual([{ target: 'sts.eu-west-1.amazonaws.com:443', team: undefined }]);
  });

  it('refuses a host that is not allowed, with the reason, before connecting to it', async () => {
    const http = clientOf({
      proxySettings: proxyTo(proxyUrl),
      ensureUriAllowed: (url) => {
        throw new Error(`${url} is not allowed`);
      },
    });

    await expect(http.get('https://sts.eu-west-1.amazonaws.com/')).rejects.toThrow(
      new SecretProviderRequestError('https://sts.eu-west-1.amazonaws.com/ is not allowed')
    );
    expect(tunnels).toEqual([]);
  });

  it('trusts the certificate authority that is set for a host', async () => {
    const secureTarget = createHttpsServer(
      { cert: readFileSync(KBN_CERT_PATH), key: readFileSync(KBN_KEY_PATH) },
      (_, response) => response.end('ok')
    );
    const secureUrl = `https://localhost:${await listen(secureTarget)}`;
    const trusting = clientOf({
      getCustomHostSettings: (url) => ({
        url,
        ssl: { certificateAuthoritiesData: readFileSync(CA_CERT_PATH, 'utf8') },
      }),
    });

    try {
      await expect(clientOf().get(secureUrl)).rejects.toThrow(/certificate/);
      await expect(trusting.get(secureUrl)).resolves.toMatchObject({ status: 200 });
    } finally {
      await close(secureTarget);
    }
  });

  it('ignores the proxy of the environment', async () => {
    process.env.HTTP_PROXY = proxyUrl;
    process.env.http_proxy = proxyUrl;
    process.env.HTTPS_PROXY = proxyUrl;
    process.env.https_proxy = proxyUrl;
    process.env.NO_PROXY = '';
    process.env.no_proxy = '';

    await expect(clientOf().get(targetUrl)).resolves.toMatchObject({ status: 200 });
    expect(tunnels).toEqual([]);
  });

  it('does not follow a redirect', async () => {
    await expect(clientOf().get(`${targetUrl}/redirect`)).rejects.toMatchObject({
      response: { status: 302 },
    });
  });

  it('refuses a response over the size limit', async () => {
    await expect(clientOf({ maxResponseContentLengthInBytes: 10 }).get(targetUrl)).rejects.toThrow(
      /maxContentLength size of 10 exceeded/
    );
  });

  it('stops a request when the caller it works for disconnects', async () => {
    const aborted$ = new Subject<void>();
    const http = clientOf({ timeoutInMs: 2000 }, { events: { aborted$, completed$: NEVER } });

    const answer = http.get(`${targetUrl}/slow`);
    aborted$.next();

    await expect(answer).rejects.toThrow('canceled');
  });

  it('gives up after the response timeout', async () => {
    await expect(clientOf({ timeoutInMs: 50 }).get(`${targetUrl}/slow`)).rejects.toThrow(
      /timeout of 50ms exceeded/
    );
  });
});
