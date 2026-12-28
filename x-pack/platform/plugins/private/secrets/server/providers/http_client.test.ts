/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createServer } from 'http';
import type { Server } from 'http';
import { NEVER, Subject } from 'rxjs';
import type { KibanaRequest } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { config } from '../config';
import { createSecretProviderHttpClient, SecretProviderRequestCanceledError } from './http_client';
import { getSecretProviderNetworkSettings } from './network_settings';

const clientOf = (
  providers: Record<string, unknown> = {},
  kibanaRequest?: Pick<KibanaRequest, 'events'>
) =>
  createSecretProviderHttpClient({
    networkSettings: getSecretProviderNetworkSettings(
      config.schema.validate({ providers }).providers
    ),
    logger: loggingSystemMock.createLogger(),
    kibanaRequest,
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
    const http = clientOf({ proxyUrl, proxyHeaders: { 'x-team': 'security' } });

    await expect(http.get('https://sts.eu-west-1.amazonaws.com/')).rejects.toThrow();

    expect(tunnels).toEqual([{ target: 'sts.eu-west-1.amazonaws.com:443', team: 'security' }]);
  });

  it('reaches a bypass host directly', async () => {
    const http = clientOf({ proxyUrl, proxyBypassHosts: ['localhost'] });

    await expect(http.get(targetUrl)).resolves.toMatchObject({ status: 200 });
    expect(tunnels).toEqual([]);
  });

  it('reaches directly a host that is not one of the only hosts of the proxy', async () => {
    const http = clientOf({ proxyUrl, proxyOnlyHosts: ['sts.eu-west-1.amazonaws.com'] });

    await expect(http.get(targetUrl)).resolves.toMatchObject({ status: 200 });
    await expect(http.get('https://sts.eu-west-1.amazonaws.com/')).rejects.toThrow();
    expect(tunnels).toEqual([{ target: 'sts.eu-west-1.amazonaws.com:443', team: undefined }]);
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
    await expect(clientOf({ maxResponseContentLength: '10b' }).get(targetUrl)).rejects.toThrow(
      /maxContentLength size of 10 exceeded/
    );
  });

  it('stops a request when the caller it works for disconnects', async () => {
    const aborted$ = new Subject<void>();
    const http = clientOf({ responseTimeout: '2s' }, { events: { aborted$, completed$: NEVER } });

    const answer = http.get(`${targetUrl}/slow`);
    aborted$.next();

    await expect(answer).rejects.toBeInstanceOf(SecretProviderRequestCanceledError);
  });

  it('gives up after the response timeout', async () => {
    await expect(clientOf({ responseTimeout: '50ms' }).get(`${targetUrl}/slow`)).rejects.toThrow(
      /timeout of 50ms exceeded/
    );
  });
});
